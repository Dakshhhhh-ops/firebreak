// Who got February's money back, and how many of them lend on Blend-type pools today. Only reads. RULES.md says what counts.
//   npm ci --prefix packages/census && node eval/lenders/count.ts        writes results.json, which holds counts and no address
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Chain, MAINNET_RPC_BACKUP } from "../../packages/census/src/chain.ts";
import { DEMAND_POOLS } from "../../packages/census/src/demand.ts";
import { KNOWN_V2_POOLS, poolRow, type Reserve } from "../../packages/census/src/pool.ts";
import { fetchRetry, liveTransport } from "../../packages/census/src/transport.ts";

const LIST = "https://raw.githubusercontent.com/script3/yieldblox-incident-remediation/269e7014b0c9a5757f242082855dd8e76a5e735e";
/** The three logs of payments and the three lists of losses, and the SHA-256 of all six, one after the other. */
const FILES = { paid: ["2026-02-27T18:01:19.497Z_remediation_log_EURC", "2026-02-27T18:11:16.893Z_remediation_log_XLM", "2026-02-27T18:33:12.414Z_remediation_log_USDC"], lost: ["aggregate_loss_EURC", "aggregate_loss_XLM", "aggregate_loss_USDC"] };
const LIST_SHA256 = "8cece3edf91fe636f54eea833015626ed9331b3ddfb2ca42b1b921e3b8374971";
/** Named by stellar.expert's public directory ("YieldBlox Attacker") and by the payments themselves. */
const LEFT_OUT = ["GBO7VUL2TOKPWFAWKATIW7K3QYA7WQ63VDY5CAE6AFUUX6BHZBOC2WXC", "GCGWLP2YIOBV2RISNXBAXPD4E7QNQB2IOEHUFWICAQA2RLBTIKTUJXXD"];
const LAST_PAYMENT = { ledger: 61_426_606, time: "2026-02-27T19:08:03Z" };
/** The day's average price on Stellar's own exchange against USDC, volume-weighted, from Horizon. */
const DAY = Date.parse("2026-02-27"), USDC = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN", EURC = "GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";

/** Open before the attack. Every other pool of the census opened after the last payment (packages/census/demand). */
const OLDER = ["FixedV2", "YieldBloxV2", "Orbit", "Forex", "Etherfuse"].map((n) => KNOWN_V2_POOLS[n]);

