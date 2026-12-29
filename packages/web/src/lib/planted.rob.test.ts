// What a visitor is told when their attack proves nothing, and the edges of waiting and refilling.
// Tests for the mistakes that Stryker planted and that no other test noticed: eval/planted-bugs/README.md
import { Networks, Operation, rpc, Account, Asset, StrKey, type Transaction } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import doorJson from "../generated/door.json";
import { asPair, openPool, type Pair, sides, worstStory } from "./door";
import type { Run } from "./rob";

/** Loaded again for each test: after a run that hit its time limit, rob.ts takes new keys for the rest of the page's life. */
let rob: typeof import("./rob").rob;

const net = vi.hoisted(() => {
  class Refused extends Error {
    constructor(readonly code: number) {
      super(`words for ${code}`);
    }
  }
  type Answer = { ok: boolean; code: number | null; by?: string | null; value?: unknown };
  /** `loan` is what a pool answers, `bad` what the feeds say, `calls` everything that was sent or asked. */
  const start = () => ({
    loan: (_c: string, _big: boolean): Answer => ({ ok: false, code: null }),
    bad: { A: false, B: false } as Record<string, boolean>,
    at: 0,
    stage: true,
    has: 20,
    ledgersBehind: 0,
    asked: 0,
    calls: [] as unknown[][],
    memos: new Set<unknown>(),
    throws: null as { e: unknown } | null,
  });
  return { Refused, s: start(), start };
});
vi.mock("./chain", () => {
  const now = () => Math.floor(Date.now() / 1000);
  return {
    Refused: net.Refused,
    addr: (x: string) => `addr ${x}`,
    stellarAsset: (x: string) => `asset ${x}`,
    blendRequests: (who: string, r: { address: string; amount: bigint; request_type: number }[]) => [who, who, who, r],
    movedTo: () => 0n,
    throwawayKey: async (role: string) => `G${role}`,
    ledgerTime: async () => now(),
    exists: async (who: string) => {
      net.s.calls.push(["exists", who]);
      return ++net.s.asked > net.s.ledgersBehind;
    },
    fund: async (who: string) => {
      net.s.calls.push(["fund", who]);
    },
    buy: async (...a: unknown[]) => {
      net.s.calls.push(["buy", ...a.slice(0, 3)]);
      net.s.memos.add(a[3]);
    },
    dryRunLike: async (...a: unknown[]) => {
      net.s.calls.push(["like", ...a]);
    },
    simulate: async (c: string, fn: string, args: string[]) => {
      if (net.s.throws) throw net.s.throws.e;
      net.s.calls.push([fn, c, ...args]);
      return {
        value:
          fn === "balance"
            ? BigInt(net.s.has) * 10_000_000n
            : { price: net.s.bad[c] ? 1n : 100_000_000_000_000n, timestamp: BigInt(net.s.at) },
      };
    },
    submit: async (who: string, c: string, fn: string, args: any[]) => {
      net.s.calls.push([fn, who, c, ...args]);
      await new Promise((r) => setTimeout(r, 5000));
      if (fn === "stage") return { hash: "h", ok: net.s.stage, code: null, events: [] };
      return { hash: "h", events: [], ...net.s.loan(c, args[3][1].amount === 600n) };
    },
  };
});
const id = (x: string) => ({ id: x });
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
  loans: [{ symbol: "XLM", amount: "600", usd: 1 }],
  collateral: "15",
  small_loan: "50",
  asset: { code: "T", issuer: "G" },
  prices: { normal: 1, bad: 100 },
};
beforeEach(async () => {
  vi.useFakeTimers({ now: 1_798_000_000_000 });
  net.s = net.start();
  vi.resetModules();
  ({ rob } = await import("./rob"));
});
afterEach(() => {
  vi.useRealTimers();
});
async function visit(lie: "one" | "all" | "always" = "one") {
  let run = {} as Run;
  const start = Date.now(),
    done = rob(d, lie, (news) => {
      run = { ...run, ...news };
    });
  await vi.runAllTimersAsync();
  await done;
  return { run, seconds: (Date.now() - start) / 1000 };
}
const refused = (why: number) => ({ ok: true, code: null, by: null, value: ["Refused", "X", why] });
/** `by` is the contract that reported the error: a pool, a lock or a token. */
const failed = (code: number | null, by: string | null = null) => ({ ok: false, code, by });

