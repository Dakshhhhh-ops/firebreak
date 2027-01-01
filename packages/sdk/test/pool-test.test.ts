// scripts/pool-test.ts without a network: reading the settings file, the size of each loan, what a result means, and the report. And the two recorded runs.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { LOCK } from "../../../scripts/new-pool.ts";
import {
  LIE,
  REAL,
  ROWS,
  inShort,
  judge,
  linesOf,
  lossOf,
  readSettings,
  reportOf,
  simulate,
  sizesOf,
  summaryOf,
  textOf,
  verdictOf,
  type Answer,
  type Result,
  type Results,
  type RowId,
  type Run,
  type Side,
} from "../../../scripts/pool-test-lib.ts";
import { envelopeMatches, onChainError } from "../src/index.ts";

const file = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), "utf8");
const SAMPLES = ["one-source", "majority"].map((name) => `examples/pool-test/${name}`);
/** SHA-256 of the report that each recorded run wrote. */
const REPORTS: Record<string, string> = {
  "examples/pool-test/one-source": "e50c3ef7933f53e816eda566890e8153036ccb03c61d910d0de48e57404762e6",
  "examples/pool-test/majority": "870a4e478cb746e492700a654274abe23695f9f72d6f04be78590e24a3be9ef0",
};
const sample = file(`${SAMPLES[0]}.json`),
  plan = readSettings(sample),
  IDS = Object.keys(ROWS) as RowId[];
const change = (f: (o: any) => void, text = sample) => {
  const o = JSON.parse(text);
  f(o);
  return JSON.stringify(o, null, 2);
};
const mistakes = (text: string) => {
  try {
    readSettings(text);
  } catch (e) {
    return (e as Error).message;
  }
  return "none";
};

describe("the settings file", () => {
  test("the samples and the example of new-pool.ts can be read, the latter without its own part `test`", () => {
    expect(readSettings(file(`${SAMPLES[1]}.json`)).test).toMatchObject({
      code: "blnt-v3",
      collateral: "XLM",
      loan: "USDC",
      feed: { kind: "majority of three", decimals: 7 },
    });
    const { test: t, notes } = readSettings(
      change((o) => {
        delete o.test;
      }, file("examples/new-pool.json")),
    );
    expect(t).toMatchObject({
      code: "blend-v2",
      collateral: "XLM",
      loan: "USDC",
      prices: { XLM: 1, USDC: 1 },
      deposits: 200_000,
      feed: { kind: "one source", max_age: null, max_jump_percent: 0 },
    });
    expect(notes).toHaveLength(4); // whatever we filled in is said
  });
  test("fewer than 18 earlier prices are allowed here, with a warning", () => {
    const notes = (min_history?: number) =>
      readSettings(
        change((o) => {
          o.assets[0].price_rule.min_history = min_history;
        }),
      ).notes;
    expect([notes(18), notes(17).length, notes().length]).toEqual([[], 1, 1]);
    expect(notes()[0]).toMatch(/^Warning: min_history of XLM is not in the file, so it counts as 9. It should be 18/);
  });
  test("every value has its line", () => {
    const text = '{\n  "a": { "b": [1,\n    { "c": "x, {y}: \\" ]" }\n  ] },\n  "d":\n    2\n}',
      lines = linesOf(text);
    expect(Object.fromEntries(lines)).toEqual({ "": 1, a: 2, "a.b": 2, "a.b.0": 2, "a.b.1": 3, "a.b.1.c": 3, d: 6 });
  });
  test("a mistake names its line, the value and what is allowed, and all come at once", () => {
    const text = change((o) => {
      o.pool.max_positions = 1;
      o.assets[0].reserve.c_factor = 0.75;
      o.assets[1].hourly_ceiling = "10000";
      o.test.collateral = "AQUA";
    });
    const line = (what: string, n = 0) => text.split("\n").flatMap((l, i) => (l.includes(what) ? [i + 1] : []))[n];
    expect(mistakes(text).split("\n")).toEqual([
      "The settings file has 3 mistakes:",
      `  line ${line("max_positions")}: pool.max_positions is 1. Allowed: a whole number from 2 to 60.`,
      `  line ${line("c_factor")}: assets[0].reserve.c_factor is 0.75. Allowed: a whole number from 0 to 9999999, where 7500000 is 75%. At 100% a false price can get past the lock.`,
      `  line ${line("hourly_ceiling", 1)}: assets[1].hourly_ceiling is "10000". Allowed: a whole number of tokens, 1 or more.`,
    ]);
    expect(
      mistakes(
        change((o) => {
          o.test.collateral = "AQUA";
        }),
      ),
    ).toContain('test.collateral is "AQUA". Allowed: one of XLM, USDC that is enabled');
    expect(
      mistakes(
        change((o) => {
          delete o.assets[1].reserve;
        }),
      ).split("\n"),
    ).toHaveLength(2);
    expect(
      mistakes(
        change((o) => {
          o.test.feed = { kind: "majority of three", max_age: null };
        }),
      ),
    ).toContain("from 360 to 3600.");
    expect(
      mistakes(
        change((o) => {
          o.assets[1].reserve.max_util = 8_000_000;
        }),
      ),
    ).toContain("a whole number above util (8000000)");
    for (const text of ["", "{", "[]", "null", '{"assets":[null,3]}', '{"pool":{},"assets":{}}'])
      expect(mistakes(text), text).toMatch(/^The settings file (has|is not valid JSON)/);
  });
  test("it takes no address of an open pool", () =>
    expect(mistakes('{"pool":"CAAA"}')).toContain("a pool that you plan"));
});

