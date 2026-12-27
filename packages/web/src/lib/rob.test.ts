import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Door } from "./door";
import { rob, type Run } from "./rob";

// A small stand-in for the test network: two pools, the door, and the price both pools read.
const net = vi.hoisted(() => {
  class Refused extends Error { constructor(readonly code: number) { super(`Engine words for ${code}`); } }
  const start = () => ({ price: 1.057, at: 0, usdc: 0, funded: false, sent: [] as string[], over: false, broken: false, faucet: true, online: true, stageFails: false, before: (_: string) => {} });
  return { Refused, start, s: start() };
});
const id = (c: string) => ({ id: `C${c.repeat(55)}` });
const d: Door = {
  contracts: { collateral: id("X"), token_usdc: id("U"), feed_a: id("A"), feed_b: id("B"), open_pool: id("O"), door_pool: id("P"), door: id("D") },
  loans: [{ symbol: "sUSDC", amount: "140000000", usd: 14 }, { symbol: "sUSDC", amount: "10001967040", usd: 1000.196704 }],
  collateral: "1530032374", small_loan: "100000000", prices: { normal: 1.057, bad: 106.74 }, policy: { records: 19, max_dev_bps: 750 },
};

vi.mock("./chain", () => {
  const { Refused } = net, now = () => Math.floor(Date.now() / 1000);
  return {
    Refused, addr: (x: string) => x, stellarAsset: (x: string) => x,
    blendRequests: (_: string, r: { amount: bigint }[]) => [r[1].amount],
    throwawayKey: async () => { if (!net.s.online) throw new TypeError("Failed to fetch"); return "GVISITOR"; },
    exists: async () => net.s.funded,
    fund: async () => { if (!net.s.faucet) throw new Error("Friendbot, the testnet faucet, didn't answer. Try again in a minute."); net.s.funded = true; return "f"; },
    ledgerTime: async () => now(),
    simulate: async (c: string, fn: string) => ({ ledger: 1, value: fn === "balance" ? BigInt(Math.round(net.s.usdc * 1e7))
      : { price: BigInt(Math.round((c[1] === "A" ? net.s.price : 1.057) * 1e6)) * 10n ** 8n, timestamp: BigInt(net.s.at) } }),
    submit: async (_: string, c: string, fn: string, args: unknown[]) => {
      const s = net.s, name = `${fn} ${c[1]}`;
      s.before(name);
      if (fn === "stage") {
        if (s.stageFails) throw new Error("The network did not take the transaction (TRY_AGAIN_LATER). Try again.");
        const bad = scValToNative(args[0] as xdr.ScVal) as boolean;
        if (c[1] === "A") { s.price = bad ? 106.74 : 1.057; s.at = now(); }
        s.sent.push(`${bad ? "bad" : "normal"} ${c[1]}`);
        return { hash: `${s.sent.length}`, ok: true, code: null };
      }
      const usd = Number(args[0]) / 1e7, wrong = s.price !== 1.057;
      if (c[1] === "D" && s.over) throw new Refused(2);
      if (c[1] === "D" && wrong && !s.broken) { s.sent.push("door refused"); return { hash: `${s.sent.length}`, ok: true, code: null, value: ["Refused", "X", 2] }; }
      if (usd > 100 && !wrong) throw new Refused(1205);
      s.usdc += usd;
      s.sent.push(`${c[1] === "D" ? "door" : "open"} lent ${Math.round(usd)}`);
      return { hash: `${s.sent.length}`, ok: true, code: null, value: c[1] === "D" ? ["Done"] : {} };
    },
  };
});

const now = () => Math.floor(Date.now() / 1000);
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-27T16:00:00Z") }); net.s = { ...net.start(), at: now() }; });
afterEach(() => { vi.useRealTimers(); });

async function visit() {
  const stages: string[] = [];
  let run = {} as Run;
  const done = rob(d, (news) => { run = { ...run, ...news }; if (news.stage) stages.push(news.stage); });
  await vi.runAllTimersAsync();
  await done;
  return { run, stages, sent: net.s.sent };
}

