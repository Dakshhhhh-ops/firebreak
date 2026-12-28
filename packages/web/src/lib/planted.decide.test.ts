// The edges of the rule, of the check of an incident and of the records that the pages show.
// Tests for the mistakes that Stryker planted and that no other test noticed: eval/planted-bugs/README.md
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { scValToNative, type xdr } from "@stellar/stellar-sdk";
import { expect, test } from "vitest";
import type { Chain } from "../../../census/src/chain";
import { evidenceBytes } from "../../../sdk/src/evidence";
import type { Incident } from "../../../sdk/src/firebreak";
import { decide, type DecideCfg, rescale, type Round } from "./decide";
import { answerOf, asDoor, asLog, openPool } from "./door";
import { checkEvidence } from "./evidence";

// ---- the rule

const NOW = 100_000;
const cfg: DecideCfg = {
  records: 19,
  min_history: 9,
  max_dev_bps: 750,
  max_age: 600,
  resolution: 300,
  ref_max_dev_bps: 690,
  require_ref: false,
};
/** 20 rounds of an honest feed, newest first. */
const honest = (price = 1000n): Round[] => Array.from({ length: 20 }, (_, i) => ({ price, ts: NOW - 300 * i }));
const ref = (price: bigint, age = 0) => ({ price, ts: NOW - age, max_age: 600 });

test("a price may be a minute early and exactly as old as allowed, not a second more", () => {
  const newest = (ts: number) => decide(NOW, [{ price: 1000n, ts }, ...honest().slice(1)], [], cfg).reason;
  expect([60, 61, -600, -601].map((s) => newest(NOW + s))).toEqual(["Ok", "BadData", "Ok", "Stale"]);
  const used = (age: number) => decide(NOW, honest(), [ref(1000n, age)], cfg).refs_used;
  expect([600, 601, -60, -61].map(used)).toEqual([1, 0, 1, 0]);
});

test("only prices above zero count, in the feed and as second prices", () => {
  expect([0n, -5n].map((p) => decide(NOW, honest(p), [], cfg).reason)).toEqual(["BadData", "BadData"]);
  for (const p of [0n, -5n]) {
    const rounds = honest().map((r, i) => (i % 2 ? { ...r, price: p } : r));
    expect(decide(NOW, rounds, [], cfg)).toMatchObject({ reason: "Ok", history: 9, median: 1000n });
    expect(decide(NOW, honest(), [ref(p)], cfg)).toMatchObject({ reason: "Ok", refs_used: 0, ref_dev_bps: 0 });
  }
});

test("rounds that come twice, out of order or too early are skipped", () => {
  const [newest, ...older] = honest();
  expect(decide(NOW, [newest, newest, ...older.flatMap((r) => [r, { ...r, price: 1n }])], [], cfg)).toMatchObject({
    history: 19,
    median: 1000n,
  });
  expect(decide(NOW, [newest, older[1], older[0], ...older.slice(2)], [], cfg).history).toBe(18);
  // The window ends 20 rounds before the newest price.
  const last = (age: number) =>
    decide(NOW, [newest, ...older.slice(0, 5), { price: 1000n, ts: NOW - age }], [], cfg).history;
  expect([20 * 300, 20 * 300 + 1].map(last)).toEqual([6, 5]);
});

test("it takes as many rounds as it is told, and never more than 19", () => {
  const dense: Round[] = Array.from({ length: 40 }, (_, i) => ({ price: i < 6 ? 1000n : 9000n, ts: NOW - 100 * i }));
  expect(decide(NOW, dense, [], { ...cfg, records: 5, min_history: 1 })).toMatchObject({ history: 5, median: 1000n });
  expect(decide(NOW, dense, [], { ...cfg, records: 30 }).history).toBe(19);
  expect(decide(NOW, honest().slice(0, 1), [], { ...cfg, min_history: 0 }).reason).toBe("ShortHistory");
});

