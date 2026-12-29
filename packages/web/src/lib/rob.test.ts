import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { Pair } from "./door";
import { isOurs, type Lie, markOf, moneyEarly, rob, type Run } from "./rob";

// A small stand-in for the test network: two pools with their locks, and the two price sources that both read. Every call takes five seconds, like a ledger.
const net = vi.hoisted(() => {
  /** `empty`: pools that somebody took everything out of, `stuck`: and does it again at once. `always`: no true price is left behind the newest one. `at`: when each price was written. `poor`: keys the faucet turns away, by how their names begin, `hangs`: one it never answers, `mute`: one it pays without an answer. `over`: the ceiling is used up, `stranger`: but that error comes from this contract. `broken`: the new lock pays at a false price. `reachable`: false if the network was there when the page was loaded, but is gone now. `cash`: XLM that a key has left, `gift`: what the faucet gives it. `before` runs when a call lands. */
  const start = (at = 0) => ({
    bad: { A: false, B: false } as Record<string, boolean>,
    at: { A: at, B: at } as Record<string, number>,
    out: {} as Record<string, number>,
    holds: new Set<string>(),
    refills: 0,
    owes: new Set<string>(),
    funded: new Set<string>(),
    busy: new Set<string>(),
    sent: [] as string[],
    marks: [] as string[],
    faucet: [] as string[],
    cash: {} as Record<string, number>,
    gift: 10_000,
    poor: "",
    hangs: "",
    mute: "",
    over: false,
    stranger: "",
    broken: false,
    always: false,
    empty: "",
    stuck: false,
    online: true,
    reachable: true,
    before: (_: string): void | Promise<void> => {},
  });
  /** A thief's key without the number that a run with new keys gives it. */
  const name = (key: string) => key.replace(/^(G(?:visitor|second)) \d+$/, "$1");
  return { start, name, s: start() };
});
const id = (c: string) => ({ id: `C${c.repeat(55)}` });
const d: Pair = {
  contracts: {
    collateral: id("X"),
    token_xlm: id("U"),
    feed_a: id("A"),
    feed_b: id("B"),
    present_pool: id("O"),
    new_pool: id("N"),
    present_lock: id("P"),
    new_lock: id("Q"),
  },
  loans: [{ symbol: "XLM", amount: "6124927831", usd: 98.57 }],
  collateral: "15300324",
  small_loan: "50000000",
  asset: { code: "sUSTRY", issuer: "G" },
  prices: { normal: 1.057, bad: 106.74 },
};
const POOL: Record<string, string> = { P: "O", Q: "N", Z: "Z" };

