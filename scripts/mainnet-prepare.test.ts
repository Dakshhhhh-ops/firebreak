// node --test scripts/mainnet-prepare.test.ts
// The fee and reserve arithmetic of mainnet-prepare.ts, and that the script only reads and simulates: it never signs or sends.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  BASE_RESERVE,
  CODE,
  L,
  after,
  deployedAt,
  lpSpotCost,
  maxFee,
  meetsThreshold,
  minBackstop,
  poolAt,
  ready,
  spendable,
  total,
  xlm,
} from "./mainnet-prepare.ts";

test("stroops print as XLM with all seven decimals", () => {
  assert.equal(xlm(481_877_006n), "48.1877006");
  assert.equal(xlm(200n), "0.0000200");
  assert.equal(xlm(-957_862_637n), "-95.7862637");
});

test("what an account can spend, what a transaction costs, and the sum", () => {
  assert.equal(BASE_RESERVE, 5_000_000n);
  assert.equal(spendable(20_072_472n, 0), 10_072_472n); // two base entries: 1 XLM held
  assert.equal(spendable(1_000_000_000n, 3, 50_000_000n), 1_000_000_000n - 25_000_000n - 50_000_000n);
  assert.equal(maxFee(200n, 485_455_632n), 485_455_832n);
  assert.equal(
    total([
      { fee: 10n, reserve: 0n },
      { fee: 5n, restore: 2n, reserve: 1n },
    ]),
    18n,
  );
});

test("contract addresses are mainnet ones, and the files are the ones named", () => {
  const g = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
    s = Buffer.alloc(32);
  assert.notEqual(deployedAt(g, s), deployedAt(g, s, "Test SDF Network ; September 2015"));
  assert.equal(CODE.lock.file, "deployments/wasm/firebreak_door_v3.wasm");
  assert.ok(CODE.lock.sha256.startsWith("5b65c0b3"));
});

test("the script has no code that signs or sends", () => {
  const code = readFileSync(new URL("./mainnet-prepare.ts", import.meta.url), "utf8");
  assert.equal(
    code.match(/sendTransaction|submitTransaction|\.sign\(|Keypair|secret|signTransaction|fromSecret/i)?.[0],
    undefined,
  );
  for (const [, m] of code.matchAll(/\b(?:net|test)\.(\w+)\(/g))
    assert.ok(
      [
        "getNetwork",
        "getLatestLedger",
        "getAccountEntry",
        "getLedgerEntries",
        "getFeeStats",
        "simulateTransaction",
      ].includes(m),
      `calls ${m}`,
    );
});

test("Blend's backstop threshold: BLND^4 x USDC of the pool's LP tokens, in whole tokens, reaches 100k^5", () => {
  const T = 10_000_000n;
  // One BLND and one USDC in each LP token: 100,000 tokens exactly, and one stroop less floors to 99,999 whole BLND
  assert.equal(minBackstop(T, T, T), 100_000n * T);
  assert.equal(meetsThreshold(100_000n * T - 1n, T, T, T), false);
  // The census of 27 Dec: v2.1's LP held 14,739,892.6759887 BLND and 26,677.897625 USDC for 19,753.0846224 tokens
  const need = minBackstop(197_530_846_224n, 147_398_926_759_887n, 266_778_976_250n)!;
  assert.ok(
    meetsThreshold(need, 197_530_846_224n, 147_398_926_759_887n, 266_778_976_250n) &&
      !meetsThreshold(need - 1n, 197_530_846_224n, 147_398_926_759_887n, 266_778_976_250n),
  );
  assert.ok(need > 450n * T && need < 500n * T, `${need}`);
  // v2's LP: 11 BLND and 0.02 USDC for 1.86e20 tokens. No deposit can ever meet it
  assert.equal(minBackstop(186_208_326_131_163_370_000n * T, 113_586_659n, 197_233n), undefined);
  // Blend's spot price: 5 x the USDC in a token
  assert.equal(lpSpotCost(2n * T, T, 3n * T), 30n * T);
});

test("a pool's address from Blend's factory, its salt and its admin: our testnet pool of 29 Dec (deployments/testnet-test-pool.json, tx 20cda9a5…)", () => {
  const salt = Buffer.from("dd86c235b36ade67b54750c280027a8e9160885b8564778be06e96c58512aaa3", "hex");
  assert.equal(
    poolAt(
      "CCLENZTYXKJPXHVFBGTKDDHSRCZRG7Z2CBVEUKMQFWPYRHIW3BFAJYWU",
      salt,
      "GAP7NU2MUMDSP2CNMA2SDN4QUDN47NU4VSWFZLS4XSMKQN3ZONWVXQMP",
      "Test SDF Network ; September 2015",
    ),
    "CCPH47TBIC5K4XB65HZVQMEEKFZOY2P7M3Q2MK2UCF6JDYDY3AQ76BMR",
  );
});

test("option B in rounds: each run writes what the network has everything for, and install comes last", () => {
  const deps = after(true, ["XLM", "USDC"]),
    done = new Set<string>(),
    rounds: string[][] = [];
  for (let r = ready(deps, done); r.length; r = ready(deps, done)) {
    rounds.push(r);
    r.forEach((k) => done.add(k));
  }
  assert.equal(done.size, Object.keys(deps).length); // nothing is left waiting forever
  assert.equal(rounds.length, 6);
  assert.deepEqual(rounds[0].sort(), [L.deploy, L.uploadEngine, L.uploadLock].sort());
  assert.deepEqual(rounds.at(-1), [L.install]);
  const round = (k: string) => rounds.findIndex((r) => r.includes(k));
  for (const [k, ds] of Object.entries(deps)) for (const d of ds) assert.ok(round(d) < round(k), `${k} before ${d}`);
  // Part way: the pool and both reserves are in, the lock is not. Only the lock, the policies and nothing of the hand-over can be written
  const half = new Set([
    L.uploadEngine,
    L.uploadLock,
    L.engine,
    L.deploy,
    L.queue("XLM"),
    L.reserve("XLM"),
    L.queue("USDC"),
    L.reserve("USDC"),
  ]);
  assert.deepEqual(ready(deps, half).sort(), [L.lock, L.policy("XLM")].sort());
  // Two calls that add to the same list never share a round: the second one's simulation would not see the first
  for (const f of [L.reserve, L.policy, L.rule]) assert.ok(round(f("XLM")) < round(f("USDC")), f("USDC"));
  // Option A is unchanged: two uploads, then the engine and the lock that names no pool
  assert.deepEqual(ready(after(false, []), new Set()), [L.uploadEngine, L.uploadLock]);
  assert.deepEqual(ready(after(false, []), new Set([L.uploadEngine, L.uploadLock])), [L.engine, L.lockA]);
});

test("the rehearsal signs, and only on the test network", () => {
  const code = readFileSync(new URL("./mainnet-rehearsal.ts", import.meta.url), "utf8");
  assert.match(code, /--network testnet/);
  assert.match(code, /assertTestnet\(\)/);
  assert.doesNotMatch(code, /Public Global Stellar Network/);
});