test("the median of prices in any order, and halves rounded down", () => {
  const median = (...prices: bigint[]) =>
    decide(NOW, [{ price: 5n, ts: NOW }, ...prices.map((price, i) => ({ price, ts: NOW - 300 * (i + 1) }))], [], {
      ...cfg,
      min_history: 1,
    }).median;
  expect([median(9n, 1n, 5n), median(1n, 9n, 5n, 6n), median(7n, 7n, 1n, 7n), median(3n), median(8n, 3n)]).toEqual([
    5n,
    5n,
    7n,
    3n,
    5n,
  ]);
});

test("the nearest second price counts, wherever it stands, among the first four", () => {
  const with_ = (...prices: bigint[]) => {
    const v = decide(
      NOW,
      honest(),
      prices.map((p) => ref(p)),
      cfg,
    );
    return [v.tripped, v.refs_used, v.ref_dev_bps];
  };
  expect(with_(1000n, 1100n)).toEqual([false, 2, 0]);
  expect(with_(1100n, 1000n)).toEqual([false, 2, 0]);
  expect(with_(2000n, 2000n, 2000n, 2000n, 1000n)).toEqual([true, 4, 5000]);
  // 1,069 is exactly 690 away from 1,000.
  expect(decide(NOW, honest(1069n), [ref(1000n)], cfg)).toMatchObject({ tripped: false, ref_dev_bps: 690 });
  expect(decide(NOW, honest(1070n), [ref(1000n)], cfg)).toMatchObject({ tripped: true, ref_dev_bps: 700 });
});

test("a distance never grows out of 32 bits", () => {
  const v = decide(NOW, [{ price: 10n ** 30n, ts: NOW }, ...honest(1n).slice(1)], [], cfg);
  expect([v.tripped, v.dev_bps]).toEqual([true, 4_294_967_295]);
});

test("decimals are added exactly and cut off toward zero", () => {
  expect([rescale(12n, 7, 9), rescale(1299n, 9, 7), rescale(12n, 7, 7), rescale(-1299n, 9, 7)]).toEqual([
    1200n,
    12n,
    12n,
    -12n,
  ]);
});

// ---- the check of an incident

const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",
  ASSET = "CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
  FEED = "CAFJZQWSED6YAWZU3GWRTOCNPPCGBN32L7QV43XX5LZLFTK6JLN34DLN";
const T = 1_798_060_000n;
const policy = {
  feed: FEED,
  feed_asset: ["Stellar", ASSET],
  refs: [] as unknown[],
  records: 10,
  min_history: 9,
  max_dev_bps: 750,
  max_age: 600n,
  ref_max_dev_bps: 690,
  require_ref: false,
  level: 4,
  min_hold_ledgers: 360,
  normal_rounds: 6,
  band_bps: 750,
};
const rounds = [
  { price: 10_674n, timestamp: T },
  ...Array.from({ length: 40 }, (_, n) => ({ price: 105n + BigInt(n % 3), timestamp: T - BigInt(300 * (n + 1)) })),
];
const hashOf = (n: number, p = policy) =>
  createHash("sha256")
    .update(evidenceBytes({ opened_ts: T + 5n, resolution: 300n, policy: p, rounds: rounds.slice(0, n) }))
    .digest();
const incident = (evidence_hash = hashOf(11)) =>
  ({
    id: 1,
    pool: POOL,
    asset: ASSET,
    price: 10_674n,
    opened_ts: T + 5n,
    opened_ledger: 100,
    evidence_hash,
  }) as unknown as Incident;