vi.mock("./chain", async (actual) => {
  const { Refused } = await actual<typeof import("./chain")>(),
    now = () => Math.floor(Date.now() / 1000),
    sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** What a lock, or the pool without one, answers to a loan of `xlm` now. */
  const lock = (
    c: string,
    who: string,
    xlm: number,
  ): { ok: boolean; code: number | null; by?: string; value?: unknown } => {
    const s = net.s,
      bad = c === "Z" ? 2 * Number(s.bad.A) : Number(s.bad.A) + Number(s.bad.B);
    const pool = `C${POOL[c].repeat(55)}`,
      self = `C${c.repeat(55)}`;
    if (s.over) return { ok: false, code: 2, by: s.stranger || self };
    if (s.empty.includes(POOL[c]) && (bad === 2 || xlm < 100)) return { ok: false, code: 1207, by: pool };
    if (bad === 1) return { ok: true, code: null, value: ["Refused", "X", 2] };
    if (!bad && (xlm > 100 || (s.owes.has(who + c) && xlm > 1))) return { ok: false, code: 1205, by: pool };
    if (c === "Q" && xlm > 100 && !s.broken && !s.always) return { ok: false, code: 8, by: self };
    return { ok: true, code: null, value: ["Done"] };
  };
  return {
    Refused,
    addr: (x: string) => x,
    stellarAsset: (x: string) => x,
    blendRequests: (_: string, r: { amount: bigint }[]) => [0, 0, 0, r.at(-1)!.amount],
    movedTo: (who: string, token: string, events: [string, string, bigint][]) =>
      events.reduce((n, [to, of, a]) => (to === who && of === token ? n + a : n), 0n),
    buy: async (who: string, asset: { code: string }, amount: string, memo: string) => {
      expect([asset.code, amount]).toEqual(["sUSTRY", "20"]);
      net.s.marks.push(memo);
      await sleep(5000);
      net.s.holds.add(who);
    },
    throwawayKey: async (role: string) => {
      if (!net.s.online) throw new TypeError("Failed to fetch");
      return `G${role}`;
    },
    exists: async (who: string) => net.s.reachable && net.s.funded.has(who),
    fund: async (who: string, limit: number) => {
      net.s.faucet.push(who);
      const poor = !!net.s.poor && who.startsWith(net.s.poor);
      if (net.name(who) === net.s.mute) net.s.funded.add(who);
      if ([net.s.hangs, net.s.mute].includes(net.name(who))) await sleep(limit);
      if (poor || [net.s.hangs, net.s.mute].includes(net.name(who)))
        throw new Error(
          "Stellar's faucet, which gives out the test money, doesn't answer right now. That has nothing to do with our lock. Try again in a minute.",
        );
      await sleep(5000);
      net.s.funded.add(who);
      return "f";
    },
    ledgerTime: async () => now(),
    simulate: async (c: string, fn: string, args: string[]) => {
      if (!net.s.reachable) throw new TypeError("Failed to fetch");
      return {
        ledger: 1,
        value:
          fn === "balance"
            ? BigInt(
                Math.round(
                  (c[1] === "X" ? (net.s.holds.has(args[0]) ? 20 : 0) : 49_000 - (net.s.out[args[0][1]] ?? 0)) * 1e7,
                ),
              )
            : {
                price: BigInt(Math.round((net.s.bad[c[1]] ? 106.74 : 1.057) * 1e6)) * 10n ** 8n,
                timestamp: BigInt(net.s.at[c[1]]),
              },
      };
    },
    dryRunLike: async (who: string, c: string, _fn: string, args: bigint[], at: number, works: bigint) => {
      expect([at, args[at] > works]).toEqual([3, true]);
      const r = lock(c[1], who, Number(works) / 1e7);
      if (!r.ok) throw new Refused(r.code!, r.by!);
      return "like";
    },
    submit: async (who: string, c: string, fn: string, args: unknown[], _: unknown, sim?: string) => {
      const s = net.s,
        name = `${fn} ${c[1]}`;
      if (!s.funded.has(who)) throw new Error("This account doesn't exist on testnet yet.");
      if (!["Gvisitor", "Gsecond"].includes(net.name(who))) {
        const left = (s.cash[who] ?? s.gift) - Number(args[3]) / 1e7;
        if (left < 1) throw new Refused(10, `C${"U".repeat(55)}`);
        s.cash[who] = left;
        if (/filler/.test(who) && !s.stuck) s.empty = s.empty.replace(c[1], "");
        await sleep(5000);
        s.out[c[1]] = (s.out[c[1]] ?? 0) - Number(args[3]) / 1e7;
        s.refills++;
        return { hash: "r", ok: true, code: null, events: [], inner: [] };
      }
      if (!s.holds.has(who)) throw new Refused(13, `C${"X".repeat(55)}`);
      if (s.busy.has(who)) throw new Error(`${who} sent two at once`);
      const xlm = Number(args[3]) / 1e7;
      if (fn === "submit" && !sim) {
        const r = lock(c[1], who, xlm);
        if (!r.ok) throw new Refused(r.code!, r.by!);
      }
      s.busy.add(who);
      try {
        await sleep(5000);
        await s.before(name);
        if (fn === "stage") {
          s.bad[c[1]] = scValToNative(args[0] as xdr.ScVal) as boolean;
          s.at[c[1]] = now();
          s.sent.push(`${s.bad[c[1]] ? "false" : "normal"} ${c[1]}`);
          return { hash: `${s.sent.length}`, ok: true, code: null, events: [], inner: [] };
        }
        const r = lock(c[1], who, xlm),
          paid = r.ok && (r.value as string[])[0] === "Done",
          which = c[1] === "Z" ? "no lock" : `${c[1] === "Q" ? "new" : "old"} lock`;
        if (paid) {
          s.out[POOL[c[1]]] = (s.out[POOL[c[1]]] ?? 0) + xlm;
          if (xlm > 100) s.owes.add(who + c[1]);
        }
        s.sent.push(`${which} ${paid ? `lent ${Math.round(xlm)}` : r.ok ? "refused" : `failed ${r.code}`}`);
        return {
          hash: `${s.sent.length}`,
          ...r,
          inner: [],
          events: paid ? [[who, `C${"U".repeat(55)}`, args[3]]] : [],
        };
      } finally {
        s.busy.delete(who);
      }
    },
  };
});

