import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { Chain } from "../../../census/src/chain";
import { type PriceSource, priceSources } from "../../../census/src/prices";
import { replayTransport } from "../../../census/src/transport";
import { policyProblems } from "../../../sdk/src/policy";
import { NO_FEED } from "../pages/WhoNeedsIt";
import censusJson from "../generated/census.json";
import thresholdsJson from "../generated/thresholds.json";
import fixedJson from "../generated/fixed.json";
// @ts-expect-error a build script without types
import { reducePoolLog } from "../../scripts/pool-log.mjs";
import type { Census, FixedExample, Thresholds } from "./data";
import { exits, installSteps, keepAndGive, isPlaceholder, moneyLine, ownerCalls, whoSigns, why } from "./install";
import { compare } from "./gaps";
import { policyNumbers, poolPolicies } from "./policies";

const census = censusJson as unknown as Census,
  { policy } = thresholdsJson as unknown as Thresholds;
const recorded = new Chain(
  replayTransport(
    JSON.parse(readFileSync(new URL("../../../census/test/fixtures/prices-2026-12-24.json", import.meta.url), "utf8")),
  ),
);
const pool = (name: string) => census.pools.find((p) => p.name === name)!;
const policies = async (name: string) =>
  poolPolicies(pool(name), await priceSources(recorded, pool(name).oracle!, pool(name).reserves), policy);

test("exports a policy the contract takes for every asset it can read", async () => {
  const names: Record<string, string> = {};
  for (const p of census.pools.slice(0, 6)) {
    const r = await policies(p.name);
    expect(r.problems).toEqual([]);
    names[p.name] = r.policies.map((x) => x.reserve).join(" ");
    for (const { policy: x } of r.policies) {
      expect(x.ref_max_dev_bps).toBe(690);
      // A second price added later must not make the contract refuse.
      expect(
        policyProblems({
          ...x,
          refs: [{ source: { Sep40: ["OTHER", { Other: "X" }] }, max_age: 600 }],
          require_ref: true,
        }),
      ).toEqual([]);
    }
  }
  expect(names).toEqual({
    FixedV2: "XLM USDC EURC",
    "FixedV2.1": "XLM USDC EURC",
    YieldBloxV2: "XLM EURC AQUA USTRY CETES",
    Orbit: "XLM USTRY CETES",
    Forex: "XLM",
    Etherfuse: "XLM USDC CETES USTRY TESOURO",
  });
});

test("the start page names every pool that lends a token with a fixed price", async () => {
  const names = [
    ...readFileSync(new URL("../../../../eval/real-loans/recompute.ts", import.meta.url), "utf8").matchAll(
      /name: "([^"]+)",.* fixed: \["/g,
    ),
  ].map((m) => m[1]);
  for (const p of census.pools.slice(0, 6)) {
    const fixed = (await priceSources(recorded, p.oracle!, p.reserves))
      .filter((s) => s.kind === "fixed")
      .map((s) => s.asset);
    if (p.reserves.some((r) => fixed.includes(r.asset) && r.l_factor! > 0)) names.push(p.name);
  }
  expect(names.sort()).toEqual([...NO_FEED].sort());
});

test("FixedV2.1 gets a second price for XLM only, at 690", async () => {
  const f = fixedJson as unknown as FixedExample,
    p = pool("FixedV2.1");
  expect(f.pool).toBe(p.id);
  const second = Object.fromEntries(f.reserves.filter((r) => r.second_price).map((r) => [r.asset, r.second_price!]));
  const { policies: x, problems } = poolPolicies(
    p,
    await priceSources(recorded, p.oracle!, p.reserves),
    policy,
    second,
  );
  expect(problems).toEqual([]);
  expect(x.map(({ reserve, policy: q }) => [reserve, q.refs.length, q.require_ref, q.ref_max_dev_bps])).toEqual([
    ["XLM", 1, true, 690],
    ["USDC", 0, false, 690],
    ["EURC", 0, false, 690],
  ]);
  expect(x[0].policy.refs[0].source).toEqual({
    Sep40: ["CALI2BYU2JE6WVRUFYTS6MSBNEHGJ35P4AVCZYF3B6QOE3QKOB2PLE6M", { Stellar: x[0].asset }],
  });
});