test("each answer that is no proof has its own words", async () => {
  const said = async (answer: ReturnType<typeof net.start>["loan"]) => {
    net.s = net.start();
    net.s.loan = answer;
    return (await visit()).run.trouble;
  };
  const both = (a: ReturnType<typeof failed>) => said(() => a);
  const no = "The pool with our earlier lock did not lend, but not because of the false price: ";
  expect(await both(failed(null))).toBe(
    `${no}the request failed on its way, probably because another visitor had changed the price.`,
  );
  expect(await both(failed(1205, "O"))).toBe(
    `${no}the price was normal again by then, so the security was worth too little. Another visitor had set it back.`,
  );
  expect(await both(failed(2, "P"))).toBe(
    `${no}only so much may leave this pool in an hour, and other visitors have used that up. It can take up to two hours until it lends again.`,
  );
  expect(await both(failed(10, "U"))).toBe(
    `${no}your key has no fake money left. Load this page again to get a new one.`,
  );
  expect(await both(failed(13, "X"))).toBe(`${no}the token that is left as security could not be bought.`);
  expect(await both(failed(8, "P"))).toBe(`${no}another visitor had made the second source lie too.`);
  expect(await both(failed(77, "O"))).toBe(`${no}Unknown reason: error 77 from the pool.`);
  expect(await both(refused(1))).toBe(`${no}the pool's owners have set no rule for this token.`);
  expect(await both(refused(3))).toBe(`${no}the price was missing or too old.`);
  expect(await both(refused(4))).toBe(`${no}the second price source had no fresh price.`);
  expect(await both(refused(5))).toBe(`${no}the pool read another price than the one that was checked.`);
  expect(await both(refused(6))).toBe(`${no}the part that judges prices didn't answer.`);
  // Only the current lock's answer is no proof.
  expect(await said((c) => (c === "Q" ? failed(2, "Q") : refused(2)))).toMatch(
    /^The pool with the 28 December lock did not lend, but/,
  );
  // The big loans were refused as they should be, and the honest ones as well.
  expect(await said(() => refused(2))).toBe(
    "Your honest loan was not paid: another visitor had just changed one of the two prices.",
  );
});

test("an error that is no error object is told too, and a lost network is called that", async () => {
  for (const [thrown, told] of [
    ["plain words", "plain words"],
    [null, "null"],
    [
      new Error("x timeout y"),
      "Stellar's test network doesn't answer right now. That has nothing to do with our lock.",
    ],
    [
      new Error("status code 503"),
      "Stellar's test network doesn't answer right now. That has nothing to do with our lock.",
    ],
    [
      new Error("Network Error"),
      "Stellar's test network doesn't answer right now. That has nothing to do with our lock.",
    ],
  ] as const) {
    net.s = net.start();
    net.s.throws = { e: thrown };
    expect((await visit()).run.trouble).toBe(told);
  }
});

test("a price that could not be written ends the run", async () => {
  net.s.stage = false;
  const { run } = await visit();
  expect([run.trouble, run.loans, run.jump]).toEqual(["The test price could not be written.", undefined, undefined]);
});

test("it asks the feeds and the token for the right things, and each key lends for itself", async () => {
  net.s.loan = () => refused(2);
  net.s.has = 0;
  await visit();
  const of = (fn: string) =>
    [
      ...new Set(
        net.s.calls
          .filter((c) => c[0] === fn)
          .map((c) => JSON.stringify(c.slice(1), (_, v) => (typeof v === "bigint" ? `${v}n` : v))),
      ),
    ].sort();
  expect(of("lastprice")).toEqual(['["A","asset X"]', '["B","asset X"]']);
  expect(of("balance")).toEqual(['["U","addr N"]', '["U","addr O"]', '["X","addr Gsecond"]', '["X","addr Gvisitor"]']);
  expect(of("buy")).toEqual([
    '["Gsecond",{"code":"T","issuer":"G"},"20"]',
    '["Gvisitor",{"code":"T","issuer":"G"},"20"]',
  ]);
  // Both keys of a visit carry the same random mark.
  expect([...net.s.memos]).toEqual([expect.stringMatching(/^rob [0-9a-f]{10}$/)]);
  const list = (n: number) =>
    `[{"address":"X","amount":"15n","request_type":2},{"address":"U","amount":"${n}n","request_type":4}]`;
  const ask = (who: string, lock: string, n: number) => `["${who}","${lock}","${who}","${who}","${who}",${list(n)}]`;
  // The honest loans go the other way round.
  expect(of("submit")).toEqual(
    [ask("Gsecond", "P", 50), ask("Gsecond", "Q", 600), ask("Gvisitor", "P", 600), ask("Gvisitor", "Q", 50)].sort(),
  );
  expect(of("like")).toEqual([]);
});