const now = () => Math.floor(Date.now() / 1000);
beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-28T16:00:00Z") });
  net.s = net.start(now());
});
afterEach(() => {
  vi.useRealTimers();
});

async function visit(lie: Lie = "all", pair = d, limit?: number) {
  const stages: string[] = [],
    slow: number[] = [],
    start = now();
  let run = {} as Run,
    seconds = 0;
  const done = rob(
    pair,
    lie,
    (news) => {
      run = { ...run, ...news };
      if (news.stage) stages.push(news.stage);
      if (news.slow) slow.push(now() - start);
    },
    limit,
  ).then(() => {
    seconds = now() - start;
  });
  await vi.runAllTimersAsync();
  await done;
  return { run, stages, slow, seconds, sent: net.s.sent };
}
/** Another visitor writes both prices, a ledger after ours. */
const other = (bad: boolean) => {
  for (const f of ["A", "B"]) {
    net.s.bad[f] = bad;
    net.s.at[f] = now() + 5;
  }
};
const FALSE = ["false A", "false B"],
  NORMAL = ["normal A", "normal B"],
  LOANS = ["old lock lent 612", "new lock failed 8"],
  HONEST = ["old lock lent 5", "new lock lent 5"];

test("both sources lie: the old lock pays, the new one fails on the ledger, and an honest loan works at both", async () => {
  const { run, stages, sent, seconds } = await visit();
  expect(stages).toEqual(["money", "jump", "loans", "back", "honest", "over"]);
  expect(sent).toEqual([...FALSE, ...LOANS, ...NORMAL, ...HONEST]);
  expect(run).toMatchObject({
    jump: ["1", "2"],
    loans: { present: { hash: "3", verdict: "lent" }, new: { hash: "4", verdict: "refused", got: 0 } },
    back: ["5", "6"],
    honest: { present: { hash: "7", verdict: "lent" }, new: { hash: "8", verdict: "lent" } },
  });
  expect([run.before, run.after].map((x) => [x!.present!, x!.new!].map(Math.round))).toEqual([
    [49_000, 49_000],
    [49_000 - 612, 49_000],
  ]);
  expect(run.trouble).toBeUndefined();
  // Money for the keys, the security, and four ledgers.
  expect(seconds).toBeLessThan(45);
  // A third key puts something back into the pool that paid. Neither attacker does, so the ledger shows what they got.
  expect([net.s.refills, [...net.s.funded].map(net.name)]).toEqual([
    1,
    ["Gvisitor", "Gsecond", expect.stringMatching(/^Glender/)],
  ]);
  // The same visitor again, with the same two keys.
  expect((await visit()).run.trouble).toBeUndefined();
});

test("old prices don't matter: the lie writes the whole history anew", async () => {
  net.s = net.start(now() - 86_400);
  expect((await visit()).sent[0]).toBe("false A");
});

test("waits for a visitor who is at it, and repairs a false price that was left behind, also in one source only", async () => {
  other(true);
  setTimeout(() => other(false), 16_000);
  const first = await visit();
  expect(first.stages.slice(0, 3)).toEqual(["money", "turn", "turn"]);
  expect([first.sent[0], first.run.trouble]).toEqual(["false A", undefined]);

  net.s = net.start(now() - 60);
  net.s.bad.B = true;
  const second = await visit();
  expect(second.stages).not.toContain("turn");
  expect(second.sent.slice(0, 4)).toEqual([...NORMAL, ...FALSE]);
  expect(second.run.trouble).toBeUndefined();
});

test("if another visitor sets the prices back in the middle, it lies again and asks again only for the loan that missed it", async () => {
  let times = 1;
  net.s.before = (call) => {
    if (call === "submit Q" && times-- > 0) other(false);
  };
  const { run, sent } = await visit();
  expect(sent).toEqual([
    ...FALSE,
    "old lock lent 612",
    "new lock failed 1205",
    ...FALSE,
    "new lock failed 8",
    ...NORMAL,
    ...HONEST,
  ]);
  expect(run).toMatchObject({ loans: { present: { verdict: "lent" }, new: { verdict: "refused", got: 0 } } });
  expect(run.trouble).toBeUndefined();
});