/** What the check asked for, and its answers. */
function chain(
  w: { stored?: number | null; policy?: object; policyWritten?: number; prices?: object; resolution?: object } = {},
) {
  const asked: unknown[] = [];
  const c = {
    dataAt: async (id: string, key: xdr.ScVal) => {
      asked.push([id, scValToNative(key)]);
      if (id === POOL) return { value: w.policy ?? policy, written: w.policyWritten ?? 50 };
      return w.stored === null ? null : { value: rounds, written: w.stored ?? 99 };
    },
    call: async (id: string, fn: string, ...args: xdr.ScVal[]) => {
      asked.push([id, fn, ...args.map((a) => [a.type, scValToNative(a)])]);
      return fn === "resolution"
        ? (w.resolution ?? { ok: true, value: 300 })
        : (w.prices ?? { ok: true, value: rounds.slice(0, 20) });
    },
  };
  return { asked, run: (i = incident()) => checkEvidence(c as unknown as Chain, POOL, i) };
}

test("asks the engine and the feed for exactly this asset", async () => {
  const kept = chain();
  expect((await kept.run()).result).toBe("match");
  expect(kept.asked).toEqual([
    [POOL, ["Policy", POOL, ASSET]],
    [FEED, ["Hist", ["Stellar", ASSET]]],
    [FEED, "resolution"],
  ]);
  const other = chain({ stored: null, policy: { ...policy, feed_asset: ["Other", "BTC"] } });
  expect((await other.run()).result).toBe("match");
  expect(other.asked.slice(1)).toEqual([
    [FEED, ["Hist", ["Other", "BTC"]]],
    [FEED, "resolution"],
    [FEED, "prices", ["scvVec", ["Other", "BTC"]], ["scvU32", 20]],
  ]);
});

test("a feed may have given a round more or fewer than it was asked for, not two", async () => {
  const lengths = await Promise.all(
    [9, 10, 11, 12, 13].map(async (n) => (await chain().run(incident(hashOf(n)))).rounds?.length),
  );
  expect(lengths).toEqual([undefined, 10, 11, 12, undefined]);
  // The engine reads as many rounds as it needs to end an incident, if those are more.
  const long = { ...policy, normal_rounds: 15 };
  expect((await chain({ policy: long }).run(incident(hashOf(15, long)))).result).toBe("match");
});

test("each answer says why", async () => {
  const wrong = incident(hashOf(5));
  const gone = (why: string) => ({ result: "gone", why });
  expect(await chain({ policyWritten: 101 }).run()).toEqual(gone("The policy was changed after this freeze."));
  expect((await chain({ policyWritten: 100 }).run()).result).toBe("match");
  expect(await chain({ policy: { ...policy, refs: [{}] } }).run()).toEqual(
    gone("This policy also uses second prices, and their old values are not public any more."),
  );
  for (const w of [{ resolution: { ok: false } }, { stored: null, prices: { ok: false, value: rounds } }])
    expect(await chain(w).run()).toEqual(gone("The feed doesn't show its rounds any more."));
  expect(await chain().run(wrong)).toEqual({
    result: "differs",
    why: "Neither the feed's rounds nor the policy were written since the freeze, and they don't give the stored hash.",
  });
  // Written in the ledger of the freeze: before or after it can't be told.
  for (const w of [{ stored: 100 }, { policyWritten: 100 }])
    expect(await chain(w).run(wrong)).toEqual(
      gone("The feed has published new rounds since, and no longer shows the ones behind this freeze."),
    );
});

// ---- the records that the pages show

const record = JSON.parse(readFileSync(new URL("../../../../deployments/testnet-door.json", import.meta.url), "utf8"));
const changed = (change: (d: any) => void) => {
  const d = structuredClone(record);
  change(d);
  return asDoor(d);
};

