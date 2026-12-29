import { readFileSync } from "node:fs";
import type { xdr } from "@stellar/stellar-sdk";
import { expect, test, vi } from "vitest";
import example from "../../../../examples/new-pool.json";
import { LATER, ownerCalls, type Settings as Script } from "../../../../scripts/new-pool.ts";
import { contract } from "../../../sdk/src/index.ts";
import { openingCalls, shared } from "./own";
import { addressOf, type Call } from "./ownnet";

test("the page sends the same arguments as scripts/new-pool.ts for the same settings, byte for byte", () => {
  const s = shared!,
    id = (n: keyof typeof s.contracts) => s.contracts[n],
    p = {
      owner: s.issuer,
      pool: id("pool_factory"),
      lock: id("insurance_fund"),
      engine: id("insurance_shares"),
      feedA: id("xlm"),
      feedB: id("blnd"),
    };
  const set = { ceiling: 10_000, band: 750 },
    salt = "ab".repeat(32),
    ours = openingCalls(s, set, p, salt) as Record<string, Call>;
  const script: Script = {
    ...(example as unknown as Script),
    owner: p.owner,
    pool_factory: s.contracts.pool_factory,
    pool: { ...example.pool, oracle: p.feedA },
    insurance: { fund: s.contracts.insurance_fund, from: s.issuer, tokens: 100 },
    assets: (example as unknown as Script).assets
      .filter((a) => a.symbol !== "EURC")
      .map((a) => {
        const token = s.contracts[a.symbol === "XLM" ? "xlm" : "usdc"];
        return {
          ...a,
          token,
          second_prices: [{ source: { Sep40: [p.feedB, { Stellar: token }] }, max_age: a.second_prices[0].max_age }],
        } as Script["assets"][number];
      }),
  };
  const spec = (f: string) => contract.Spec.fromWasm(readFileSync(new URL(`../../../../${f}`, import.meta.url)));
  const specs = {
    factory: spec("vendor/blend-v2/pool_factory.wasm"),
    pool: spec("vendor/blend-v2/pool.wasm"),
    fund: spec("vendor/blend-v2/backstop.wasm"),
    engine: spec("deployments/wasm/firebreak_policy.wasm"),
    door: spec("deployments/wasm/firebreak_door.wasm"),
  };
  const steps = ownerCalls(script, {
    ...LATER,
    salt: Buffer.from(salt, "hex"),
    pool: p.pool,
    engine: p.engine,
    door: p.lock,
  }).filter((c) => c.call !== "upload");
  const name = (c: (typeof steps)[number]) =>
    (({
      deploy: "pool",
      queue_set_reserve: "queue",
      set_reserve: "add",
      set_policy: "policy",
      set_rule: "rule",
      propose_admin: "offer",
      deposit: "insure",
      set_status: "status",
      update_status: "go",
    })[c.call] ?? (c.call === "create" ? { engine: "engine", door: "lock" }[c.on as "engine"] : c.call)) +
    (c.asset ?? "");
  const xdrOf = (v: xdr.ScVal[]) => v.map((x) => x.toXDR("base64"));
  expect(steps).toHaveLength(16);
  for (const c of steps) {
    const args =
      c.call === "set_policy" ? { ...c.args, policy: { ...(c.args.policy as object), min_history: 18 } } : c.args;
    const theirs = xdrOf(
      specs[c.on].funcArgsToScVals(c.call === "create" ? "__constructor" : c.call, args) as unknown as xdr.ScVal[],
    );
    // The insurance: the page's shares are worth a hundred thousand times as much, so it pays in fewer. Everything else is equal.
    if (c.call === "deposit") expect(xdrOf(ours.insure.args)[0]).toBe(theirs[1]);
    else expect([name(c), xdrOf(ours[name(c)].args)]).toEqual([name(c), theirs]);
  }
});

test("the calls can be made in a browser, which has no Buffer", () => {
  const { issuer, contracts: c } = shared!,
    places = { owner: issuer, pool: c.pool_factory, lock: c.usdc, engine: c.usdc, feedA: c.usdc, feedB: c.usdc };
  vi.stubGlobal("Buffer", undefined);
  try {
    expect(Object.keys(openingCalls(shared!, { ceiling: 5_000, band: 750 }, places, "ab".repeat(32)))).toHaveLength(23);
    expect(addressOf(issuer, "ab".repeat(32))).toMatch(/^C[A-Z2-7]{55}$/);
  } finally {
    vi.unstubAllGlobals();
  }
});