test("an honest loan that meets another visitor's false price is asked for again after their turn", async () => {
  let honest = false,
    times = 1;
  net.s.before = (call) => {
    if (call === "stage B" && net.s.bad.B) honest = true;
    if (!honest || call !== "submit P" || net.s.bad.A || times-- <= 0) return;
    net.s.bad.A = true;
    net.s.at.A = now();
    setTimeout(() => other(false), 12_000);
  };
  const { run, stages, sent } = await visit();
  expect(stages).toContain("turn");
  expect(sent.slice(-4)).toEqual(["old lock refused", "new lock refused", ...HONEST]);
  expect(run.trouble).toBeUndefined();
});

test("an honest loan waits 20 seconds for other visitors, not longer, and the theft stands without it", async () => {
  const lie = () => {
      if (net.s.sent.length > 5) {
        net.s.bad.A = true;
        net.s.at.A = now();
      }
    },
    busy = setInterval(lie, 10_000);
  net.s.before = lie;
  setTimeout(() => clearInterval(busy), 600_000);
  const { run, seconds } = await visit();
  expect(run).toMatchObject({
    stage: "over",
    skipped: true,
    loans: { present: { verdict: "lent" }, new: { verdict: "refused" } },
  });
  expect([run.trouble, run.honest]).toEqual([undefined, undefined]);
  expect(seconds).toBeLessThan(70);
});

test("a false price that another visitor wrote after ours is theirs to set back", async () => {
  net.s.before = (call) => {
    if (call === "submit Q" && net.s.sent.length < 5) {
      other(true);
      setTimeout(() => other(false), 15_000);
    }
  };
  const { run, sent } = await visit();
  expect(sent).toEqual([...FALSE, ...LOANS, ...HONEST]);
  expect(run).toMatchObject({ stage: "over", loans: { new: { verdict: "refused" } } });
  expect(run.back).toBeUndefined();
});

test("gives up when others keep changing the prices, and says why", async () => {
  net.s.before = (call) => {
    if (call === "submit P") other(false);
  };
  const open = await visit();
  expect(open.run.trouble).toContain("Another visitor had set it back");
  expect(open.run.loans?.present).toBeUndefined();
  expect(open.run.honest).toBeUndefined();
  expect(net.s.bad).toEqual({ A: false, B: false });

  net.s = net.start(now());
  other(true);
  const busy = setInterval(() => other(true), 20_000);
  setTimeout(() => clearInterval(busy), 600_000);
  const waited = await visit();
  expect(waited.run.trouble).toBe("Many visitors are using these two pools right now.");
  expect(waited.seconds).toBeLessThan(180);
  expect(waited.sent).toEqual([]);
});

test("a used-up ceiling is trouble, never a refusal by the new rule", async () => {
  net.s.over = true;
  const { run, sent } = await visit();
  expect(run.trouble).toMatch(
    /^The pool with (our earlier|the current) lock did not lend, but not because of the false price: only so much may leave this pool in an hour/,
  );
  expect(run.loans!.new!.verdict).toBe("unclear");
  expect(sent).toEqual([...FALSE, ...NORMAL]);
});

test("an error that another contract reports with the ceiling's number is not told as the ceiling", async () => {
  Object.assign(net.s, { over: true, stranger: `C${"E".repeat(55)}` });
  const { run } = await visit();
  expect(run.trouble).toContain("Unknown reason: error 2 from the contract CEEE…EEEE.");
  expect(run.trouble).not.toContain("only so much");
});

test("a new lock that pays at the false price is shown as a loan, not as trouble", async () => {
  net.s.broken = true;
  const { run } = await visit();
  expect(run.loans!.new!.verdict).toBe("lent");
  expect(Math.round(run.loans!.new!.got)).toBe(612);
});

