import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Door } from "./door";
import { rob, type Run } from "./rob";

// A small stand-in for the test network: two pools, the door, and the price both pools read.
const net = vi.hoisted(() => {
  class Refused extends Error { constructor(readonly code: number) { super(`Engine words for ${code}`); } }
  /** `at`: when each price was written. `writers`: who wrote the normal prices. `poor`: a key the faucet turns away. `late`: one it pays that many seconds later. `reachable`: false if the network was there when the page was loaded, but is gone now. */
  const start = (at = 0) => ({ price: 1.057, at: { A: at, B: at } as Record<string, number>, usdc: 0, funded: new Set<string>(), sent: [] as string[], writers: [] as string[], over: false, broken: false, faucet: true, poor: "", late: { GSECOND: 0 } as Record<string, number>, online: true, reachable: true, stageFails: false, before: (_: string) => {} });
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
    throwawayKey: async (role?: string) => { if (!net.s.online) throw new TypeError("Failed to fetch"); return role ? "GSECOND" : "GVISITOR"; },
    exists: async (who: string) => net.s.reachable && net.s.funded.has(who),
    fund: async (who: string) => { if (!net.s.faucet || who === net.s.poor) throw new Error("Friendbot, the testnet faucet, didn't answer. Try again in a minute."); await new Promise((r) => setTimeout(r, (net.s.late[who] ?? 0) * 1000)); net.s.funded.add(who); return "f"; },
    ledgerTime: async () => now(),
    simulate: async (c: string, fn: string) => {
      if (!net.s.reachable) throw new TypeError("Failed to fetch");
      return { ledger: 1, value: fn === "balance" ? BigInt(Math.round(net.s.usdc * 1e7))
        : { price: BigInt(Math.round((c[1] === "A" ? net.s.price : 1.057) * 1e6)) * 10n ** 8n, timestamp: BigInt(net.s.at[c[1]]) } };
    },
    submit: async (who: string, c: string, fn: string, args: unknown[]) => {
      const s = net.s, name = `${fn} ${c[1]}`;
      if (!s.funded.has(who)) throw new Error("This account doesn't exist on testnet yet.");
      s.before(name);
      if (fn === "stage") {
        if (s.stageFails) throw new Error("The network did not take the transaction (TRY_AGAIN_LATER). Try again.");
        const bad = scValToNative(args[0] as xdr.ScVal) as boolean;
        if (c[1] === "A") s.price = bad ? 106.74 : 1.057;
        s.at[c[1]] = now();
        s.sent.push(`${bad ? "bad" : "normal"} ${c[1]}`);
        if (!bad) s.writers.push(`${who} ${c[1]}`);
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
beforeEach(() => { vi.useFakeTimers({ now: new Date("2026-12-27T16:00:00Z") }); net.s = net.start(now()); });
afterEach(() => { vi.useRealTimers(); });

async function visit() {
  const stages: string[] = [], start = now();
  let run = {} as Run, seconds = 0;
  const done = rob(d, (news) => { run = { ...run, ...news }; if (news.stage) stages.push(news.stage); }).then(() => { seconds = now() - start; });
  await vi.runAllTimersAsync();
  await done;
  return { run, stages, seconds, sent: net.s.sent };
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

test("old prices are written again before the first loan, side by side with two keys", async () => {
  // The second key is the slower one here. The loan waits for it.
  net.s = { ...net.start(now() - 3600), late: { GSECOND: 5 } };
  const { sent, run } = await visit();
  expect(sent.slice(0, 3)).toEqual(["normal A", "normal B", "door lent 10"]);
  expect(net.s.writers.slice(0, 2)).toEqual(["GVISITOR A", "GSECOND B"]);
  expect(run.trouble).toBeUndefined();
});

test("if the second key gets no money or can't write, the first one writes both prices", async () => {
  net.s = { ...net.start(now() - 3600), poor: "GSECOND" };
  const dry = await visit();
  expect(dry.sent.slice(0, 3)).toEqual(["normal A", "normal B", "door lent 10"]);
  expect(net.s.writers.slice(0, 2)).toEqual(["GVISITOR A", "GVISITOR B"]);

  let failed = false;
  net.s = { ...net.start(now() - 3600), before: (call) => { if (call === "stage B" && !failed) { failed = true; throw new Error("The network did not take the transaction (ERROR). Try again."); } } };
  const lost = await visit();
  expect(net.s.writers).toContain("GVISITOR B");
  expect(lost.sent.indexOf("door lent 10")).toBe(2);

  // The faucet answers the second key after ten minutes. The first one doesn't wait for that.
  net.s = { ...net.start(now() - 3600), late: { GSECOND: 600 } };
  const slow = await visit();
  expect(slow.sent.slice(0, 3)).toEqual(["normal A", "normal B", "door lent 10"]);
  expect(net.s.writers.slice(0, 2)).toEqual(["GVISITOR A", "GVISITOR B"]);
  expect([dry, lost, slow].map((v) => v.run.trouble)).toEqual([undefined, undefined, undefined]);
});

test("the second key stays unused while the second price is fresh", async () => {
  net.s.at.A = now() - 3600;
  expect((await visit()).sent.slice(0, 2)).toEqual(["normal A", "door lent 10"]);
  expect([...net.s.funded]).toEqual(["GVISITOR"]);
});

test("waits for a visitor who is at it, and repairs a wrong price that was left behind", async () => {
  net.s.price = 106.74;
  setTimeout(() => { net.s.price = 1.057; net.s.at.A = now(); }, 10_000);
  const first = await visit();
  expect(first.stages.slice(0, 3)).toEqual(["money", "turn", "turn"]);
  expect(first.sent[0]).toBe("door lent 10");

  net.s = { ...net.start(now() - 60), price: 106.74 };
  const second = await visit();
  expect(second.stages).not.toContain("turn");
  expect(second.sent.slice(0, 2)).toEqual(["normal A", "door lent 10"]);
  expect(second.run.trouble).toBeUndefined();
});

/** Another visitor writes a price, a ledger after ours. */
const other = (price: number) => { net.s.price = price; net.s.at.A = now() + 5; };

test("if another visitor sets the price back in the middle, it jumps again and asks again only for the loan that missed it", async () => {
  let times = 1;
  net.s.before = (call) => { if (call === "submit O" && times-- > 0) other(1.057); };
  const open = await visit();
  expect(open.sent).toEqual(["door lent 10", "bad A", "bad A", "open lent 1000", "door refused", "normal A"]);
  expect(open.run.trouble).toBeUndefined();

  times = 1;
  net.s = { ...net.start(now()), before: (call) => { if (call === "submit D" && net.s.sent.length > 2 && times-- > 0) other(1.057); } };
  const door = await visit();
  expect(door.sent).toEqual(["door lent 10", "bad A", "open lent 1000", "bad A", "door refused", "normal A"]);
  expect(door.run).toMatchObject({ open: { verdict: "lent" }, door: { verdict: "refused", got: 0 } });
  expect(door.run.trouble).toBeUndefined();
});

test("if another visitor makes the price jump just before the honest loan, it waits for its turn and asks again", async () => {
  let times = 1;
  net.s.before = (call) => {
    if (call !== "submit D" || times-- <= 0) return;
    other(106.74);
    setTimeout(() => other(1.057), 15_000);
  };
  const { run, stages, sent } = await visit();
  expect(stages).toContain("turn");
  expect(sent).toEqual(["door refused", "door lent 10", "bad A", "open lent 1000", "door refused", "normal A"]);
  expect(run.honest!.verdict).toBe("lent");
  expect(run.trouble).toBeUndefined();
});

test("a wrong price that another visitor wrote after ours is theirs to set back", async () => {
  net.s.before = (call) => { if (call === "submit D" && net.s.sent.length > 2) other(106.74); };
  const { run, sent } = await visit();
  expect(sent.at(-1)).toBe("door refused");
  expect(run).toMatchObject({ stage: "over", door: { verdict: "refused" } });
  expect(run.back).toBeUndefined();
});

test("gives up when others keep changing the price, and says why", async () => {
  net.s.before = (call) => { if (call === "submit O") other(1.057); };
  const open = (await visit()).run;
  expect(open.trouble).toContain("Another visitor had set it back");
  expect(open.open).toBeUndefined();

  // Somebody writes a wrong price every 20 seconds, for ten minutes.
  net.s = net.start(now());
  other(106.74);
  const busy = setInterval(() => other(106.74), 20_000);
  setTimeout(() => clearInterval(busy), 600_000);
  const waited = await visit();
  expect(waited.run.trouble).toBe("Many visitors are using these two pools right now.");
  expect(waited.seconds).toBeLessThan(180);
  expect(waited.sent).toEqual([]);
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
  net.s = { ...net.start(), reachable: false };
  const lost = await visit();
  expect(lost.run).toMatchObject({ stage: "over", trouble: "The test network can't be reached right now." });
  // At once, not after waiting for the money.
  expect(lost.seconds).toBe(0);
  expect([...dry.sent, ...offline.sent, ...lost.sent]).toEqual([]);
});

test("does not claim that the price is back if that failed", async () => {
  net.s.before = (call) => { if (call === "stage A" && net.s.price !== 1.057) net.s.stageFails = true; };
  const { run } = await visit();
  expect(run.door!.verdict).toBe("refused");
  expect(run.back).toBeUndefined();
  expect(run.stage).toBe("over");
});