test("a key with enough of the token buys no more, and a funded one asks for no money", async () => {
  net.s.loan = () => refused(2);
  await visit();
  expect(net.s.calls.filter((c) => c[0] === "buy" || c[0] === "fund")).toEqual([]);
});

test("a node that never sees the new account is asked ten times, a second apart", async () => {
  net.s.ledgersBehind = 1e9;
  net.s.loan = () => refused(2);
  await visit();
  for (const who of ["Gvisitor", "Gsecond"])
    expect(net.s.calls.filter((c) => c[0] === "exists" && c[1] === who)).toHaveLength(11);
});

test("a false price of 39 seconds is somebody's turn, one of 40 was left behind", async () => {
  const waits = async (age: number) => {
    net.s = net.start();
    net.s.bad.A = true;
    net.s.at = Date.now() / 1000 - age;
    const stages: string[] = [];
    const done = rob(d, "one", ({ stage }) => {
      if (stage) stages.push(stage);
    });
    await vi.advanceTimersByTimeAsync(100);
    net.s.bad.A = false;
    await vi.runAllTimersAsync();
    await done;
    return stages.includes("turn");
  };
  expect([await waits(39), await waits(40)]).toEqual([true, false]);
});

// ---- the records of the two pools

const C = (n: number) => StrKey.encodeContract(new Uint8Array(32).fill(n)),
  G = `G${"A".repeat(55)}`;
const names = ["collateral", "token_xlm", "feed_a", "feed_b", "present_pool", "present_lock", "new_pool", "new_lock"];
const record = () => ({
  contracts: Object.fromEntries(names.map((n, i) => [n, { id: C(i + 1) }])) as any,
  loans: [{ symbol: "XLM", amount: "6", usd: 1 }] as any[],
  collateral: "15",
  small_loan: "5",
  asset: { code: "ABCDEFGHIJKL", issuer: G } as any,
  prices: { normal: 1, bad: 2 },
});

test("a record of two pools has every contract, a loan and an asset that exists", () => {
  expect(asPair(record())).toEqual(record());
  const wrong = [
    ...names.map((n) => (r: any) => {
      delete r.contracts[n];
    }),
    ...["", "ABCDEFGHIJKLM", "A B", undefined].map((c) => (r: any) => {
      r.asset.code = c;
    }),
    ...[`x${G}`, `${G}A`, `C${G.slice(1)}`, `G${"1".repeat(55)}`].map((i) => (r: any) => {
      r.asset.issuer = i;
    }),
    (r: any) => {
      r.asset = null;
    },
    (r: any) => {
      r.loans = [];
    },
    (r: any) => {
      r.loans = null;
    },
    (r: any) => {
      r.contracts.open_pool = { id: "x" };
    },
    (r: any) => {
      r.contracts = null;
    },
  ];
  for (const change of wrong) {
    const r = record();
    change(r);
    expect([String(change), asPair(r)]).toEqual([String(change), null]);
  }
  for (const x of [null, undefined]) expect(asPair(x)).toBeNull();
});

test("the left pool is the open one if there is one, and else the one with the earlier lock", () => {
  const pair = record() as Pair,
    c = pair.contracts;
  expect(sides(pair)).toEqual({
    present: { name: "Pool with our earlier lock", pool: c.present_pool.id, ask: c.present_lock.id },
    new: { name: "Pool with the 28 December lock", pool: c.new_pool.id, ask: c.new_lock.id },
  });
  const open = { ...pair, contracts: { ...c, open_pool: { id: C(9) } } };
  expect(sides(open)).toEqual({
    present: { name: "Pool without a lock", pool: C(9), ask: C(9) },
    new: { name: "Pool with our lock", pool: c.new_pool.id, ask: c.new_lock.id },
  });
});

