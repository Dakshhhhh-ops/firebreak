// Turns the raw records (events.jsonl and loan-transactions.jsonl, about 100 MB, not in this repo) into requests.jsonl.
// Needs `npm ci` in packages/web:  node eval/real-loans/rebuild.ts <raw folder>
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { POOLS, SYMBOLS, type Part, type Request } from "./recompute.ts";

const { scValToNative, xdr } = createRequire(new URL("../../packages/web/", import.meta.url))("@stellar/stellar-sdk");
const raw = process.argv[2];
if (!raw) throw new Error("usage: node eval/real-loans/rebuild.ts <raw folder>");
const val = (b64: string) => scValToNative(xdr.ScVal.fromXDR(b64, "base64"));
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
const RATE = 10n ** 12n;

interface Move { pool: string; asset: string; user: string; kind: string; amount: bigint; shares: bigint; tx: string; ledger: number; at: number }
const moves: Move[] = [], names = new Set(["supply", "withdraw", "supply_collateral", "withdraw_collateral", "borrow", "repay", "flash_loan"]);
/** Debt that an auction moved from one person to another. */
const auctions: { pool: string; user: string; asset: string; shares: bigint; tx: string }[] = [];
let last = 0;
const recorded = readFileSync(join(raw, "events.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)), saved = recorded.filter((e) => e.contractId in POOLS).sort((a, b) => (a.id < b.id ? -1 : 1));
// The records cover six more pools, which gave no loans. If one of them starts to, it has to be judged too.
for (const e of recorded) assert(e.contractId in POOLS || !["borrow", "flash_loan"].includes(val(e.topic[0])), `${e.txHash}: a loan from ${e.contractId}, which is not in POOLS`);
for (const e of saved) {
  last = Math.max(last, e.ledger);
  const [kind, asset, user] = e.topic.map(val), v = val(e.value), at = Date.parse(e.ledgerClosedAt) / 1000;
  if (names.has(kind)) moves.push({ pool: e.contractId, asset, user, kind, amount: v[0], shares: v[1], tx: e.txHash, ledger: e.ledger, at });
  // Auctions of type 2 sell interest. The other two hand over debt.
  if (kind === "fill_auction" && asset !== 2) for (const [a, d] of Object.entries<bigint>(v[2].bid)) {
    auctions.push({ pool: e.contractId, user, asset: a, shares: -d, tx: e.txHash }, { pool: e.contractId, user: v[0], asset: a, shares: d, tx: e.txHash });
  }
  // Bad debt goes to the backstop's own account, which never borrows. None happened in these ten days.
  if (["bad_debt", "defaulted_debt"].includes(kind)) throw new Error(`${e.txHash}: ${kind} is not handled`);
}

// What the loan transactions themselves wrote: the borrower's position and the asset's totals, before and after.
const written = new Map<string, { before: any; after: any }>(), loanTxs = new Set(moves.filter((m) => m.kind === "borrow" || m.kind === "flash_loan").map((m) => m.tx));
const oracleRead = new Set<string>();
const address = (a: unknown) => scValToNative(xdr.ScVal.scvAddress(a));
for await (const line of createInterface({ input: createReadStream(join(raw, "loan-transactions.jsonl")) })) {
  const t = JSON.parse(line);
  if (!loanTxs.has(t.txHash)) continue;
  const env = xdr.TransactionEnvelope.fromXDR(t.envelopeXdr, "base64"), tx = (env.v1 ?? env.feeBump.tx.innerTx.v1).tx;
  for (const k of tx.ext.sorobanData.resources.footprint.readOnly) if (k.contractData) oracleRead.add(`${t.txHash} ${address(k.contractData.contract)}`);
  for (const op of xdr.TransactionMeta.fromXDR(t.resultMetaXdr, "base64").v4.operations) for (const c of op.changes) {
    const d = c.type === "ledgerEntryRemoved" ? c.removed.contractData : (c.state ?? c.updated ?? c.created ?? c.restored).data.contractData;
    if (!d || !(address(d.contract) in POOLS)) continue;
    const key = scValToNative(d.key);
    if (key[0] !== "ResData" && key[0] !== "Positions") continue;
    const id = [t.txHash, address(d.contract), key[1]].join(), value = d.val ? scValToNative(d.val) : null, s = written.get(id);
    // "state" is the entry before the change that follows it. An entry the transaction made has none.
    if (!s) written.set(id, c.type === "ledgerEntryState" ? { before: value, after: value } : { before: null, after: value });
    else if (c.type !== "ledgerEntryState") s.after = value;
  }
  loanTxs.delete(t.txHash);
}
assert.equal(loanTxs.size, 0, "a loan has no saved transaction");

// ---- Walk every total from one moment we know to every other ----
const state = JSON.parse(readFileSync(new URL("state.json", import.meta.url), "utf8"));
assert(last <= state.ledger, "the records are newer than state.json: follow the steps at the top of fetch-state.ts");
const person = (user: string) => createHash("sha256").update(user).digest("hex").slice(0, 16);
const symbol = (asset: string) => SYMBOLS[asset] ?? assert.fail(`unknown asset ${asset}`);
const group = <T>(xs: T[], key: (x: T) => string) => Map.groupBy(xs, key);
let checked = 0;

/** Lender shares of an asset before and after each transaction, and its rate. Every loan transaction that wrote them is compared. */
const supplies = new Map<string, { before: bigint; rate: bigint }>();
for (const [key, list] of group(moves, (m) => `${m.pool},${m.asset}`)) {
  const [pool, asset] = key.split(","), txs = [...group(list, (m) => m.tx)];
  const change = (ms: Move[]) => sum(ms.map((m) => (m.kind.startsWith("supply") ? m.shares : m.kind.startsWith("withdraw") ? -m.shares : 0n)));
  const facts = txs.flatMap(([tx, ms]) => { const w = written.get([tx, pool, asset].join()); return w ? [{ tx, ledger: ms[0].ledger, ...w }] : []; });
  const now = state.entries.find((e: any) => e.pool === pool && e.asset === asset && e.written <= last);
  assert(now || facts.length, `nothing to start from for ${key}`);
  let after = 0n;
  const running = txs.map(([tx, ms]) => { const before = after; after += change(ms); return { tx, ms, before, after }; });
  const start = now ? BigInt(now.b_supply) - after : facts.at(-1)!.after.b_supply - running.find((r) => r.tx === facts.at(-1)!.tx)!.after;
  const rates = [...facts.map((f) => ({ ledger: f.ledger, rate: f.after.b_rate as bigint })), ...(now ? [{ ledger: now.written as number, rate: BigInt(now.b_rate) }] : [])];
  for (const r of running) {
    const w = written.get([r.tx, pool, asset].join());
    if (w) {
      assert.deepEqual([start + r.before, start + r.after], [w.before.b_supply, w.after.b_supply], `${r.tx}: supply of ${symbol(asset)}`);
      checked++;
    }
    // shortcut: a transaction we have no full record of uses the nearest known rate. Rates here move under 0.1% a day.
    const ledger = r.ms[0].ledger, rate = w ? w.after.b_rate : rates.reduce((a, b) => (Math.abs(b.ledger - ledger) < Math.abs(a.ledger - ledger) ? b : a)).rate;
    supplies.set([r.tx, pool, asset].join(), { before: start + r.before, rate });
  }
}
console.log(`supply walked through ${moves.length} events agrees with all ${checked} entries the loan transactions wrote`);

/** Each transaction's place in the log. */
const order = new Map<string, number>();
for (const e of saved) if (!order.has(e.txHash)) order.set(e.txHash, order.size);
let compared = 0;
/** Debt shares per asset before and after each transaction, for people who took collateral out. */
const owes = (pool: string, user: string, tx: string) => {
  const w = written.get([tx, pool, user].join());
  const named = (p: any) => Object.fromEntries(Object.entries(p instanceof Map ? Object.fromEntries(p) : p ?? {}).map(([i, n]) => [POOLS[pool].reserves[Number(i)], BigInt(n as bigint)]));
  const walked = () => {
    const now = state.entries.find((e: any) => e.pool === pool && e.person === person(user));
    if (!now || now.written > last) return null;
    const after: Record<string, bigint> = named(now.debts), before: Record<string, bigint> = {};
    const at = order.get(tx)!;
    const steps = [...moves.filter((m) => m.kind === "borrow" || m.kind === "flash_loan" || m.kind === "repay").map((m) => ({ ...m, shares: m.kind === "repay" ? -m.shares : m.shares })), ...auctions].filter((m) => m.pool === pool && m.user === user);
    for (const s of steps) if (order.get(s.tx)! > at) after[symbol(s.asset)] = (after[symbol(s.asset)] ?? 0n) - s.shares;
    Object.assign(before, after);
    for (const s of steps) if (order.get(s.tx)! === at) before[symbol(s.asset)] = (before[symbol(s.asset)] ?? 0n) - s.shares;
    return { before, after };
  };
  const clean = (d: Record<string, bigint>) => Object.fromEntries(Object.entries(d).filter(([, n]) => n !== 0n).sort());
  const byWalk = walked(), byRecord = w && { before: named(w.before?.liabilities), after: named(w.after?.liabilities) };
  assert(byWalk || byRecord, `${tx}: no way to know the debts`);
  if (byWalk && byRecord) {
    assert.deepEqual([clean(byWalk.before), clean(byWalk.after)], [clean(byRecord.before), clean(byRecord.after)], `${tx}: debts`);
    compared++;
  }
  const use = (byRecord ?? byWalk)!, before = clean(use.before), after = clean(use.after);
  assert([...Object.values(before), ...Object.values(after)].every((n) => n > 0n), `${tx}: a debt below zero`);
  const held = (p: any) => Object.keys(named(p?.collateral));
  return { before, after, held: w ? [...held(w.before), ...held(w.after)] : [] };
};

const small = (n: bigint) => (n <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(n) : assert.fail(`${n} is too large`));
const out: Request[] = [];
for (const [key, ms] of group(moves, (m) => `${m.tx},${m.pool},${m.user}`)) {
  if (!ms.some((m) => ["borrow", "flash_loan", "withdraw_collateral"].includes(m.kind))) continue;
  const [tx, pool, user] = key.split(","), debt = owes(pool, user, tx), loans = ms.filter((m) => m.kind === "borrow" || m.kind === "flash_loan");
  // A flash loan paid back at once can pass without a look at prices. Whoever still owes has to pass the pool's own check.
  if (loans.length && Object.keys(debt.after).length) assert(oracleRead.has(`${tx} ${POOLS[pool].oracle}`), `${tx}: the pool read another price source`);
  const total = (asset: string, ...kinds: string[]) => sum(ms.filter((m) => m.asset === asset && kinds.includes(m.kind)).map((m) => m.amount));
  out.push({
    tx, ledger: ms[0].ledger, at: ms[0].at, pool: POOLS[pool].name, owed_before: Object.keys(debt.before).length > 0, owed_after: Object.keys(debt.after).length > 0, repaying: ms.some((m) => m.kind === "repay"),
    loans: loans.map((m) => ({ kind: m.kind as "borrow" | "flash_loan", asset: symbol(m.asset), amount: small(m.amount), debt: [String(debt.before[symbol(m.asset)] ?? 0n), String(debt.after[symbol(m.asset)] ?? 0n)] })),
    held: loans.length ? [...new Set([...debt.held, ...ms.filter((m) => m.kind.endsWith("_collateral")).map((m) => symbol(m.asset))])].sort() : [],
    owed: loans.length ? [...new Set([...Object.keys(debt.before), ...Object.keys(debt.after)])].sort() : [],
    parts: [...new Set(ms.filter((m) => ["borrow", "flash_loan", "withdraw_collateral"].includes(m.kind)).map((m) => m.asset))].map((asset): Part => {
      const s = supplies.get([tx, pool, asset].join())!;
      return { asset: symbol(asset), lent: small(total(asset, "borrow", "flash_loan")), repaid: small(total(asset, "repay")), taken: small(total(asset, "withdraw_collateral")), supply: small((s.before * s.rate) / RATE) };
    }),
  });
}
console.log(`debts walked back from ${state.ledger} agree with all ${compared} positions that both ways give`);
writeFileSync(new URL("requests.jsonl", import.meta.url), out.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(`${out.length} requests with ${out.flatMap((r) => r.loans).length} loans, up to ledger ${last}`);