test("a visitor gets an honest loan, is paid by one pool and refused by the other, and leaves a normal price behind", async () => {
  const { run, stages, sent } = await visit();
  expect(stages).toEqual(["money", "prices", "honest", "jump", "open", "door", "back", "over"]);
  expect(sent).toEqual(["door lent 10", "bad A", "open lent 1000", "door refused", "normal A"]);
  expect(run).toMatchObject({ honest: { hash: "1", verdict: "lent" }, jump: "2", open: { hash: "3", verdict: "lent" }, door: { hash: "4", verdict: "refused", got: 0 }, back: "5" });
  expect([run.honest!.got, run.open!.got].map(Math.round)).toEqual([10, 1000]);
  expect(run.trouble).toBeUndefined();
  // The next visitor can start at once.
  net.s.usdc = 0;
  expect((await visit()).run.trouble).toBeUndefined();
});

test("old prices are written again before the first loan", async () => {
  net.s.at = now() - 3600;
  expect((await visit()).sent.slice(0, 3)).toEqual(["normal B", "normal A", "door lent 10"]);
});

test("waits for a visitor who is at it, and repairs a wrong price that was left behind", async () => {
  net.s.price = 106.74;
  setTimeout(() => { net.s.price = 1.057; net.s.at = now(); }, 10_000);
  const first = await visit();
  expect(first.stages.slice(0, 3)).toEqual(["money", "turn", "turn"]);
  expect(first.sent[0]).toBe("door lent 10");

  net.s = { ...net.start(), price: 106.74, at: now() - 60 };
  const second = await visit();
  expect(second.stages).not.toContain("turn");
  expect(second.sent.slice(0, 2)).toEqual(["normal A", "door lent 10"]);
  expect(second.run.trouble).toBeUndefined();
});

test("if another visitor sets the price back in the middle, the run proves nothing and says so", async () => {
  net.s.before = (call) => { if (call === "submit O") net.s.price = 1.057; };
  const open = (await visit()).run;
  expect(open.open).toMatchObject({ hash: null, verdict: "unclear", got: 0 });
  expect(open.door).toBeUndefined();
  expect(open.trouble).toContain("Another visitor had set it back");
  expect(open.back).toBeDefined();

  net.s = { ...net.start(), at: now(), before: (call) => { if (call === "submit D" && net.s.sent.length > 2) net.s.price = 1.057; } };
  const door = (await visit()).run;
  expect(door.open!.verdict).toBe("lent");
  expect(door.door).toMatchObject({ verdict: "unclear", got: 0 });
  expect(door.trouble).toContain("not because of the wrong price");
});

test("if another visitor makes the price jump just before the honest loan, the refusal is not shown as a proof", async () => {
  net.s.before = (call) => { if (call === "submit D") net.s.price = 106.74; };
  const { run, sent } = await visit();
  expect(run.trouble).toContain("Your honest loan was not paid: another visitor had just made the price jump");
  expect(run.open).toBeUndefined();
  // This visitor did not make the price wrong, so the other one sets it back.
  expect(sent).toEqual(["door refused"]);
});

test("says it when the pool's hourly limit is used up", async () => {
  net.s.over = true;
  const { run } = await visit();
  expect(run.trouble).toBe("Your honest loan was not paid: only so much may leave this pool in an hour, and other visitors have used that up. It can take up to two hours until it lends again.");
  expect(run.trouble).not.toContain("Engine words");
  expect(run.jump).toBeUndefined();
});

test("a door that pays at the wrong price is shown as a loan, not as trouble", async () => {
  net.s.broken = true;
  const { run } = await visit();
  expect(run.door!.verdict).toBe("lent");
  expect(Math.round(run.door!.got)).toBe(1000);
  expect(run.trouble).toBeUndefined();
});

test("without a faucet or a network nothing is sent, and the reason is there", async () => {
  net.s.faucet = false;
  const dry = await visit();
  expect(dry.run).toMatchObject({ stage: "over", trouble: expect.stringContaining("faucet") });
  net.s = { ...net.start(), online: false };
  const offline = await visit();
  expect(offline.run).toMatchObject({ stage: "over", trouble: "The test network can't be reached right now." });
  expect([...dry.sent, ...offline.sent]).toEqual([]);
});

test("does not claim that the price is back if that failed", async () => {
  net.s.before = (call) => { if (call === "stage A" && net.s.price !== 1.057) net.s.stageFails = true; };
  const { run } = await visit();
  expect(run.door!.verdict).toBe("refused");
  expect(run.back).toBeUndefined();
  expect(run.stage).toBe("over");
});