test("asks for level 4 for FixedV2.1 and level 2 for the others", async () => {
  for (const p of census.pools.slice(0, 6)) {
    const { policies: x, problems } = await policies(p.name);
    expect([p.name, new Set(x.map((y) => y.policy.level)), problems]).toEqual([
      p.name,
      new Set([p.name === "FixedV2.1" ? 4 : 2]),
      [],
    ]);
  }
});

test("reports what the contract would refuse, by asset", () => {
  const s: PriceSource = {
    asset: pool("FixedV2").reserves[0].asset,
    kind: "feed",
    feed: "F",
    feed_asset: ["Other", "XLM"],
    max_dev_pct: 0,
    rounds: 20,
    newest_ts: 1,
    price: 1,
    second: null,
  };
  expect(poolPolicies(pool("FixedV2"), [s], { ...policy, records: 20 }).problems).toEqual([
    "XLM: records must be 1 to 19",
  ]);
  expect(
    poolPolicies(
      pool("FixedV2"),
      [
        { ...s, rounds: 9 },
        { ...s, rounds: null },
      ],
      policy,
    ).policies,
  ).toEqual([]);
});

test("every distance the policy page offers leaves room for a second price", () => {
  for (const dev of [100, 150, 200, 300, 500, 750, 1000, 1500, 2000, 3000]) {
    const p = {
      feed: "F",
      feed_asset: { Other: "X" },
      ...policyNumbers({ ...policy, max_dev_bps: dev, band_bps: dev }),
      refs: [{ source: { Sep40: ["R", { Other: "X" }] as [string, { Other: string }] }, max_age: 600 }],
    };
    expect([dev, policyProblems(p)]).toEqual([dev, []]);
  }
});

test("the steps follow the pool's route and use its real addresses", () => {
  const steps = (name: string) => installSteps(pool(name), ["A", "B"]);
  expect(steps("FixedV2")).toEqual([]);
  expect(steps("Orbit").map((s) => s.call)).toEqual([
    "deploy",
    "deploy",
    "set_policy",
    "set_policy_engine",
    "check",
    "propose_admin",
    "accept_pool_admin",
    "set_target",
    "is_ready",
    "set_mode",
  ]);
  const f = steps("FixedV2.1"),
    admin = "CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK";
  expect(f.map((s) => s.call)).toEqual([
    "deploy",
    "deploy",
    "set_policy",
    "set_policy_engine",
    "set_status_admin",
    "set_target",
    "check",
    "rehearse",
    "transfer_ownership",
    "accept_status_admin",
    "is_ready",
    "set_mode",
  ]);
  expect(f[8]).toMatchObject({ id: admin });
  expect(f[0].args[0]).toEqual(["dao", "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4"]);
  expect(f[4].args).toEqual([
    ["pool", pool("FixedV2.1").id],
    ["status_admin", admin],
  ]);
  expect(ownerCalls(f, 3)).toBe("17 calls");
  // Anything that isn't a real address or a plain value is marked.
  for (const s of f.filter((x) => !x.title))
    for (const [k, v] of s.args)
      expect([k, isPlaceholder(v) || /^[CG][A-Z2-7]{55}$|^(none|true|1 \(Active\))$/.test(v)]).toEqual([k, true]);
});