export interface Payment { account: string; destination: string; asset: string; amount: number }
export const rows = (csv: string) => {
  const [head, ...lines] = csv.trim().split(/\r?\n/).map((l) => l.split(","));
  return lines.map((l) => Object.fromEntries(head.map((h, i) => [h, l[i]])));
};
const cents = (x: number) => Math.round(x * 100) / 100, pct = (n: number, of: number) => Math.round((n / of) * 1000) / 10;
/** The value that a share `q` of the sorted list lies below, between two values if need be. */
export function quantile(sorted: number[], q: number): number {
  const at = (sorted.length - 1) * q, low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

/** Question 1: what each lender got, in dollars. */
export function paidBack(payments: Payment[], price: Record<string, number>) {
  const usd = new Map<string, number>();
  for (const p of payments) usd.set(p.account, (usd.get(p.account) ?? 0) + p.amount * price[p.asset]);
  const all = [...usd.values()].sort((a, b) => a - b), total = all.reduce((a, b) => a + b, 0), below = (x: number) => all.filter((v) => v < x).length;
  const top = (n: number) => pct(all.slice(-n).reduce((a, b) => a + b, 0), total);
  const contracts = [...usd.keys()].filter((a) => a.startsWith("C")).length;
  return {
    usd,
    table: {
      lenders: usd.size, ordinary_accounts: usd.size - contracts, contracts, payments: payments.length, addresses_paid: new Set(payments.map((p) => p.destination)).size,
      total_usd: Math.round(total), quarter_got_less_than_usd: cents(quantile(all, 0.25)), median_usd: cents(quantile(all, 0.5)), quarter_got_more_than_usd: cents(quantile(all, 0.75)),
      less_than_1_usd: below(1), less_than_100_usd: below(100), less_than_1000_usd: below(1000), less_than_10000_usd: below(10_000),
      largest_pct_of_money: top(1), ten_largest_pct_of_money: top(10),
    },
  };
}

/** One lender's entry in one pool: what was put in, in dollars. `unpriced`: it also holds an asset without a price. */
export interface Position { who: string; pool: string; usd: number; unpriced: boolean; archived: boolean; written: number }
export type Shares = Record<string, bigint>;
export function worth(supply: Shares, collateral: Shares, reserves: Pick<Reserve, "index" | "price">[], rate: (index: number) => number): { usd: number; unpriced: boolean } {
  let usd = 0, unpriced = false;
  for (const [index, shares] of [...Object.entries(supply), ...Object.entries(collateral)]) {
    if (shares === 0n) continue;
    const r = reserves.find((x) => x.index === Number(index));
    if (!r) throw new Error(`the pool has no asset number ${index}`);
    if (r.price === null) unpriced = true;
    else usd += Number(shares) * rate(Number(index)) * r.price;
  }
  return { usd, unpriced };
}

/** Question 2. `newer`: pools that opened after the last payment. */
export function lendAgain(lenders: string[], positions: Position[], yieldblox: string, newer: string[]) {
  const real = positions.filter((p) => p.usd >= 1), has = (list: Position[]) => new Set(list.map((p) => p.who));
  const any = has(real), elsewhere = has(real.filter((p) => p.pool !== yieldblox)), again = has(real.filter((p) => p.pool !== yieldblox && p.written > LAST_PAYMENT.ledger));
  const count = (s: Set<string>) => lenders.filter((l) => s.has(l)).length;
  const small = has(positions.filter((p) => p.usd < 1 && p.usd > 0 && !p.unpriced)), unpriced = has(positions.filter((p) => p.usd < 1 && p.unpriced)), entry = has(positions);
  const rest = lenders.filter((l) => !any.has(l));
  return {
    of: lenders.length, lend_today: count(any), lend_today_pct: pct(count(any), lenders.length), lend_again: count(again), lend_again_pct: pct(count(again), lenders.length),
    in_a_pool_opened_after_the_payment: count(has(real.filter((p) => newer.includes(p.pool)))),
    only_in_yieldblox: lenders.filter((l) => any.has(l) && !elsewhere.has(l)).length, elsewhere_but_untouched_since: lenders.filter((l) => elsewhere.has(l) && !again.has(l)).length,
    without_a_position: { all: rest.length, only_without_a_price: rest.filter((l) => unpriced.has(l)).length, only_dust: rest.filter((l) => !unpriced.has(l) && small.has(l)).length, only_empty_entries: rest.filter((l) => entry.has(l) && !unpriced.has(l) && !small.has(l)).length, no_entry: rest.filter((l) => !entry.has(l)).length },
  };
}

async function main() {
  const get = async (url: string) => { const r = await fetchRetry(url); if (!r.ok) throw new Error(`${url} answered ${r.status}`); return r.text(); };
  // ---- The list ----
  const files = [...FILES.paid.map((f) => `logs/${f}`), ...FILES.lost.map((f) => `data/${f}`)], text: string[] = [];
  for (const f of files) text.push(await get(`${LIST}/${f.replaceAll(":", "%3A")}.csv`));
  const sha = createHash("sha256").update(text.join("")).digest("hex");
  if (sha !== LIST_SHA256) throw new Error(`the list is not the one we read: ${sha}`);
  const payments = text.slice(0, 3).flatMap(rows).map((r): Payment => ({ account: r.account, destination: r.destination, asset: r.asset, amount: Number(r.amount) })).filter((p) => !LEFT_OUT.includes(p.account));
  const left_out = new Set(text.slice(0, 3).flatMap(rows).map((r) => r.account).filter((a) => LEFT_OUT.includes(a))).size;
  const price: Record<string, number> = { USDC: 1 };
  for (const [name, base] of [["XLM", "base_asset_type=native"], ["EURC", `base_asset_type=credit_alphanum4&base_asset_code=EURC&base_asset_issuer=${EURC}`]])
    price[name] = Number(JSON.parse(await get(`https://horizon.stellar.org/trade_aggregations?${base}&counter_asset_type=credit_alphanum4&counter_asset_code=USDC&counter_asset_issuer=${USDC}&resolution=86400000&start_time=${DAY}&end_time=${DAY + 86_400_000}`))._embedded.records[0].avg);
  const { usd, table } = paidBack(payments, price), lenders = [...usd.keys()];
  const lost = new Set(text.slice(3).flatMap(rows).map((r) => r.user_id));
  const paid = { ...table, left_out, too_small_to_be_paid: [...lost].filter((a) => !usd.has(a) && !LEFT_OUT.includes(a)).length, price };
  console.log(paid);

  // ---- The pools ----
  const { Contract, nativeToScVal, scValToNative, xdr } = createRequire(new URL("../../packages/census/", import.meta.url))("@stellar/stellar-sdk");
  const t = liveTransport(), chain = new Chain(t, MAINNET_RPC_BACKUP), pools = DEMAND_POOLS.filter(([group]) => group !== "Scheduled");
  const to = new Map(payments.map((p) => [p.account, p.destination])), people = [...new Set([...to.keys(), ...to.values()])];
  const state = new Map<string, { reserves: Reserve[]; rates: Map<number, number> }>(), positions: Position[] = [];
  const persistent = (pool: string, kind: string, of: string) => xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Contract(pool).address().toScAddress(), durability: xdr.ContractDataDurability.persistent, key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), nativeToScVal(of, { type: "address" })]),
  })).toXDR("base64");
  const open = async ([, name, id]: (typeof pools)[number]) => {
    const row = await poolRow(chain, name, id, []), rates = new Map<number, number>();
    if (!row.reserves.length || row.reserves.some((r) => r.index === null)) throw new Error(`${name}: ${row.errors.join("; ")}`);
    for (const r of row.reserves) {
      const v = await chain.call(id, "get_reserve", nativeToScVal(r.asset, { type: "address" }));
      if (!v.ok) throw new Error(`${name}: ${v.error}`);
      const { data, scalar } = v.value as { data: { b_rate: bigint }; scalar: bigint };
      rates.set(r.index!, Number(data.b_rate) / 1e12 / Number(scalar));
    }
    state.set(id, { reserves: row.reserves, rates });
  };
  for (let i = 0; i < pools.length; i += 3) await Promise.all(pools.slice(i, i + 3).map(open));
  // ---- Every lender in every pool ----
  const asked = pools.flatMap(([, , pool]) => people.map((who) => persistent(pool, "Positions", who))), batches: string[][] = [];
  for (let i = 0; i < asked.length; i += 200) batches.push(asked.slice(i, i + 200));
  let ledger = 0;
  const read = async (keys: string[]) => {
    const r = (await t.rpc(chain.rpcUrl, "getLedgerEntries", { keys })) as { latestLedger: number; entries?: { xdr: string; lastModifiedLedgerSeq: number; liveUntilLedgerSeq?: number }[] };
    ledger = Math.max(ledger, r.latestLedger);
    for (const e of r.entries ?? []) {
      const d = (xdr.LedgerEntryData.fromXDR(e.xdr, "base64") as any).contractData, pool = scValToNative(xdr.ScVal.scvAddress(d.contract)), v = scValToNative(d.val) as { supply: Shares; collateral: Shares }, { reserves, rates } = state.get(pool)!;
      // The server gives an archived entry with 0 as the ledger it lives until, or with one that has passed.
      positions.push({ who: scValToNative(d.key)[1], pool, ...worth(v.supply, v.collateral, reserves, (i) => rates.get(i)!), archived: (e.liveUntilLedgerSeq ?? 0) < r.latestLedger, written: e.lastModifiedLedgerSeq });
    }
  };
  for (let i = 0; i < batches.length; i += 3) await Promise.all(batches.slice(i, i + 3).map(read));

  const yieldblox = KNOWN_V2_POOLS.YieldBloxV2, newer = pools.map(([, , id]) => id).filter((id) => !OLDER.includes(id));
  const own = positions.filter((p) => usd.has(p.who)), or = positions.flatMap((p) => lenders.filter((l) => l === p.who || to.get(l) === p.who).map((l) => ({ ...p, who: l })));
  const real = own.filter((p) => p.usd >= 1);
  const again = {
    all: lendAgain(lenders, own, yieldblox, newer), paid_100_usd_or_more: lendAgain(lenders.filter((l) => usd.get(l)! >= 100), own, yieldblox, newer),
    ordinary_accounts: lendAgain(lenders.filter((l) => l.startsWith("G")), own, yieldblox, newer), contracts: lendAgain(lenders.filter((l) => l.startsWith("C")), own, yieldblox, newer),
    with_the_address_that_got_the_payment: lendAgain(lenders, or, yieldblox, newer),
    entries: { asked: asked.length, found: positions.length, archived: positions.filter((p) => p.archived).length, archived_with_1_usd_or_more: positions.filter((p) => p.archived && p.usd >= 1).length },
    by_pool: Object.fromEntries(pools.map(([, name, id]) => [name, real.filter((p) => p.pool === id).length])),
  };
  console.log(JSON.stringify(again, null, 1));
  const out = { read_at: new Date().toISOString(), ledger, list: LIST, last_payment: LAST_PAYMENT, paid_back: paid, lend_today: again };
  writeFileSync(new URL("results.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
