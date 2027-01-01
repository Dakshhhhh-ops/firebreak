// The calls that `new-pool.ts --plan` lists and its test run makes: in an order that never leaves the pool open without the door, and in the form the contracts take.
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import {
  CODE,
  EXAMPLE,
  GUARDED_FEED,
  LATER,
  checkSettings,
  ownerCalls,
  type Settings,
} from "../../../scripts/new-pool.ts";
import { contract, isContractId, policyProblems, type PolicyJson } from "../src/index.ts";

const example: Settings = JSON.parse(readFileSync(EXAMPLE, "utf8"));
const steps = ownerCalls(example);
const at = (call: string, on: string, asset?: string) => {
  const found = steps.flatMap((s, i) => (s.call === call && s.on === on && s.asset === asset ? [i] : []));
  expect(found, `${call} ${on} ${asset}`).toHaveLength(1);
  return found[0];
};

test("the door is in charge before anybody can lend, and every asset has a policy and a ceiling by then", () => {
  const [offer, install] = [at("propose_admin", "pool"), at("install", "door")];
  expect(install).toBe(offer + 1);
  for (const { symbol } of example.assets) {
    expect(at("queue_set_reserve", "pool", symbol)).toBeLessThan(at("set_reserve", "pool", symbol));
    expect(at("set_policy", "engine", symbol)).toBeLessThan(at("set_rule", "door", symbol)); // the door refuses a rule without a policy
    expect(Math.max(at("set_reserve", "pool", symbol), at("set_rule", "door", symbol))).toBeLessThan(offer);
  }
  // A pool in Setup takes no money. Only these three calls lead out of it.
  expect(steps.slice(install + 1).map((s) => `${s.on}.${s.call}`)).toEqual([
    "fund.deposit",
    "door.set_status",
    "pool.update_status",
  ]);
  expect(steps).toHaveLength(10 + 4 * example.assets.length);
});

test("no call uses an address before the call that makes it", () => {
  const made = {
    [LATER.pool]: at("deploy", "factory"),
    [LATER.engine]: at("create", "engine"),
    [LATER.door]: at("create", "door"),
  };
  steps.forEach((s, i) => {
    const used =
      JSON.stringify(s.args, (_, v) => (typeof v === "bigint" ? String(v) : v)) +
      (s.call === "create" || s.call === "upload" ? "" : { ...LATER, factory: "", fund: "" }[s.on]);
    for (const [name, from] of Object.entries(made))
      if (used.includes(name)) expect(i, `call ${i + 1} uses ${name}`).toBeGreaterThan(from);
  });
});

test("the arguments are the contracts' own, in their order", () => {
  for (const s of steps.filter(({ call }) => call !== "upload")) {
    const spec = contract.Spec.fromWasm(readFileSync(new URL(`../../../${CODE[s.on]}`, import.meta.url)));
    expect(Object.keys(s.args), s.call).toEqual(
      spec.getFunc(s.call === "create" ? "__constructor" : s.call).inputs.map((i) => i.name.toString()),
    );
  }
  expect(() => checkSettings(example)).not.toThrow();
});

test("a ceiling is in the smallest unit of its token, and the engine would take every policy", () => {
  expect(steps[at("set_rule", "door", "USDC")].args).toMatchObject({ cap: 100_000_000_000n, max_gap_bps: 100 }); // 10,000 USDC
  // The policies tried on real prices and against the real contracts, in eval/second-sources. There the pools have another feed, and a lock without the worst-price rule, which needs 9 earlier prices.
  const tried = JSON.parse(
    readFileSync(new URL("../../../eval/second-sources/policies.json", import.meta.url), "utf8"),
  );
  for (const { symbol, token } of example.assets) {
    const { policy } = steps[at("set_policy", "engine", symbol)].args as any,
      [redstone, chainlink] = policy.refs,
      name = { Stellar: token };
    const asJson = {
      ...policy,
      feed_asset: name,
      max_age: Number(policy.max_age),
      refs: [
        { source: { Sep40: [redstone.source.values[0], name] }, max_age: Number(redstone.max_age) },
        {
          source: { Chainlink: [chainlink.source.values[0], chainlink.source.values[1].toString("hex")] },
          max_age: Number(chainlink.max_age),
        },
      ],
    } as PolicyJson;
    expect(redstone.source.values[1]).toEqual({ tag: "Stellar", values: [token] });
    expect(asJson).toEqual({ ...tried[symbol].policy, min_history: 18, feed: example.pool.oracle, feed_asset: name });
    expect(policyProblems(asJson)).toEqual([]);
    expect([redstone, chainlink].every((r) => isContractId(r.source.values[0]))).toBe(true);
  }
});

test("the example puts in enough insurance, going by the fund's exchange pool on 27 December 2026", () => {
  const { backstops } = JSON.parse(
    readFileSync(new URL("../../census/snapshots/census-2026-12-27.json", import.meta.url), "utf8"),
  );
  const { pool_factory, lp } = backstops.find((b: { id: string }) => b.id === example.insurance.fund);
  expect(pool_factory).toBe(example.pool_factory);
  // Blend's rule, in whole tokens: BLND^4 * USDC has to reach 100,000^5 (pool/src/pool/status.rs).
  const enough = (shares: number) =>
    Math.floor((shares * lp.blnd) / lp.total_supply) ** 4 * Math.floor((shares * lp.usdc) / lp.total_supply) >= 1e25;
  expect([473, 474, example.insurance.tokens].map(enough)).toEqual([false, true, true]); // docs/NEW-POOL.md says 474
});

