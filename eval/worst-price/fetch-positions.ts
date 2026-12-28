// Writes positions.jsonl: what each person who still owed something had before and after a new loan or a withdrawal of collateral. Needs the raw events (12 MB, not in this repo), and no library:
//   node eval/worst-price/fetch-positions.ts <raw folder>
// Loans have their position in ../rehearsal/loans.jsonl. For withdrawals it is walked back from ../real-loans/state.json, as ../real-loans/rebuild.ts does.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { POOLS, SYMBOLS, type Request } from "../real-loans/recompute.ts";
import { decode } from "../real-loans/scval.ts";

type Side = "debts" | "collateral";
type Shares = Record<string, bigint>;
const lines = (f: string) => readFileSync(new URL(f, import.meta.url), "utf8").trim().split("\n").map((l) => JSON.parse(l));
const raw = process.argv[2];
if (!raw) throw new Error("usage: node eval/worst-price/fetch-positions.ts <raw folder>");

interface Step { pool: string; user: string; side: Side; asset: string; shares: bigint; id: string; tx: string; ledger: number }
const steps: Step[] = [], out = new Map<string, Set<string>>();
for await (const line of createInterface({ input: createReadStream(join(raw, "events.jsonl")) })) {
  const e = JSON.parse(line), pool = POOLS[e.contractId]?.name;
  if (pool !== "Fixed v2.1" && pool !== "BLNT Fixed") continue;
  const [kind, asset, user] = e.topic.map(decode), v: any = decode(e.value);
  const add = (who: string, side: Side, a: string, shares: bigint) => steps.push({ pool, user: who, side, asset: SYMBOLS[a], shares, id: e.id, tx: e.txHash, ledger: e.ledger });
  if (["borrow", "flash_loan", "repay"].includes(kind)) add(user, "debts", asset, kind === "repay" ? -v[1] : v[1]);
  if (["supply_collateral", "withdraw_collateral"].includes(kind)) add(user, "collateral", asset, kind === "supply_collateral" ? v[1] : -v[1]);
  if (["borrow", "flash_loan", "withdraw_collateral"].includes(kind)) { const key = `${e.txHash} ${pool}`; out.set(key, (out.get(key) ?? new Set()).add(user)); }
  if (kind === "fill_auction" && asset !== 2) for (const [side, what] of [["debts", v[2].bid], ...(asset === 0 ? [["collateral", v[2].lot]] : [])] as [Side, Shares][])
    for (const [a, n] of Object.entries(what)) { add(user, side, a, -n); add(v[0], side, a, n); }
  if (["bad_debt", "defaulted_debt"].includes(kind)) throw new Error(`${e.txHash}: ${kind} is not handled`);
}
const first = new Map<string, string>();
for (const s of steps) if (!first.has(s.tx) || s.id < first.get(s.tx)!) first.set(s.tx, s.id);

const state = JSON.parse(readFileSync(new URL("../real-loans/state.json", import.meta.url), "utf8")).entries, last = Math.max(...steps.map((s) => s.ledger));
const loans = new Map(lines("../rehearsal/loans.jsonl").map((l) => [l.tx, l]));
const clean = (s: Shares): Record<string, string> => Object.fromEntries(Object.entries(s).filter(([, n]) => n !== 0n).sort().map(([a, n]) => (assert(n > 0n), [a, String(n)])));
const people = new Map<string, number>(), rows: string[] = [];
let compared = 0;
for (const r of lines("../real-loans/requests.jsonl") as Request[]) {
  if (r.pool === "YieldBlent" || !r.owed_after) continue;
  const users = [...out.get(`${r.tx} ${r.pool}`)!];
  assert.equal(users.length, 1, `${r.tx}: more than one person`);
  const [user] = users, pool = Object.entries(POOLS).find(([, p]) => p.name === r.pool)!, named = (p: Record<string, string>): Shares => Object.fromEntries(Object.entries(p).map(([i, n]) => [pool[1].reserves[Number(i)], BigInt(n)]));
  const saved = loans.get(r.tx), now = state.find((e: any) => e.pool === pool[0] && e.person === createHash("sha256").update(user).digest("hex").slice(0, 16));
  const walked = (side: Side) => {
    const back = (from: Shares, wanted: (id: string) => boolean) => { const to = { ...from }; for (const s of steps) if (s.pool === r.pool && s.user === user && s.side === side && wanted(first.get(s.tx)!)) to[s.asset] = (to[s.asset] ?? 0n) - s.shares; return to; };
    const after = back(named(now[side]), (id) => id > first.get(r.tx)!);
    return { before: clean(back(after, (id) => id === first.get(r.tx)!)), after: clean(after) };
  };
  const recorded = (i: number) => ({ before: clean(named(saved.before.position?.[i] ?? {})), after: clean(named(saved.after.position[i])) });
  const known = now && now.written <= last, both = (["debts", "collateral"] as const).map((side, i) => {
    const w = known ? walked(side) : null, l = saved ? recorded(i) : null;
    if (w && l) { assert.deepEqual(w, l, `${r.tx}: ${side}`); compared++; }
    return l ?? w;
  });
  if (r.debts && both[0]) for (const [a, [was, is]] of Object.entries(r.debts)) assert.deepEqual([both[0].before[a] ?? "0", both[0].after[a] ?? "0"], [was, is], `${r.tx}: debt in ${a}`);
  if (!people.has(user)) people.set(user, people.size + 1);
  const [debts, collateral] = both;
  rows.push(JSON.stringify({ tx: r.tx, ledger: r.ledger, at: r.at, pool: r.pool, who: people.get(user), ...(debts && collateral ? { before: { debts: debts.before, collateral: collateral.before }, after: { debts: debts.after, collateral: collateral.after } } : { missing: true }) }));
}
writeFileSync(new URL("positions.jsonl", import.meta.url), rows.join("\n") + "\n");
console.log(`${rows.length} requests by ${people.size} people, ${rows.filter((r) => r.includes('"missing"')).length} without a position; ${compared} sides known in both ways, all the same`);
