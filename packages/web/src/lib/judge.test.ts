import { Keypair, scValToNative, StrKey, type xdr } from "@stellar/stellar-sdk";
import { beforeEach, expect, test, vi } from "vitest";
import { judge, type Judged, type V3 } from "./judge";

// A stand-in for the test network: every call is written down, and the lock fails the loan with its error 8.
const net = vi.hoisted(() => ({
  calls: [] as string[],
  loan: "fail" as "fail" | "throw",
  keys: new Map<string, string>(),
}));
/** The role a key was made for, so the calls read as words. */
const role = (key: string) => [...net.keys].find(([, k]) => k === key)?.[0] ?? key;
const id = (c: string) => ({ id: StrKey.encodeContract(Buffer.alloc(32, c)) });
const d: V3 = {
  contracts: {
    collateral: id("X"),
    token_xlm: id("U"),
    feed_a: id("A"),
    feed_b: id("B"),
    new_pool: id("N"),
    new_lock: id("Q"),
  },
  asset: { code: "sUSTRY", issuer: "G" },
  collateral: "15300323",
  loans: [{ amount: "6124927830" }],
};
vi.mock("./rob", () => ({ money: async (key: string) => void net.calls.push(`faucet ${role(key)}`) }));
vi.mock("./chain", async (actual) => ({
  ...(await actual<typeof import("./chain")>()),
  onTestnet: async () => void net.calls.push("testnet?"),
  throwawayKey: async (r: string) => {
    if (!net.keys.has(r)) net.keys.set(r, Keypair.random().publicKey());
    return net.keys.get(r)!;
  },
  buy: async (key: string, _: unknown, units: string) => void net.calls.push(`buy ${units} ${role(key)}`),
  dryRunLike: async () => ({}),
  submit: async (key: string, contract: string, fn: string, args: xdr.ScVal[]) => {
    if (fn === "stage") {
      net.calls.push(`${contract === d.contracts.feed_a.id ? "A" : "B"} ${scValToNative(args[0]) ? "lies" : "true"}`);
      return { hash: `stage ${net.calls.length}`, ok: true, code: null, by: null };
    }
    net.calls.push(`loan ${role(key)}`);
    if (net.loan === "throw") throw new Error("Stellar's test network doesn't answer right now.");
    return { hash: "f".repeat(64), ok: false, code: 8, by: contract, value: undefined };
  },
}));
beforeEach(() => {
  net.calls = [];
  net.loan = "fail";
});

const run = async () => {
  let j: Partial<Judged> = {};
  const seen: string[] = [];
  await judge(d, (news) => {
    j = { ...j, ...news };
    if (news.stage) seen.push(news.stage);
  });
  return { j, seen };
};

test("the wallet's own loan at a false price fails at lock v3 with its named error, and the prices go back", async () => {
  const { j, seen } = await run();
  expect(seen).toEqual(["keys", "money", "lie", "loan", "back", "over"]);
  expect(j).toMatchObject({ hash: "f".repeat(64), failed: true, answer: "contract #8" });
  expect(role(j.you!)).toBe("judge you 1");
  expect(j.label).toBe("NotCovered (error 8)");
  expect(j.words).toMatch(/lock refused the loan/);
  expect(j.back).toHaveLength(2);
  expect(j.trouble).toBeUndefined();
  const at = (s: string) => net.calls.indexOf(s);
  expect(at("testnet?")).toBe(0);
  // Both sources lie before the loan, and are true again after it. The wallet that asks is the one the faucet paid.
  expect(Math.max(at("A lies"), at("B lies"), at("buy 2 judge you 1"))).toBeLessThan(at("loan judge you 1"));
  expect(Math.min(at("A true"), at("B true"))).toBeGreaterThan(at("loan judge you 1"));
  expect(net.calls).toContain("faucet judge you 1");
});

test("a network that stops answering is said so, the prices still go back, and each press has new keys", async () => {
  net.loan = "throw";
  const { j } = await run();
  expect(j.trouble).toMatch(/doesn't answer/);
  expect(j.hash).toBeUndefined();
  expect(net.calls.slice(-2).sort()).toEqual(["A true", "B true"]);
  expect(role(j.you!)).toBe("judge you 2");
});