test("settings that cannot work are refused, with the reason", () => {
  const [xlm] = example.assets,
    wrong = (more: Partial<Settings>) => () => checkSettings({ ...example, ...more });
  expect(wrong({ assets: Array(9).fill(xlm) })).toThrow("1 to 8 assets");
  expect(wrong({ assets: [] })).toThrow("1 to 8 assets");
  const [redstone, chainlink] = xlm.second_prices,
    seconds = (...second_prices: typeof xlm.second_prices) => wrong({ assets: [{ ...xlm, second_prices }] });
  expect(seconds({ source: { Sep40: [example.pool.oracle, { Other: "XLM" }] }, max_age: 600 })).toThrow(
    "source of XLM is there twice",
  );
  expect(seconds(redstone, redstone)).toThrow("source of XLM is there twice");
  expect(seconds()).toThrow("second_prices of XLM needs 1 to 4 sources");
  expect(seconds({ ...redstone, max_age: 0 })).toThrow("needs a max_age");
  expect(
    seconds(redstone, { ...chainlink, source: { Chainlink: [example.pool.oracle.replace("CALI", "CALJ"), "017b"] } }),
  ).toThrow("set_policy for XLM");
  expect(wrong({ assets: [{ ...xlm, hourly_ceiling: 0.5 }] })).toThrow("hourly_ceiling of XLM");
  expect(wrong({ assets: [{ ...xlm, price_rule: { band_bps: 750 } as never }] })).toThrow("price_rule of XLM");
  const history = (min_history?: number) => ({
    ...example,
    assets: [{ ...xlm, price_rule: { ...xlm.price_rule, min_history } }],
  });
  expect(() => checkSettings(history(20))).toThrow("min_history of XLM");
  const asked = (min_history?: number) =>
    (ownerCalls(history(min_history)).find((s) => s.call === "set_policy")!.args.policy as PolicyJson).min_history;
  expect([asked(), asked(18)]).toEqual([9, 18]);
  expect(wrong({ insurance: { ...example.insurance, tokens: 1.5 } })).toThrow("insurance.tokens");
  expect(wrong({ assets: [{ ...xlm, token: "<the token>" }] })).toThrow("queue_set_reserve for XLM");
  const factor = (c_factor: number) => wrong({ assets: [{ ...xlm, reserve: { ...xlm.reserve, c_factor } }] });
  expect(factor(10_000_000)).toThrow("c_factor of XLM has to be below 100%"); // docs/DOOR.md, limits
  expect(factor(9_900_000)).not.toThrow();
  const { c_factor, ...rest } = xlm.reserve;
  expect(wrong({ assets: [{ ...xlm, reserve: { ...rest, collateral_factor: c_factor } as never }] })).toThrow(
    "queue_set_reserve for XLM",
  );
});

test("fewer than 18 earlier prices are refused, also when the file says nothing, unless the user accepts it", () => {
  const [xlm, ...others] = example.assets,
    { min_history: _, ...silent } = xlm.price_rule;
  const last = (price_rule: typeof xlm.price_rule): Settings => ({
    ...example,
    assets: [...others, { ...xlm, price_rule }],
  });
  for (const [rule, says] of [
    [{ ...silent, min_history: 17 }, "min_history of XLM is 17. It should be 18"],
    [{ ...silent, min_history: 1 }, "is 1. It"],
    [silent, "counts as 9. It should be 18"],
  ] as const) {
    expect(() => checkSettings(last(rule))).toThrow(says);
    expect(() => checkSettings(last(rule))).toThrow("--accept-short-history");
    expect(() => checkSettings(last(rule), true)).not.toThrow();
  }
  for (const min_history of [18, 19]) expect(() => checkSettings(last({ ...silent, min_history }))).not.toThrow();
  // The flag accepts nothing else.
  expect(() => checkSettings(last({ ...silent, min_history: 20 }), true)).toThrow("has to be 1 to 19");
  expect(() =>
    checkSettings({ ...example, assets: [{ ...xlm, reserve: { ...xlm.reserve, c_factor: 10_000_000 } }] }, true),
  ).toThrow("below 100%");
});

test("with a guarded feed as the price of the pool, the door judges the source that keeps older prices", () => {
  const guarded: Settings = {
    ...example,
    judged_feed: example.pool.oracle,
    pool: { ...example.pool, oracle: example.pool_factory },
  }; // any other contract will do
  expect(() => checkSettings(guarded)).not.toThrow();
  const calls = ownerCalls(guarded),
    policies = calls.filter((s) => s.call === "set_policy");
  expect(calls.find((s) => s.call === "deploy")!.args.oracle).toBe(guarded.pool.oracle);
  expect(policies.map((s) => (s.args.policy as any).feed)).toEqual(example.assets.map(() => guarded.judged_feed));
  // The saved file takes the arguments that the script gives it.
  const feed = contract.Spec.fromWasm(readFileSync(new URL(`../../../${GUARDED_FEED}`, import.meta.url)));
  expect(feed.getFunc("__constructor").inputs.map((i) => i.name.toString())).toEqual([
    "sources",
    "max_gap_bps",
    "max_age",
  ]);
});
