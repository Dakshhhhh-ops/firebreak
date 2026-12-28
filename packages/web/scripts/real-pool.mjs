// Takes out of eval/rehearsal what the page with a copy of Fixed v2.1 needs: the entries of the pool, its price contract and its
// admin contract, what the pool holds, and the program files of the two contracts. 2 KB packed instead of 146.
import { createHash } from "node:crypto";
import { StrKey, xdr } from "@stellar/stellar-sdk";
import { contractOf, entriesOf } from "../src/real/xdr.ts";

const NAME = "fixed-v2.1", ASSETS = ["XLM", "USDC", "EURC"];
const sha = (b) => createHash("sha256").update(b).digest();
/** An address that belongs to nobody: a hash of our own words. */
const nobody = (what) => StrKey.encodeContract(sha(`firebreak, made up: ${what}`));

export function realPool(json, text) {
  // Read 25 ledgers before the copy was made.
  const { supplied_usd } = json("packages/census/demand/demand-2026-12-28.fit.json").pools.find((p) => p.name === "FixedV2.1");
  const saved = json(`eval/rehearsal/${NAME}.json`), policies = json("eval/rehearsal/policies.json");
  const contracts = new Map(), files = new Map(), raw = new Map();
  for (const { xdr: x } of saved.entries) {
    const d = xdr.LedgerEntryData.fromXDR(x, "base64"), id = contractOf(d);
    if (id) raw.set(id, [...(raw.get(id) ?? []), d]);
    if (d.type === "contractCode") { let code = d.contractCode.code; while (!(code instanceof Uint8Array)) code = code.value; files.set(sha(code).toString("hex"), code); }
  }
  const read = (id) => { const all = raw.get(id).map(entriesOf); contracts.set(id, { code: all.map((x) => x.code).find(Boolean) ?? null, entries: all.flatMap((x) => x.entries) }); return id; };
  const of = (id, name) => (contracts.get(id).entries).find(([, , key]) => key[1] === name || key[1]?.[0]?.[1] === name)?.[3];
  const inside = (map, name) => map[1].find(([k]) => k[1] === name)[1];
  const pool = read(saved.pool), admin = read(saved.status_admin), price = read(inside(of(pool, "Config"), "oracle")[1]), tokens = Object.fromEntries(ASSETS.map((a) => [a, read(policies[a].token)]));
  // Real prices to begin with: RedStone's on the main network at the last loan before the copy.
  const last = text("eval/rehearsal/loans.jsonl").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((l) => l.pool === NAME).at(-1);
  const holds = (id) => contracts.get(id).entries.filter(([, , key]) => key[0] === "vec" && key[1][0][1] === "Balance" && key[1][1][1] === pool);
  const second = policies.XLM.policy.refs[0].source.Sep40[0], code = { pool: contracts.get(pool).code, price: contracts.get(price).code, admin: contracts.get(admin).code };
  return {
    supplied_usd,
    files: { price: files.get(code.price), admin: files.get(code.admin) },
    copy: {
      ledger: saved.ledger, closed_at: saved.closed_at, code, tokens,
      ids: { pool, price, admin, fund: of(pool, "Backstop")[1], first: policies.XLM.policy.feed, second, owner: of(admin, "Owner")[1] },
      made: Object.fromEntries(["engine", "switch", "lock", "honest", "thief", "stranger", "debtor"].map((n) => [n, nobody(n)])),
      prices: Object.fromEntries(ASSETS.map((a) => [a, String(BigInt(last.second[a][1]) * 1_000_000n)])), priced_at: last.at,
      policies: Object.fromEntries(ASSETS.map((a) => { const { max_gap_bps, policy: p } = policies[a]; return [a, { max_gap_bps, max_dev_bps: p.max_dev_bps, max_age: p.max_age, ref_age: p.refs[0].max_age, ref_max_dev_bps: p.ref_max_dev_bps, level: p.level, min_hold_ledgers: p.min_hold_ledgers, normal_rounds: p.normal_rounds, band_bps: p.band_bps }]; })),
      entries: [pool, price, admin].flatMap((id) => contracts.get(id).entries).concat(Object.values(tokens).flatMap(holds)),
    },
  };
}

/** The real loans of that pool, as eval/rehearsal has them, and every round of its feed in those days: when it closed, its own time, and the prices of XLM, USDC and EURC. */
export function realDays(text, prices) {
  const loans = text("eval/rehearsal/loans.jsonl").trimEnd().split("\n").map((l) => JSON.parse(l)).filter((l) => l.pool === NAME).map(({ tx, at, calls, second, before, after }) => ({ tx, at, calls, second, before, after }));
  const last = [], all = prices.trim().split("\n").map((l) => l.split(","));
  // "=" repeats the price before it.
  const rounds = all.map(([, lag, ts, ...p]) => [Number(ts) + Number(lag), Number(ts), ...p.map((x, i) => (x === "=" ? last[i] : (last[i] = x)))]);
  if (rounds.some((r) => r.length !== 5 || r.some((x) => !x))) throw new Error("a round of the feed has no price");
  // The lock looks 20 rounds back, and the replay starts three hours before the first loan.
  return { loans, rounds: rounds.filter(([close]) => close > loans[0].at - 5 * 3600 && close < loans.at(-1).at + 600) };
}