test("the hand-over is checked and rehearsed first, and the way out shuts the engine out first", () => {
  const f = installSteps(pool("FixedV2.1"), ["A"]),
    owner = "GBCAS7XIGDRZY4BMABJMGGW7J3YTITRRV5BTEMFQE5ZZSSVWHHX2ZSS4";
  const check = Object.fromEntries(f.find((s) => s.call === "check")!.args);
  expect([check["guardian.dao()"], check["engine.dao()"]]).toEqual([owner, owner]);
  expect(isPlaceholder(check["guardian.policy_engine()"])).toBe(true);
  expect(check["admin contract's entry"]).toBe("wasm 3dcd913e4583eb1bf5cf5dc0de197c5a77d944057cc7b4d7faf0379c2cb1b348");
  const { what, command } = f.find((s) => s.call === "check")!;
  expect(what).toContain("external_ref");
  expect(what).toContain("Planted storage");
  expect(command!.match(/stellar ledger entry fetch contract-data --contract/g)).toHaveLength(3);
  expect(command).toContain("--contract CDGQFAOSQXRZEEVAXL4CIWNJZJINYOHYRGFRUCWSNIMW2LBOVLUC3CPK --instance");
  expect(command).toContain('--network-passphrase "Public Global Stellar Network ; September 2015"');
  // A guardian for another owner is refused on this route only.
  expect(f.find((s) => s.call === "transfer_ownership")!.what).toContain("WrongOwner");
  expect(installSteps(pool("Orbit"), ["A"]).find((s) => s.call === "propose_admin")!.what).toContain(
    "made for another owner, can't be undone",
  );
  expect(f[0].who).toBe("The owners");
  expect(installSteps(pool("YieldBloxV2"), ["A"])[0].who).toBe("Someone the voters trust");
  expect(keepAndGive(pool("FixedV2.1")).give.join()).toContain("straight from one emergency stop to another");
  for (const name of ["FixedV2.1", "Orbit"]) {
    const { overrule, takeBack } = exits(pool(name));
    expect(overrule[0]).toContain("set_target(pool, false)");
    expect(overrule[1]).toContain("set_status");
    expect(takeBack[0]).toContain("set_policy_engine(none)");
  }
});

test("says who has to sign", () => {
  expect(whoSigns(pool("FixedV2.1"))).toBe("4 signatures, from the 7 keys that can sign for this account.");
  expect(whoSigns(pool("FixedV2"))).toMatch(/^Nobody can/);
  expect(whoSigns(pool("YieldBloxV2"))).toBe("Token holders, by vote.");
  for (const name of ["Orbit", "Forex", "Etherfuse"])
    expect(whoSigns(pool(name))).toBe("We don't list them for this pool.");
  for (const p of census.pools)
    if (p.name !== "FixedV2.1") expect(whoSigns(p) + why(p)).not.toMatch(/\d+ (hours|signatures?|keys)|\d of \d/);
  expect(why(pool("FixedV2.1"))).toContain("with 4 of 7 signatures");
});

test("names assets without a price", () => {
  expect(moneyLine(pool("Forex").money!)).toContain("USDx, EURx, GBPx");
  expect(moneyLine(pool("Orbit").money!)).not.toContain("Not counted");
});

test("the pool log counts live and later rounds apart, and an absent file gives nothing", () => {
  const round = (backfilled: boolean, closed_at: number, ...would: string[]) =>
    JSON.stringify({
      type: "round",
      backfilled,
      closed_at,
      reserves: Object.fromEntries(would.map((w, i) => [i, { would: w }])),
    });
  const log = [
    JSON.stringify({ type: "watch", config: { pool: "P" } }),
    round(true, 1, "freeze", "quiet"),
    round(true, 2, "stay_frozen"),
    JSON.stringify({ type: "gap", missing_rounds: 3 }),
    round(false, 9, "quiet"),
    round(false, 10, "freeze", "freeze"),
    '{"type":"rou',
  ].join("\n");
  expect(reducePoolLog(log)).toEqual({
    pool: "P",
    first_live_ts: 9,
    live: 2,
    live_stops: 2,
    backfilled: 2,
    backfilled_stops: 1,
    missing_rounds: 3,
  });
  expect(reducePoolLog("")).toBeNull();
});

test("flags a price the pool refuses, or one far from the feed or the second source", () => {
  const s = (price: number | null, second: number | null): PriceSource => ({
    asset: "A",
    kind: "feed",
    feed: "F",
    feed_asset: null,
    max_dev_pct: 0,
    rounds: 20,
    newest_ts: 1,
    price,
    second: { feed: "S", price: second },
  });
  expect(compare(1, s(1.01, 0.99))).toEqual({ flag: false, text: "Within 2%" });
  expect(compare(1, s(1, null))).toEqual({ flag: false, text: "Within 2%, feed only" });
  expect(compare(1, s(1, 1.25))).toEqual({ flag: true, text: "The pool's price is 20.0% from the second source" });
  expect(compare(1, s(0.5, 0.5)).text).toBe(
    "The pool's price is 100.0% from the feed and 100.0% from the second source",
  );
  expect(compare(null, s(1, 1)).flag).toBe(true);
  expect(compare(1, s(null, null))).toEqual({ flag: false, text: "Nothing to compare with" });
});