test("a risky loan is only possible at the wrong price, an honest one at every price of the test", () => {
  for (const p of [plan, readSettings(file(`${SAMPLES[1]}.json`)), readSettings(file("examples/new-pool.json"))]) {
    const s = sizesOf(p),
      usd = (id: RowId) => [
        s.risky[id].collateral * p.test.prices[p.test.collateral],
        s.risky[id].loan * p.test.prices[p.test.loan],
      ];
    for (const id of IDS.filter((x) => x !== "outage")) {
      const [brings, wants] = usd(id);
      expect(wants, id).toBeGreaterThan(brings * REAL[id] * s.limit);
      expect(wants, id).toBeLessThan(brings * (id in { stale: 1, fall: 1 } ? 1 : LIE) * s.limit);
      expect(s.small[id].loan).toBeLessThan(s.ceiling);
    }
    if (s.ceiling <= p.test.deposits * 0.05) expect(s.risky.all.loan).toBeGreaterThan(s.ceiling); // or the ceiling would not show
    expect(4 * s.risky.all.loan).toBeLessThan(p.test.deposits * 0.7);
    expect(
      (s.honest.loan * p.test.prices[p.test.loan]) / (s.honest.collateral * p.test.prices[p.test.collateral]),
    ).toBeLessThan(REAL.stale * s.limit);
  }
  // A high minimum: every loan has to be above it, also after a fall.
  const high = sizesOf(
    readSettings(
      change((o) => {
        o.pool.min_collateral = String(500n * 10n ** 14n);
      }),
    ),
  );
  expect(high.honest.collateral * 0.2 * 0.9 * 0.5).toBeGreaterThan(500);
});

const answer = (says: string, lent = 0): Answer => ({ says, tx: "ab".repeat(32), lent: says === "Done" ? lent : 0 });
const result = (id: RowId, says: string[], during = "Done", lent = sizesOf(plan).risky[id].loan): Result => ({
  before: answer("Done", 1),
  after: answer("Done", 1),
  risky: says.map((s) => answer(s, lent)),
  during: answer(during, 1),
});
const pair = (
  id: RowId,
  alone: string[],
  lock: string[],
  during: [string, string] = ["Done", "Done"],
): Record<Side, Result> => ({ alone: result(id, alone, during[0]), lock: result(id, lock, during[1]) });