test("the story of the sudden lie is shown only if it went as we say", () => {
  const tx = doorJson.story.steps[0].tx,
    at = "2026-12-28";
  const step = (pool: string, answer: string, more = {}) => ({ pool, answer, usd: 1, tx, step: "x", ...more });
  const steps = () =>
    [
      step("both", "Done"),
      step("present", "Refused: X"),
      step("present", "Done", { attack: true }),
      step("new", "contract #8", { attack: true }),
      step("new", "Done", { step: "A LOSS: after 95 minutes" }),
    ] as any[];
  const make = (s: unknown, more: any = {}) => ({
    contracts: { present_lock: { wasm_sha256: "a" }, new_lock: { wasm_sha256: "b" } },
    story: { finished_at: at, steps: s },
    ...more,
  });
  expect(worstStory(make(steps()))).toEqual({ sudden: { present: steps()[2], new: steps()[3] }, held: steps()[4] });
  const wrong: ((s: any[]) => void)[] = [
    (s) => {
      s[2].answer = "contract #8";
    },
    (s) => {
      s[3].answer = "Done";
    },
    (s) => {
      s[4].answer = "contract #8";
    },
    (s) => {
      s[4].step = "no A LOSS";
    },
    (s) => {
      s[2].tx = null;
    },
    (s) => {
      s[2].attack = false;
    },
    (s) => {
      s[3].attack = false;
    },
    (s) => {
      s.pop();
    },
  ];
  for (const change of wrong) {
    const s = steps();
    change(s);
    expect([String(change), worstStory(make(s))]).toEqual([String(change), null]);
  }
  const same = { present_lock: { wasm_sha256: "a" }, new_lock: { wasm_sha256: "a" } };
  for (const x of [
    null,
    {},
    make(null),
    make(steps(), { story: { steps: steps() } }),
    make(steps(), { contracts: same }),
    make(steps(), { contracts: undefined }),
  ])
    expect(worstStory(x)).toBeNull();
  expect([openPool(null), openPool(undefined)]).toEqual([null, null]);
});

// ---- buying the token that is left as security

test("buys exactly the asked token with test XLM, at one for one, on testnet", async () => {
  vi.useRealTimers();
  const real = await vi.importActual<typeof import("./chain")>("./chain"),
    server = rpc.Server.prototype;
  const spy = <T>(name: string, answer: T) => vi.spyOn(server, name as "getAccount").mockResolvedValue(answer as never);
  spy("getNetwork", { passphrase: Networks.TESTNET });
  vi.spyOn(server, "getAccount").mockImplementation(async (a: string) => new Account(a, "7") as never);
  const send = spy("sendTransaction", { status: "PENDING", hash: "h" });
  const poll = spy("pollTransaction", { status: "SUCCESS", ledger: 1, events: { contractEventsXdr: [] } });
  const who = await real.throwawayKey(),
    issuer = await real.throwawayKey("issuer"),
    offered = vi.spyOn(Operation, "manageBuyOffer"),
    trust = vi.spyOn(Operation, "changeTrust");
  await real.buy(who, { code: "T", issuer }, "20", "rob 00ff");
  const asset = new Asset("T", issuer),
    tx = send.mock.calls[0][0] as unknown as Transaction;
  expect([
    tx.source,
    tx.networkPassphrase,
    tx.fee,
    Buffer.from(tx.memo.value as Uint8Array).toString(),
    tx.operations.map((o) => o.type),
  ]).toEqual([who, Networks.TESTNET, "2000000", "rob 00ff", ["changeTrust", "manageBuyOffer"]]);
  expect([trust.mock.calls, offered.mock.calls]).toEqual([
    [[{ asset }]],
    [[{ selling: Asset.native(), buying: asset, buyAmount: "20", price: "1" }]],
  ]);
  poll.mockResolvedValue({ status: "FAILED", ledger: 1 } as never);
  await expect(real.buy(who, { code: "T", issuer }, "20", "rob 00ff")).rejects.toThrow(
    /^The test asset could not be bought\.$/,
  );
  const asked = spy("getTransaction", { latestLedgerCloseTime: "5" });
  expect([await real.ledgerTime(), asked.mock.calls]).toEqual([5, [["0".repeat(64)]]]);
  vi.restoreAllMocks();
});