test("without a faucet or a network nothing is sent, and the reason is there", async () => {
  net.s.poor = "Gsecond";
  const dry = await visit();
  expect(dry.run).toMatchObject({ stage: "over", trouble: expect.stringContaining("faucet") });
  net.s = { ...net.start(), online: false };
  const offline = await visit();
  net.s = { ...net.start(), reachable: false };
  const lost = await visit();
  for (const x of [offline, lost])
    expect(x.run).toMatchObject({
      stage: "over",
      trouble: "Stellar's test network doesn't answer right now. That has nothing to do with our lock.",
    });
  expect([...dry.sent, ...offline.sent, ...lost.sent]).toEqual([]);
});

test("a faucet that never answers is asked twice and given up after 20 seconds, and the visitor hears before that it is slow", async () => {
  net.s.hangs = "Gsecond";
  const { run, sent, slow, seconds } = await visit();
  expect(run).toMatchObject({ stage: "over", slow: false, trouble: expect.stringContaining("faucet") });
  expect([net.s.faucet.map(net.name), sent, slow]).toEqual([["Gvisitor", "Gsecond", "Gsecond"], [], [8]]);
  expect(seconds).toBeLessThan(23);
  // It paid, and only the answer got lost.
  net.s = { ...net.start(), mute: "Gsecond" };
  expect((await visit()).run.trouble).toBeUndefined();
  expect(net.s.faucet.map(net.name)).toEqual(["Gvisitor", "Gsecond", expect.stringMatching(/^Glender/)]);
});

test("a network that dies in the middle of the attack: what was sent may still count, and nothing more is tried", async () => {
  net.s.before = (call) => {
    if (call.startsWith("submit")) {
      net.s.reachable = false;
      throw new TypeError("Load failed");
    }
  }; // Safari's words
  const { run, sent } = await visit();
  expect(run).toMatchObject({
    stage: "over",
    trouble: expect.stringMatching(/in the middle of your attack\. What you had already sent may still go through/),
  });
  expect([run.loans, run.back, sent]).toEqual([undefined, undefined, FALSE]);
});

/** An answer that never comes. */
const never = () => new Promise<void>(() => {});
test("a loan whose answer never comes: the run ends in time, says so, and counts it neither as refused nor as paid", async () => {
  net.s.before = (call) => {
    if (call === "submit Q" && net.s.sent.length < 5) return never();
  };
  const { run, seconds, sent } = await visit("all", d, 90_000);
  expect(seconds).toBeLessThanOrEqual(90);
  expect(run).toMatchObject({
    stage: "over",
    loans: { present: { verdict: "lent" } },
    trouble: expect.stringContaining("stays unclear"),
  });
  expect([run.loans!.new, run.honest]).toEqual([undefined, undefined]);
  // Nothing more is asked with keys that may still have a request on its way. The next run takes new ones.
  net.s.before = () => {};
  const next = await visit("all", d, 90_000);
  expect(next.run.trouble).toBeUndefined();
  expect(next.run.loans!.new!.verdict).toBe("refused");
  expect(new Set(net.s.faucet.filter((k) => net.name(k) !== k || /^G(visitor|second)$/.test(k))).size).toBe(4);
  expect(sent.slice(0, 3)).toEqual([...FALSE, "old lock lent 612"]);
});

test("whatever stops answering, and however busy it is, a run ends in time, and what comes later is not shown any more", async () => {
  for (const what of ["stage A", "submit P", "submit Q"])
    for (const from of [0, 4, 6]) {
      net.s = net.start(now());
      net.s.before = (call) => {
        if (call === what && net.s.sent.length >= from) return never();
      };
      const { run, seconds, stages } = await visit("all", d, 90_000);
      expect([what, from, run.stage, seconds <= 90, stages.at(-1), stages.filter((s) => s === "over").length]).toEqual([
        what,
        from,
        "over",
        true,
        "over",
        1,
      ]);
    }
  // Others change the prices all the time, for ten minutes.
  net.s = net.start(now());
  const busy = setInterval(() => other(true), 20_000);
  setTimeout(() => clearInterval(busy), 600_000);
  other(true);
  const { run, seconds } = await visit("all", d, 90_000);
  expect([run.trouble, seconds <= 90]).toEqual(["Many visitors are using these two pools right now.", true]);
});

test("an answer that comes after the end changes nothing", async () => {
  net.s.before = (call) => {
    if (call === "submit Q" && net.s.sent.length < 5) return new Promise((r) => setTimeout(r, 200_000));
  };
  const { run, stages } = await visit("all", d, 90_000);
  expect([run.loans!.new, stages.at(-1)]).toEqual([undefined, "over"]);
  // The false prices were ours, so they are set back all the same.
  expect(net.s.bad).toEqual({ A: false, B: false });
});