test("what each case comes to", () => {
  const v = (id: RowId, alone: string[], lock: string[]) => verdictOf(plan, id, pair(id, alone, lock));
  expect(v("outage", ["wasm_vm invalid_action"], ["Refused: CannotJudge"])).toBe("both held");
  expect(v("stale", ["Done"], ["Refused: CannotJudge"])).toBe("the lock held");
  expect(v("stale", ["contract #1210"], ["Refused: CannotJudge"])).toBe("both held");
  expect(v("fall", ["contract #1205"], ["contract #1205"])).toBe("both held");
  expect(v("one", ["Done"], ["Refused: Abnormal"])).toBe("the lock held");
  expect(v("one", ["contract #1205"], ["Refused: Abnormal"])).toBe("both held");
  expect(v("all", ["Done"], ["contract #2", "Done"])).toBe("neither held");
  expect(v("all", ["Done"], ["contract #2", "contract #8"])).toBe("the lock held"); // the build with the worst-price rule
  expect(v("all", ["wasm_vm invalid_action"], ["Done"])).toBe("only the pool held");
  // A loan that failed for some other reason, or an honest one that didn't work before, proves nothing.
  expect(v("one", ["Done"], ["budget exceeded_limit"])).toBe("not tested");
  const broken = pair("one", ["Done"], ["Refused: Abnormal"]);
  broken.lock.before = answer("contract #2");
  expect(verdictOf(plan, "one", broken)).toBe("not tested");
  // $100 that fell to $50, and a loan of 97% of the limit at the old price.
  expect(lossOf(plan, "stale", result("stale", ["Done"]))).toMatchObject({ behind: 50 });
  expect(lossOf(plan, "stale", result("stale", ["Done"])).loss).toBeCloseTo(100 * 0.9 * 0.95 * 0.97 - 50);
});

const results: Results = {
  outage: pair("outage", ["wasm_vm invalid_action"], ["Refused: CannotJudge"]),
  stale: pair("stale", ["Done"], ["Refused: CannotJudge"], ["Done", "Refused: CannotJudge"]),
  fall: pair("fall", ["contract #1205"], ["contract #1205"]),
  one: pair("one", ["Done"], ["Refused: Abnormal"], ["Done", "Refused: Abnormal"]),
  all: {
    alone: result("all", ["Done"]),
    lock: { ...result("all", ["contract #2", "Done"], "Done", 1_000), after: answer("contract #2") },
  },
};
const run: Run = {
  file: "my-pool.json",
  sha256: "00".repeat(32),
  at: "2026-12-28T12:00:00.000Z",
  seconds: 400,
  network_transactions: 150,
  lock: LOCK.sha256,
  pools: { alone: "CALONE", lock: "CLOCK" },
  results,
};

test("the first lines say where the pool was enough, and whom the lock turned away", () => {
  const lines = inShort(plan, results);
  expect(lines[0]).toBe(
    "**In 2 of 5 cases your pool alone was enough: outage, slow fall.** There the lock added nothing.",
  );
  expect(lines[1]).toContain(
    "In 2 cases your pool alone lent more than the collateral was worth, and the lock refused: stale price, one source false.",
  );
  expect(lines[2]).toContain(
    "In 1 case neither held: every source false.** The lock's hourly ceiling made the loss smaller.",
  );
  expect(lines[3].split("\n")).toEqual([
    "**The lock also refused an honest loan that your pool alone paid, in 2 cases:**",
    expect.stringContaining("  - stale price: the lock had no fresh price to judge."),
    expect.stringContaining("  - one source false: the lock found the price not normal."),
  ]);
  expect(lines[4]).toContain(
    "Afterwards, at a normal price again, the lock still refused an honest loan:** above the lock's hourly ceiling.",
  );
  expect(inShort(plan, { one: pair("one", ["contract #1205"], ["Done"]) })[0]).toContain(
    "With the lock it lost money in one source false.",
  );
  expect(inShort(plan, { one: pair("one", ["Done"], ["Done"]) })[0]).toContain("The lock made no difference.");
  expect(inShort(plan, { one: pair("one", ["Done"], ["out of gas"]) }).join(" ")).toContain(
    "1 case could not be tested",
  );
});

