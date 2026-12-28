// What the lock's price rule says to every new loan at the two pools that lend, up to seven days back. Reads mainnet, sends nothing, needs no key.
//   node eval/real-loans/live.ts [--hours 24] [--json]      nothing to install, Node 22.18 or newer
// It asks the price rule alone, not the lock's limit per hour. "Allowed" for ordinary loans in a quiet week shows no false alarm. It doesn't show that an attack is stopped.
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { liveTransport } from "../../packages/census/src/transport.ts";
import { type Answer, judge, type Judged, POOLS, SYMBOLS, together } from "./recompute.ts";
import { decode } from "./scval.ts";

export interface RpcEvent { id: string; contractId: string; ledger: number; ledgerClosedAt: string; txHash: string; topic: string[]; value: string }

export const SERVERS = ["https://rpc.lightsail.network", "https://soroban-rpc.mainnet.stellar.gateway.fm"];
export const FEEDS = { CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M: "dex", CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN: "exchanges" } as const;
export const LENDING = Object.keys(POOLS).filter((id) => POOLS[id].name !== "YieldBlent");
/** The rule looks at 20 rounds of five minutes. Two hours leave room for a missing one. */
export const HISTORY = 7200;
type Feeds = Parameters<typeof judge>[0];

/** Every asset of the pool at that moment. The lock looks only at what the borrower holds, owes and asks for, so this is at least as strict. */
export function judgePool(feeds: Feeds, pool: string, ledger: number, at: number): { answer: Answer; each: Judged[] } {
  const each = Object.values(POOLS).find((p) => p.name === pool)!.reserves.map((a) => judge(feeds, pool, a, ledger, at));
  return { answer: together(each), each };
}

/** `id`: the event's own number on the network. `open`: some of its debt was still there when the transaction ended. */
export interface NewLoan { id: string; open: boolean; pool: string; tx: string; ledger: number; at: number; asset: string; kind: string; amount: number; answer: Answer; why: string }
export function newLoans(events: RpcEvent[], since: number): NewLoan[] {
  const feeds: Feeds = { dex: [], exchanges: [] };
  const out: NewLoan[] = [], owed = new Map<string, bigint>(), debts: string[] = [];
  for (const e of events) {
    if (!(e.contractId in FEEDS)) continue;
    const [from, kind, time] = e.topic.map(decode);
    if (from !== "REFLECTOR" || kind !== "update") continue;
    const { update_data } = decode(e.value) as { update_data: [string, bigint][] }, prices = Object.fromEntries(update_data.map(([a, p]) => [SYMBOLS[a] ?? a, p]));
    feeds[FEEDS[e.contractId as keyof typeof FEEDS]].push({ ledger: e.ledger, ts: Number(time) / 1000, closed: Date.parse(e.ledgerClosedAt) / 1000, prices });
  }
  for (const e of events) {
    const at = Date.parse(e.ledgerClosedAt) / 1000;
    if (!(e.contractId in POOLS) || at < since) continue;
    const kind = decode(e.topic[0]);
    if (kind !== "borrow" && kind !== "flash_loan" && kind !== "repay") continue;
    const asset = decode(e.topic[1]) as string, [tokens, shares] = decode(e.value) as bigint[], debt = [e.txHash, e.contractId, ...e.topic.slice(1, 3)].join();
    owed.set(debt, (owed.get(debt) ?? 0n) + (kind === "repay" ? -shares : shares));
    if (kind === "repay") continue;
    const { name: pool, reserves } = POOLS[e.contractId], { each } = judgePool(feeds, pool, e.ledger, at), symbol = SYMBOLS[asset] ?? asset;
    // An asset that the pool took in after we wrote down its list: we don't know where its price comes from.
    if (!reserves.includes(symbol)) each.push({ asset: symbol, answer: "can't be judged", reason: "no_feed", verdict: null });
    const why = each.filter((x) => x.answer !== "allowed").map((x) => `${x.asset} ${x.reason}`).join(", ");
    out.push({ id: e.id, open: true, pool, tx: e.txHash, ledger: e.ledger, at, asset: symbol, kind, amount: Number(tokens) / 1e7, answer: together(each), why });
    debts.push(debt);
  }
  return out.map((l, i) => ({ ...l, open: owed.get(debts[i])! > 0n }));
}

/** `last`: the newest ledger that was read whole. The second server is asked when the first one doesn't answer. */
export async function fetchEvents(back: number, [server, backup]: string[] = SERVERS): Promise<{ events: RpcEvent[]; from: number; last: number }> {
  const t = liveTransport({}, 4, backup), call = (method: string, params: object) => t.rpc(server, method, params) as Promise<any>;
  const { latestLedger, oldestLedger } = await call("getHealth", {}), events: RpcEvent[] = [];
  const contractIds = [...LENDING, ...Object.keys(FEEDS)], filters = [{ type: "contract", contractIds }];
  // A ledger takes 5 seconds or a little more, so this reaches back far enough. The margin keeps clear of the oldest ledger, which moves.
  let params: object = { startLedger: Math.max(oldestLedger + 100, latestLedger - Math.ceil(back / 5)), filters, pagination: { limit: 1000 } };
  for (let before = ""; ;) {
    const r = await call("getEvents", params);
    events.push(...r.events);
    const at = Number(BigInt(r.cursor.split("-")[0]) >> 32n);
    if (at + 1 >= latestLedger) {
      if (!events.length) throw new Error("getEvents: the node has no events, not even prices");
      return { events, from: Date.parse(events[0].ledgerClosedAt) / 1000, last: at - 1 };
    }
    if (r.cursor === before) throw new Error("getEvents: the node does not move on");
    before = r.cursor;
    params = { filters, pagination: { limit: 1000, cursor: before } };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: a } = parseArgs({ options: { hours: { type: "string", default: "24" }, json: { type: "boolean", default: false } } }), hours = Number(a.hours);
  if (!(hours > 0)) throw new Error(`--hours ${a.hours} is not a number of hours`);
  const now = Math.floor(Date.now() / 1000), { events, from } = await fetchEvents(hours * 3600 + HISTORY).catch((e) => {
    console.error(`Stellar's public servers didn't answer (${(e as Error).message}). Nothing was judged. Try again in a minute.`);
    process.exit(1);
  });
  const since = Math.max(now - hours * 3600, from + HISTORY), loans = newLoans(events, since);
  if (a.json) console.log(JSON.stringify({ since, until: now, loans }, null, 1));
  else {
    const utc = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace("T", " "), n = (x: Answer, of = loans) => of.filter((l) => l.answer === x).length;
    for (const l of loans.filter((x) => x.answer !== "allowed")) console.log(`${l.answer}: ${utc(l.at)}  ${l.pool}  ${l.amount} ${l.asset}  ${l.why}\n  https://stellar.expert/explorer/public/tx/${l.tx}`);
    for (const pool of LENDING.map((id) => POOLS[id].name)) {
      const of = loans.filter((l) => l.pool === pool);
      console.log(`${pool}: ${of.length} loans, ${n("allowed", of)} allowed, ${n("refused", of)} refused, ${n("can't be judged", of)} couldn't be judged`);
    }
    console.log(`From ${utc(since)} to ${utc(now)} UTC. Read from mainnet's public events, which go back about 7 days. The pools don't use the lock, and nothing was sent.`);
    if (since > now - hours * 3600 + 600) console.log("You asked for more. The server has no older events.");
  }
}