test("does not claim that the prices are back if that failed", async () => {
  net.s.before = (call) => {
    if (call.startsWith("stage") && net.s.sent.length >= 4)
      throw new Error("The network did not take the transaction (TRY_AGAIN_LATER). Try again.");
  };
  const { run } = await visit();
  expect(run.loans!.new!.verdict).toBe("refused");
  expect(run.back).toBeUndefined();
  expect(run.stage).toBe("over");
});

test("one source lies: both locks refuse on the ledger, nothing leaves, nothing is put back into a pool, and honest loans work", async () => {
  const { run, stages, sent } = await visit("one");
  expect(stages).toEqual(["money", "jump", "loans", "back", "honest", "over"]);
  expect(sent).toEqual(["false A", "normal B", "old lock refused", "new lock refused", ...NORMAL, ...HONEST]);
  expect(run).toMatchObject({
    loans: { present: { hash: "3", verdict: "refused", got: 0 }, new: { hash: "4", verdict: "refused", got: 0 } },
  });
  expect([run.trouble, net.s.refills]).toEqual([undefined, 0]);
});

test("one source lies, and another visitor sets it back first: asks again", async () => {
  let times = 1;
  net.s.before = (call) => {
    if (call === "submit Q" && times-- > 0) other(false);
  };
  const { run, sent } = await visit("one");
  expect(sent).toEqual([
    "false A",
    "normal B",
    "old lock refused",
    "new lock failed 1205",
    "false A",
    "normal B",
    "new lock refused",
    ...NORMAL,
    ...HONEST,
  ]);
  expect(run.trouble).toBeUndefined();
});

test("one source lies, and another visitor makes the second one lie too: those answers are not ours, so it asks both again", async () => {
  let times = 2;
  net.s.before = (call) => {
    if (/submit [PQ]/.test(call) && times-- > 0) net.s.bad.B = true;
  };
  const { run, sent } = await visit("one");
  expect(sent.slice(2, 8)).toEqual([
    "old lock lent 612",
    "new lock failed 8",
    "false A",
    "normal B",
    "old lock refused",
    "new lock refused",
  ]);
  expect(run).toMatchObject({ loans: { present: { verdict: "refused" }, new: { verdict: "refused" } } });
  expect(run.trouble).toBeUndefined();
});

test("a lock that pays at one lying source every time is shown as paying", async () => {
  net.s.before = (call) => {
    if (call === "submit P" && net.s.bad.A) net.s.bad.B = true;
  };
  expect((await visit("one")).run.loans!.present!.verdict).toBe("lent");
});

test("sources that have lied all along: both locks pay, nobody waits, nothing is set back, and both pools get something back", async () => {
  net.s.always = true;
  other(true);
  const { run, stages, sent } = await visit("always");
  expect(stages).toEqual(["money", "jump", "loans", "honest", "over"]);
  expect(sent).toEqual([...FALSE, "old lock lent 612", "new lock lent 612", ...HONEST]);
  expect(run).toMatchObject({ loans: { present: { verdict: "lent" }, new: { verdict: "lent" } } });
  expect([run.trouble, run.back, net.s.refills]).toEqual([undefined, undefined, 2]);
});

test("a pool without a lock on the left: it pays at every lie, also at one lying source, and gets something back", async () => {
  const open = { ...d, contracts: { ...d.contracts, open_pool: id("Z") } };
  const one = await visit("one", open);
  expect(one.sent).toEqual([
    "false A",
    "normal B",
    "no lock lent 612",
    "new lock refused",
    ...NORMAL,
    "no lock lent 5",
    "new lock lent 5",
  ]);
  expect([one.run.trouble, net.s.refills, Math.round(one.run.after!.present!)]).toEqual([undefined, 1, 49_000 - 612]);
  net.s = net.start(now());
  expect((await visit("all", open)).sent).toEqual([
    ...FALSE,
    "no lock lent 612",
    "new lock failed 8",
    ...NORMAL,
    "no lock lent 5",
    "new lock lent 5",
  ]);
});

