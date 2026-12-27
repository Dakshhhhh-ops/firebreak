// What the lock's price rule says to every new loan at the two pools that lend, up to seven days back. Reads mainnet, sends nothing, needs no key.
//   npm ci --prefix packages/sdk && node eval/real-loans/live.ts [--hours 24] [--json]
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { scValToNative, xdr } from "../../packages/sdk/src/index.ts";
import { liveTransport } from "../../packages/census/src/transport.ts";
import { parseUpdate, type RpcEvent } from "../../scripts/forward-lib.ts";
import { type Answer, judge, type Judged, POOLS, SYMBOLS, together } from "./recompute.ts";

const [RPC, BACKUP] = ["https://rpc.lightsail.network", "https://soroban-rpc.mainnet.stellar.gateway.fm"];
const FEEDS = { CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M: "dex", CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN: "exchanges" } as const;
const LENDING = Object.keys(POOLS).filter((id) => POOLS[id].name !== "YieldBlent");
/** The rule looks at 20 rounds of five minutes. Two hours leave room for a missing one. */
const HISTORY = 7200;
type Feeds = Parameters<typeof judge>[0];

/** Every asset of the pool at that moment. The lock looks only at what the borrower holds, owes and asks for, so this is at least as strict. */
export function judgePool(feeds: Feeds, pool: string, ledger: number, at: number): { answer: Answer; each: Judged[] } {
  const each = Object.values(POOLS).find((p) => p.name === pool)!.reserves.map((a) => judge(feeds, pool, a, ledger, at));
  return { answer: together(each), each };
}

export interface NewLoan { pool: string; tx: string; ledger: number; at: number; asset: string; kind: string; amount: number; answer: Answer; why: string }
export function newLoans(events: RpcEvent[], since: number): NewLoan[] {
  const feeds: Feeds = { dex: [], exchanges: [] };
  for (const e of events) {
    const r = e.contractId in FEEDS ? parseUpdate(e) : null;
    if (r) feeds[FEEDS[r.feed as keyof typeof FEEDS]].push({ ledger: r.ledger, ts: r.ts, closed: r.closed_at, prices: Object.fromEntries(Object.entries(r.prices).map(([a, p]) => [SYMBOLS[a] ?? a, BigInt(p)])) });
  }
  const val = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64")), out: NewLoan[] = [];
  for (const e of events) {
    const at = Date.parse(e.ledgerClosedAt) / 1000;
    if (!(e.contractId in POOLS) || at < since) continue;
    const [kind, asset] = e.topic.map(val);
    if (kind !== "borrow" && kind !== "flash_loan") continue;
    const pool = POOLS[e.contractId].name, { answer, each } = judgePool(feeds, pool, e.ledger, at);
    const why = each.filter((x) => x.answer !== "allowed").map((x) => `${x.asset} ${x.reason}`).join(", ");
    out.push({ pool, tx: e.txHash, ledger: e.ledger, at, asset: SYMBOLS[asset] ?? asset, kind, amount: Number(val(e.value)[0]) / 1e7, answer, why });
  }
  return out;
}

async function fetchEvents(back: number): Promise<{ events: RpcEvent[]; from: number }> {
  const t = liveTransport({}, 6, BACKUP), call = (method: string, params: object) => t.rpc(RPC, method, params) as Promise<any>;
  const { latestLedger, oldestLedger } = await call("getHealth", {}), events: RpcEvent[] = [];
  const contractIds = [...LENDING, ...Object.keys(FEEDS)], filters = [{ type: "contract", contractIds }];
  // A ledger takes 5 seconds or a little more, so this reaches back far enough. The margin keeps clear of the oldest ledger, which moves.
  let params: object = { startLedger: Math.max(oldestLedger + 100, latestLedger - Math.ceil(back / 5)), filters, pagination: { limit: 1000 } };
  for (let before = ""; ;) {
    const r = await call("getEvents", params);
    events.push(...r.events);
    if (Number(BigInt(r.cursor.split("-")[0]) >> 32n) + 1 >= latestLedger) return { events, from: Date.parse(events[0].ledgerClosedAt) / 1000 };
    if (r.cursor === before) throw new Error("getEvents: the node does not move on");
    before = r.cursor;
    params = { filters, pagination: { limit: 1000, cursor: before } };
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { values: a } = parseArgs({ options: { hours: { type: "string", default: "24" }, json: { type: "boolean", default: false } } }), hours = Number(a.hours);
  if (!(hours > 0)) throw new Error(`--hours ${a.hours} is not a number of hours`);
  const now = Math.floor(Date.now() / 1000), { events, from } = await fetchEvents(hours * 3600 + HISTORY), since = Math.max(now - hours * 3600, from + HISTORY), loans = newLoans(events, since);
  if (a.json) console.log(JSON.stringify({ since, until: now, loans }, null, 1));
  else {
    const utc = (s: number) => new Date(s * 1000).toISOString().slice(0, 16).replace("T", " "), n = (x: Answer, of = loans) => of.filter((l) => l.answer === x).length;
    for (const l of loans.filter((x) => x.answer !== "allowed")) console.log(`${l.answer}: ${utc(l.at)}  ${l.pool}  ${l.amount} ${l.asset}  ${l.why}\n  https://stellar.expert/explorer/public/tx/${l.tx}`);
    for (const pool of LENDING.map((id) => POOLS[id].name)) {
      const of = loans.filter((l) => l.pool === pool);
      console.log(`${pool}: ${of.length} loans, ${n("allowed", of)} allowed, ${n("refused", of)} refused, ${n("can't be judged", of)} couldn't be judged`);
    }
    console.log(`From ${utc(since)} to ${utc(now)} UTC. Read from mainnet's public events. The pools don't use the lock, and nothing was sent.`);
  }
}