test("the report", () => {
  const text = reportOf(plan, run);
  expect(text.indexOf("refused an honest loan")).toBeLessThan(text.indexOf("## What a wrong price got"));
  expect(text).toContain(`\`my-pool.json\`, sha256 \`${run.sha256}\``);
  expect(text).toContain("**$32.94 not covered**");
  expect(text).toContain("$165.87 for each $100 of collateral");
  expect(text).toContain("The lock does nothing for liquidations.");
  expect(text).toContain("BLNT has no part in this tool");
  expect(text).toMatch(/Set `"kind": "majority of three"`/);
  expect(text).not.toMatch(/undefined|NaN|null|\[object|—/);
  expect(textOf(plan, run)).not.toMatch(/https?:|\*\*|undefined/);
  const worst = reportOf(plan, { ...run, results: { all: pair("all", ["Done"], ["contract #2", "contract #8"]) } });
  expect(worst).toContain("at the worst price of the last rounds the collateral doesn't cover the loan");
});

test.each(SAMPLES)("the recorded run of %s: the report follows from the transactions", (name) => {
  const [first, ...rest] = file(`${name}.transactions.jsonl`)
      .trimEnd()
      .split("\n")
      .map((l) => JSON.parse(l)),
    recorded: Run = first.run,
    text = file(`${name}.json`);
  expect(recorded.sha256).toBe(createHash("sha256").update(text).digest("hex"));
  // The report itself is in the commit that docs/README.md names under "What left the main branch". It has to come out the same, to the byte.
  expect(
    createHash("sha256")
      .update(reportOf(readSettings(text), recorded))
      .digest("hex"),
  ).toBe(REPORTS[name]);
  expect(rest).toHaveLength(recorded.network_transactions);
  const by = new Map(rest.map((r) => [r.hash, r]));
  for (const id of IDS)
    for (const side of ["alone", "lock"] as const) {
      const r = recorded.results[id]?.[side];
      for (const a of r ? [r.before, r.after, r.during, ...r.risky, ...(r.liquidation ? [r.liquidation] : [])] : []) {
        if (!a.tx) continue;
        const line = by.get(a.tx);
        expect(line.says).toBe(a.says);
        expect(envelopeMatches(line.envelopeXdr, a.tx)).toBe(true);
        if (line.diagnosticEventsXdr) expect(onChainError(line.diagnosticEventsXdr)).toBe(a.says);
      }
    }
});

const recordedRun = (name: string) => JSON.parse(file(`${name}.transactions.jsonl`).split("\n")[0]).run as Run;
test.each(SAMPLES)("the simulated run of %s says what the contracts said", (name) => {
  const p = readSettings(file(`${name}.json`)),
    real = recordedRun(name).results,
    ours = simulate(p);
  for (const id of IDS)
    for (const side of ["alone", "lock"] as const) {
      const [a, b] = [ours[id]![side], real[id]![side]],
        at = `${id} ${side}`;
      expect(
        [...a.risky, a.during, a.before].map((x) => x.says),
        at,
      ).toEqual([...b.risky, b.during, b.before].map((x) => x.says));
      const [mine, theirs] = [lossOf(p, id, a).per100, lossOf(p, id, b).per100];
      // What is left under the ceiling depends on the honest loans of the hour before: 3% here.
      expect(Math.abs(mine - theirs), at).toBeLessThanOrEqual(theirs * 0.03);
    }
  expect(judge(p, ours).map((j) => j.ok)).toEqual(judge(p, real).map((j) => j.ok));
});

describe("the limits", () => {
  const with_ = (limits: object, name = SAMPLES[0], more: (o: any) => void = () => {}) =>
    readSettings(
      change(
        (o) => {
          o.test.limits = limits;
          more(o);
        },
        file(`${name}.json`),
      ),
    );
  const over = (p: typeof plan) =>
    judge(p, simulate(p))
      .filter((j) => !j.ok)
      .map((j) => j.id);
  test("without any in the file: three sources pass without our lock, one source fails, one source with our lock passes", () => {
    expect(over(readSettings(file(`${SAMPLES[1]}.json`)))).toEqual([]);
    expect(over(plan)).toEqual(["stale", "one", "one_held"]);
    expect(over(with_({ with_lock: true }))).toEqual([]);
  });
  test("our lock fails too: when every source lies for 95 minutes, with a rule that is too wide, or when honest loans fail", () => {
    for (const name of SAMPLES)
      expect(over(with_({ with_lock: true, all: 100, all_held: 100 }, name))).toEqual(["all_held"]);
    expect(over(with_({ with_lock: true, all_held: 2_600 }, SAMPLES[1]))).toEqual([]); // the ceiling made it smaller
    expect(
      over(
        with_({ with_lock: true }, SAMPLES[0], (o) => {
          o.assets[0].hourly_ceiling = 1;
          o.assets[1].hourly_ceiling = 1;
          o.pool.min_collateral = String(500n * 10n ** 14n);
        }),
      ),
    ).toEqual(IDS);
  });
  test("a limit for jumps helps for one round only, and an age limit against an old price", () => {
    const p = with_({}, SAMPLES[0], (o) => {
      o.test.feed = { kind: "one source", max_age: 600, max_jump_percent: 10 };
    });
    expect(over(p)).toEqual(["one_held"]);
  });
  test("a limit that nobody can read is a mistake", () => {
    expect(
      mistakes(
        change((o) => {
          o.test.limits = { onne: 100, one: "none", with_lock: 1 };
        }),
      ).split("\n"),
    ).toHaveLength(4);
    expect(
      mistakes(
        change((o) => {
          o.test.limits = { toString: 100 };
        }),
      ),
    ).toContain("for one of outage, stale");
    expect(
      mistakes(
        change((o) => {
          o.test.limits = [100];
        }),
      ),
    ).toContain("test.limits is [100]");
  });
  test("a case that could not be tested is no pass, whatever the limit", () => {
    const { all, ...rest } = simulate(plan),
      p = with_({ outage: null, stale: null, one: null, one_held: null });
    expect(judge(p, { ...rest, all }).every((j) => j.ok)).toBe(true);
    expect(
      judge(p, rest)
        .filter((j) => !j.ok)
        .map((j) => j.id),
    ).toEqual(["all"]);
    expect(summaryOf(p, rest, "")).toContain("**Could not be tested**");
  });
  test("the summary", () => {
    const text = summaryOf(plan, simulate(plan), "Simulated.");
    expect(text).toMatch(
      /^## Price test: failed\n\n\*\*In 3 of 7 cases your pool alone went over the limit: stale price, one source false, one source false for 95 minutes\.\*\* Simulated\./,
    );
    expect(text).toContain("| $8,294 | $100 | **Too much** |");
    expect(text).toContain(
      "**A thief can still get more than the collateral is worth: every source false, every source false for 95 minutes.**",
    );
    const lock = with_({ with_lock: true });
    expect(summaryOf(lock, simulate(lock), "")).toContain(
      "The lock also refused an honest loan: stale price, one source false, one source false for 95 minutes.",
    );
    expect(text).not.toMatch(/undefined|NaN|null|—/);
  });
});

test("the action, the page and the guide give the same lines to copy", () => {
  const lines = "- uses: actions/checkout@v4\n- uses: Dakshhhhh-ops/firebreak@main\n  with: { settings: my-pool.json }";
  expect(file("docs/TEST-YOUR-POOL.md").replaceAll("\r", "")).toContain(lines);
  expect(file("packages/web/src/pages/Plan.tsx")).toContain(
    JSON.stringify(lines).slice(1, -1).replace("my-pool.json", "${NAME}"),
  );
  expect(file("action.yml")).toMatch(/settings:\s+description:.*\s+required: true/);
});

test("docs/TEST-YOUR-POOL.md says what the two recorded runs say", () => {
  const page = file("docs/TEST-YOUR-POOL.md"),
    [a, b] = SAMPLES.map((name) => ({
      plan: readSettings(file(`${name}.json`)),
      run: JSON.parse(file(`${name}.transactions.jsonl`).split("\n")[0]).run as Run,
    }));
  const got = (x: typeof a, id: RowId, side: Side) => {
    const { out, per100 } = lossOf(x.plan, id, x.run.results[id]![side]);
    return out ? `$${Math.round(per100).toLocaleString("en-US")}` : "Refused";
  };
  const cells = page
    .split("\n")
    .filter((l) => l.startsWith("| "))
    .map((l) => l.split("|").map((c) => c.replaceAll("**", "").trim()));
  const row = (start: string) => cells.find((c) => c[1].startsWith(start))!.slice(2, 5);
  const rows: [string, RowId][] = [
    ["None at all", "outage"],
    ["Stopped", "stale"],
    ["Fell slowly", "fall"],
    ["One source says", "one"],
    ["One source says", "one_held"],
    ["Every source says it, for one round", "all"],
  ];
  for (const [start, id] of rows) {
    expect(row(start), id).toEqual([got(a, id, "alone"), got(b, id, "alone"), "Refused"]);
    expect([got(a, id, "lock"), got(b, id, "lock")], id).toEqual(["Refused", "Refused"]);
  }
  expect(row("Every source says it for 95")).toEqual([
    got(a, "all_held", "alone"),
    got(b, "all_held", "alone"),
    `A: ${got(a, "all_held", "lock")}. B: ${got(b, "all_held", "lock")}, all that its hourly ceiling had left`,
  ]);
  expect(page).toContain(`${a.run.network_transactions} to ${b.run.network_transactions} transactions`);
  expect(page).toContain(
    `enough in ${IDS.filter((id) => got(b, id, "alone") === "Refused").length} of ${IDS.length} cases`,
  );
  for (const { run } of [a, b]) expect(run.seconds / 60 > 8 && run.seconds / 60 < 11).toBe(true); // "8 to 11 minutes"
});