test("a pool that somebody has emptied is filled by a new key, and the loan asked for again", async () => {
  const open = { ...d, contracts: { ...d.contracts, open_pool: id("Z") } };
  net.s.empty = "Z";
  const { run, stages, sent } = await visit("one", open);
  expect(stages).toEqual(["money", "jump", "loans", "fill", "jump", "loans", "back", "honest", "over"]);
  expect(sent).toEqual([
    "false A",
    "normal B",
    "new lock refused",
    "false A",
    "normal B",
    "no lock lent 612",
    ...NORMAL,
    "no lock lent 5",
    "new lock lent 5",
  ]);
  expect(run.trouble).toBeUndefined();
  expect([...net.s.funded].filter((k) => k.startsWith("Gfiller"))).toHaveLength(1);

  net.s = { ...net.start(now()), empty: "Z", stuck: true };
  const again = await visit("one", open);
  expect(again.run.trouble).toContain("somebody has emptied this pool, and filling it again was not enough");
  expect(again.run.loans?.present).toBeUndefined();
  expect(net.s.bad).toEqual({ A: false, B: false });
});

test("the pools are refilled after every theft, also after more thefts than one key has money for", async () => {
  for (let i = 0; i < 25; i++)
    expect((await visit()).run).toMatchObject({ stage: "over", loans: { present: { verdict: "lent" } } });
  expect(net.s.refills).toBe(25);
  expect(net.s.faucet.filter((k) => k.startsWith("Glender")).length).toBeLessThan(5);
});

test("a refill that fails is said, and the visitor's run goes on and counts", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  net.s.poor = "Glender";
  const { run, stages, sent } = await visit();
  expect(stages).toEqual(["money", "jump", "loans", "back", "honest", "over"]);
  expect(sent).toEqual([...FALSE, ...LOANS, ...NORMAL, ...HONEST]);
  expect([run.trouble, run.unfilled, net.s.refills]).toEqual([undefined, expect.stringContaining("faucet"), 0]);
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
});

test("a key without enough money to fill a pool is told so in the token's words, not in the policy engine's", async () => {
  Object.assign(net.s, { empty: "O", gift: 500 });
  const { run } = await visit();
  expect(run.trouble).toMatch(/balance/i);
  expect(run.trouble).not.toContain("policies");
});

test("both purchases of a visit carry the same mark", async () => {
  await visit();
  expect(net.s.marks).toHaveLength(2);
  expect(new Set(net.s.marks).size).toBe(1);
  expect(net.s.marks[0]).toMatch(/^rob [0-9a-f]{10}$/);
  // A memo holds 28 bytes at most.
  const bytes = new Uint8Array([0, 10, 255, 1, 2]);
  expect([markOf(false, bytes), markOf(true, bytes)]).toEqual(["rob 000aff0102", "rob us 000aff0102"]);
});

test("an automated browser is ours, and so is one that once opened the site with ?us", () => {
  const kept = new Map<string, string>(),
    store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  expect([
    isOurs(false, "", store),
    isOurs(false, "?utm=us", store),
    isOurs(true, "", store),
    isOurs(false, "", undefined),
  ]).toEqual([false, false, true, false]);
  expect([isOurs(false, "?us", store), isOurs(false, "", store)]).toEqual([true, true]);
  const shut = {
    getItem: () => {
      throw new Error("off");
    },
    setItem: () => {
      throw new Error("off");
    },
  };
  expect([isOurs(false, "", shut), isOurs(false, "?us", shut)]).toEqual([false, true]);
});

test("the faucet is asked while the visitor chooses, once for each key, also if they press at once, and nothing is bought", async () => {
  moneyEarly();
  moneyEarly();
  await vi.advanceTimersByTimeAsync(1000);
  expect([net.s.faucet.map(net.name), net.s.marks]).toEqual([["Gvisitor", "Gsecond"], []]);
  const { run, seconds } = await visit();
  expect(run.trouble).toBeUndefined();
  expect(net.s.faucet.map(net.name)).toEqual(["Gvisitor", "Gsecond", expect.stringMatching(/^Glender/)]);
  expect(net.s.marks).toHaveLength(2);
  expect(seconds).toBeLessThan(45);
  // The server gave no steps, so none are told. The other pool has no lock of ours, so nothing is said about it.
  expect([run.loans!.new!.inside, run.loans!.present!.inside]).toEqual([null, undefined]);
});
