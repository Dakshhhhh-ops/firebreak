import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { beforeEach, expect, test, vi } from "vitest";
import ladder from "../generated/ladder.json";
import { climb, type Early, restage } from "./Ladder";

// A stand-in for the test network: every call is written down.
const net = vi.hoisted(() => ({ calls: [] as string[], age: 9000, stage: true as boolean | "throw" }));
vi.mock("../lib/rob", () => ({ money: async (key: string) => void net.calls.push(`faucet ${key}`) }));
vi.mock("../lib/chain", async (actual) => ({
  ...(await actual<typeof import("../lib/chain")>()),
  ledgerTime: async () => 10_000,
  simulate: async () => ({ value: { timestamp: BigInt(10_000 - net.age) } }),
  throwawayKey: async (r: string) => r,
  // Lock v3's two dry runs never answer here: what the page knows before them is the prices' age.
  dryRun: () => new Promise(() => {}),
  submit: async (key: string, contract: string, fn: string, args: xdr.ScVal[]) => {
    if (net.stage === "throw") throw new Error("Stellar's test network doesn't answer right now.");
    net.calls.push(`${fn}(${scValToNative(args[0])}) ${contract === ladder!.feed ? "A" : "B"} by ${key}`);
    return { hash: "h", ok: net.stage, code: null, by: null };
  },
}));
beforeEach(() => {
  net.calls = [];
  net.age = 9000;
  net.stage = true;
});

test("an old price: a new wallet from the faucet writes stage(false) into both feeds, one after the other", async () => {
  expect(await restage(ladder!)).toBe(true);
  expect(net.calls).toEqual(["faucet fresh 1", "stage(false) A by fresh 1", "stage(false) B by fresh 1"]);
});

test("a price written under a minute ago is left alone, maybe another visitor's lie", async () => {
  net.age = 10;
  expect(await restage(ladder!)).toMatch(/less than a minute ago/);
  expect(net.calls).toEqual([]);
});

test("a write that fails or a network that is gone says why, and never throws", async () => {
  net.stage = false;
  expect(await restage(ladder!)).toMatch(/failed/);
  net.stage = "throw";
  expect(await restage(ladder!)).toMatch(/doesn't answer/);
});

test("the prices' age is told as soon as the feed is read, before lock v3 answers the two loans", async () => {
  net.age = 3420;
  const early = await new Promise<Early>((told) => void climb(ladder!, told));
  expect(early).toEqual({ age: 3420, written: 10_000 - 3420 });
});