test("a record that a visitor couldn't use is no record", () => {
  expect(asDoor(record)?.run).toBeDefined();
  const wrong: ((d: any) => void)[] = [
    ...["x12", "12x", "1.5", "0", "-3", 12].map((v) => (d: any) => {
      d.collateral = v;
    }),
    (d) => {
      d.loans = d.loans.slice(0, 1);
    },
    (d) => {
      d.loans[1].amount = "0";
    },
    (d) => {
      d.loans[1].usd = null;
    },
    (d) => {
      d.loans[1] = null;
    },
    (d) => {
      delete d.prices;
    },
    (d) => {
      d.prices.normal = 0;
    },
    (d) => {
      d.prices.bad = d.prices.normal;
    },
  ];
  expect(wrong.map(changed)).toEqual(wrong.map(() => null));
  expect(
    changed((d) => {
      d.loans = d.loans.slice(0, 2);
    })?.loans,
  ).toHaveLength(2);
});

test("a run with one broken step is not shown", () => {
  const broken: ((steps: any[]) => void)[] = [
    (s) => {
      s[1].answer = 5;
    },
    (s) => {
      delete s[1].tx;
    },
    (s) => {
      s[1] = null;
    },
  ];
  for (const b of broken) {
    const d = changed((x) => b(x.story.steps));
    expect([d !== null, d?.run]).toEqual([true, undefined]);
  }
});

test("the honest loan is the first that was paid, and only a loan outside February's list is a loss", () => {
  const step = record.story.steps.find((s: any) => s.tx.on === record.contracts.door.id);
  const first = changed((d) =>
    d.story.steps.unshift({ ...step, answer: "Refused: Abnormal", usd: 0, loan: undefined }),
  )!;
  expect(first.run!.honest.usd).toBeGreaterThan(0);
  const none = changed((d) => {
    d.story.steps = d.story.steps.filter(
      (s: any) => s.loan !== undefined || !(s.usd > first.run!.honest.usd) || s.tx.on !== d.contracts.door.id,
    );
    d.story.steps.push({ ...step, loan: 0, usd: 1e6 });
  });
  expect([none!.run !== undefined, none!.run?.loss]).toEqual([true, undefined]);
});

test("the open pool's page needs a loan that was paid and one that was refused", () => {
  const tx = record.story.steps[0].tx,
    at = "2026-12-28";
  const steps = (paid: number, refused: number) => [
    { answer: "Done", usd: paid, loan: 1, tx },
    { answer: "Refused: Abnormal", usd: refused, loan: 1, tx },
  ];
  expect(openPool({ finished_at: at, steps: steps(5, 0) })).toMatchObject({ paid: { usd: 5 }, refused: { usd: 0 } });
  for (const story of [
    { steps: steps(5, 0) },
    { finished_at: at },
    { finished_at: at, steps: steps(0, 0) },
    { finished_at: at, steps: steps(5, 5) },
  ])
    expect(openPool(story)).toBeNull();
  expect(answerOf({ ok: true, code: null, value: ["Refused", "X", 0] })).toBe("Refused: ");
});

test("a count that doesn't add up, or lacks a number, is no count", () => {
  const id = POOL,
    at = "2026-12-28T10:00:00Z",
    count = { attempts: 3, paid: 1, refused: 1, other: 1, usd: 5, last_tx: null };
  const way = { way: "a", label: "A", open: count, straight: count, through_door: count };
  const log = {
    made_at: at,
    started_at: at,
    last_round_at: at,
    door: id,
    open_pool: id,
    door_pool: id,
    rounds: 1,
    disturbed: 0,
    unfinished: 0,
    not_landed: 0,
    honest: { asked: 1, paid: 1, refused: 0, last_tx: null },
    ways: [way, way],
  };
  expect(asLog(log)).toEqual({ ...log, earlier: [] });
  expect(asLog({ ...log, ways: [way, { ...way, through_door: null }], earlier: [log, 5] })?.earlier).toHaveLength(1);
  const bad = [
    null,
    { ...way, label: 5 },
    { ...way, through_door: { ...count, paid: 2 } },
    { ...way, open: { ...count, usd: undefined } },
    { ...way, straight: { ...count, usd: NaN } },
  ];
  for (const b of bad) expect([b, asLog({ ...log, ways: [way, b] })]).toEqual([b, null]);
});
