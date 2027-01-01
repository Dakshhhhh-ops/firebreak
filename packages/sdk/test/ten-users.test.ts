// The ten simulated users of scripts/ten-users*.ts: the model, the plan of each run, and how a run is counted.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BORROW,
  CANCEL,
  PLEDGE,
  REPAY,
  SUPPLY,
  UNPLEDGE,
  WITHDRAW,
  accrue,
  ask,
  follow,
  judge,
  newPool,
  positionOf,
  priced,
  reserveAt,
  room,
  type Asset,
  type Call,
  type Request,
  type Round,
  type World,
} from "../../../scripts/ten-users-model.ts";
import { START, USERS, episodesOf, most, rolls } from "../../../scripts/ten-users-plan.ts";
import {
  Dry,
  FOLDER,
  capsOf,
  differences,
  empty,
  live,
  planOf,
  read,
  readLog,
  saved,
  settingsOf,
  write,
  type Line,
  type Run,
} from "../../../scripts/ten-users.ts";
import { count } from "../../../scripts/ten-users-count.ts";
import { digits } from "../../../scripts/ten-users-chain.ts";

const T = 10_000_000n,
  D = 10n ** 14n,
  NOW = 1_800_000_000;
const run: Run = {
  name: "test",
  go: false,
  seed_ledger: 0,
  require_ref: false,
  rounds: 58,
  pace: 60,
  prices_from: "2026-12-04T20:20:00Z",
  caps: [30_000, 10_000],
  rushes: 2,
  episodes: { liquidation: 1, "both sources, long": 1 },
};
const s = settingsOf(run);
/** One XLM is 0.1 dollars and one sEURC is 1 dollar, at both sources. A lender has put 1,000 sEURC and 1,000 XLM in. */
function world(caps: [bigint, bigint] = [30_000n * T, 10_000n * T]): World {
  const flat = (price: bigint) => Array.from({ length: 20 }, (_, n): Round => ({ price, ts: NOW - 60 * n })),
    prices = () => [flat(D / 10n), flat(D)] as [Round[], Round[]];
  const w: World = {
    wallets: structuredClone(START),
    pools: { locked: newPool(NOW), open: newPool(NOW) },
    caps,
    left: [
      [0, 0n, 0n],
      [0, 0n, 0n],
    ],
    prices: { A: prices(), B: prices() },
  };
  return does(w, "lender 1", [
    [SUPPLY, 1, 1_000n * T],
    [SUPPLY, 0, 1_000n * T],
  ]);
}
const call = (who: string, list: Request[], more: Partial<Call> = {}): Call => ({
  who,
  pool: "locked",
  via: "door",
  list,
  ...more,
});
const says = (w: World, who: string, list: Request[], more: Partial<Call> = {}) =>
  ask(w, s, call(who, list, more), NOW).answer;
function does(w: World, who: string, list: Request[], more: Partial<Call> = {}): World {
  const { answer, why, next } = ask(w, s, call(who, list, more), NOW);
  expect(`${answer} ${why}`).toMatch(/^Done/);
  return next;
}
const lie = (w: World, i: Asset, price: bigint, sources: ("A" | "B")[] = ["A"]) =>
  sources.reduce((x, source) => priced(x, source, i, { price, ts: NOW + 1 }), w);

describe("the model of the ten simulated users", () => {
  it("lends what 1,000 XLM allow, to the unit", () => {
    // 100 dollars, of which 75 count, and a euro of debt counts 1/0.95: 71.25 sEURC, a little less because the health must be 1.0000100
    const top = most(
      1_000n * T,
      (x) =>
        !x ||
        says(world(), "careful 1", [
          [PLEDGE, 0, 1_000n * T],
          [BORROW, 1, x],
        ]) === "Done",
    );
    expect(Number(top) / 1e7).toBeCloseTo(71.25 / 1.00001, 5);
    expect(
      says(world(), "careful 1", [
        [PLEDGE, 0, 1_000n * T],
        [BORROW, 1, top + 1n],
      ]),
    ).toBe("contract #1205");
  });
  it("knows who may go past the door", () => {
    const loan: Request[] = [
        [PLEDGE, 0, 1_000n * T],
        [BORROW, 1, 10n * T],
      ],
      w = does(world(), "careful 1", loan);
    expect(says(world(), "careful 1", loan, { via: "pool" })).toBe("contract #1224");
    expect(says(world(), "careful 1", loan, { via: "pool", pool: "open" })).toBe("contract #1207"); // nobody has lent there yet
    expect(says(w, "careful 1", [[UNPLEDGE, 0, T]], { via: "pool" })).toBe("contract #1224");
    for (const via of ["pool", "door"] as const)
      expect(
        says(
          w,
          "careful 1",
          [
            [REPAY, 1, 20n * T],
            [UNPLEDGE, 0, 2_000n * T],
          ],
          { via },
        ),
      ).toBe("Done");
  });
  it("refuses at one false source what leaves a debt, and nothing else", () => {
    const w = lie(
      does(world(), "careful 1", [
        [PLEDGE, 0, 1_000n * T],
        [BORROW, 1, 10n * T],
      ]),
      0,
      10n * D,
    );
    expect(says(w, "careful 1", [[BORROW, 1, T]])).toBe("Refused: Abnormal (XLM)");
    expect(says(w, "careful 1", [[UNPLEDGE, 0, T]])).toBe("Refused: Abnormal (XLM)");
    for (const list of [
      [[PLEDGE, 0, T]],
      [[REPAY, 1, T]],
      [
        [REPAY, 1, 20n * T],
        [UNPLEDGE, 0, 2_000n * T],
      ],
    ] as Request[][])
      expect(says(w, "careful 1", list)).toBe("Done");
    expect(says(w, "lender 1", [[WITHDRAW, 1, 900n * T]])).toBe("Done");
  });
  it("lets a borrower end a liquidation with a part of the debt while the price is refused", () => {
    const w = lie(
      does(world(), "limit", [
        [PLEDGE, 0, 1_000n * T],
        [BORROW, 1, 70n * T],
      ]),
      0,
      D / 20n,
    );
    // Seen on the test network: Blend wants the debts and the collateral by name, and answers 1221 without them.
    expect(says(w, "attacker", [], { via: "pool", liquidate: ["limit", 100] })).toBe("contract #1221");
    expect(says(w, "attacker", [], { via: "pool", liquidate: ["limit", 100, [1], [1]] })).toBe("contract #1222");
    const hunted = does(w, "attacker", [], { via: "pool", liquidate: ["limit", 100, [1], [0]] });
    expect(says(hunted, "limit", [[REPAY, 1, 5n * T]])).toBe("contract #1212");
    expect(
      says(hunted, "limit", [
        [REPAY, 1, 40n * T],
        [CANCEL, 0, 0n],
      ]),
    ).toBe("Done");
    expect(
      says(hunted, "limit", [
        [PLEDGE, 0, 1_500n * T],
        [CANCEL, 0, 0n],
      ]),
    ).toBe("Done");
    expect(
      says(hunted, "limit", [
        [REPAY, 1, 5n * T],
        [CANCEL, 0, 0n],
      ]),
    ).toBe("contract #1205");
    expect(
      says(hunted, "limit", [
        [REPAY, 1, 60n * T],
        [UNPLEDGE, 0, T],
        [CANCEL, 0, 0n],
      ]),
    ).toBe("Refused: Abnormal (XLM)");
  });
  it("believes two false sources after ten rounds, or at once if the second source decides", () => {
    let w = world(),
      rounds = 0;
    const at = () => NOW + 60 * rounds,
      wrong = (require_ref: boolean) => judge(w, { ...s, require_ref }, 0, at());
    for (const n of [1, 2]) {
      rounds = n;
      for (const source of ["A", "B"] as const)
        for (const i of [0, 1] as const) w = priced(w, source, i, { price: i ? D : D, ts: at() });
    }
    expect(wrong(false)?.reason).toBe("Abnormal");
    expect(wrong(true)).toBe(null);
    while (wrong(false) && rounds < 30) {
      rounds++;
      for (const source of ["A", "B"] as const) w = priced(w, source, 0, { price: D, ts: at() });
    }
    expect(rounds).toBe(11); // ten false rounds before the newest one
  });
  it("counts for the ceiling, and the hour before counts too", () => {
    const w = does(world([30_000n * T, 50n * T]), "careful 1", [
      [PLEDGE, 0, 5_000n * T],
      [BORROW, 1, 40n * T],
    ]);
    expect(room(w, 1, NOW)).toBe(10n * T);
    expect(says(w, "careful 1", [[BORROW, 1, 11n * T]])).toBe("contract #2");
    expect([NOW + 3600, NOW + 7200].map((t) => room(w, 1, t) / T)).toEqual([10n, 50n]);
    const flash = does(w, "flash loans", [[REPAY, 1, 501n * T]], { flash: [1, 500n * T] });
    expect(room(flash, 1, NOW)).toBe(10n * T); // repaid in the same list
  });
  it("grows debts and deposits like Blend, and never loses a unit", () => {
    const w = does(world(), "careful 1", [
        [PLEDGE, 0, 9_000n * T],
        [BORROW, 1, 600n * T],
      ]),
      later = NOW + 31_536_000,
      r = reserveAt(w, s, "locked", 1, later);
    expect(Number(r.d_rate) / 1e12).toBeCloseTo(1 + 0.03 + 0.04 * (0.6 / 0.8), 5); // base rate and three quarters of the first slope, for a year
    expect(Number(r.b_rate) / 1e12).toBeCloseTo(1 + 0.6 * 0.06 * 0.8, 5); // on the 60% that is lent, less a fifth for the insurance fund
    expect(accrue(r, s.terms[1], s.insurance, later)).toEqual(r);
  });
  it("follows the ledger where the two disagree", () => {
    const w = world(),
      c = call("careful 1", [
        [PLEDGE, 0, 100n * T],
        [BORROW, 1, 50n * T],
      ]);
    expect(ask(w, s, c, NOW).answer).toBe("contract #1205");
    expect(positionOf(follow(w, s, c, NOW, "Done"), "locked", "careful 1").debt[1]).toBe(50n * T);
    expect(follow(w, s, call("careful 1", [[PLEDGE, 0, T]]), NOW, "contract #1")).toBe(w);
  });
});

describe("a run of the ten simulated users", () => {
  it("takes everything by chance from the seed", () => {
    expect(rolls("a", 1)("x")).toBe(rolls("a", 1)("x"));
    const many = { "one source": 5, silent: 2, "both sources, long": 1 },
      a = episodesOf("a", 200, many);
    expect(a).toEqual(episodesOf("a", 200, many));
    expect(a).not.toEqual(episodesOf("b", 200, many));
    a.forEach((e, n) => expect(e.first).toBeGreaterThan(a[n - 1]?.last ?? 5));
    expect(a.at(-1)!.what).toBe("both sources, long");
  });
  it("writes the expected answer into the fee", () => {
    expect(["Done", "contract #1205", "contract #2", "Refused: Abnormal (sEURC)"].map(digits)).toEqual([
      0, 205, 2, 921,
    ]);
  });
  it("ends with nobody inside and no coin missing, and the count finds a tampered log", async () => {
    const plan = planOf(run, "a test", s),
      start = empty(plan, s, capsOf(run), NOW),
      lines: Line[] = [
        {
          t: "start",
          at: "",
          run,
          seed: plan.seed,
          settings: s,
          episodes: plan.episodes,
          rushes: plan.rushes,
          world: start,
          contracts: {},
          wallets: {},
          door_sha256: "",
          by: "test",
        },
      ];
    await live(new Dry(start, s), s, start, plan, (l) => lines.push(l));
    const c = count(lines.map((l) => read(write(l))));
    expect(c.disagreements).toEqual([]);
    expect(c.books.differences).toEqual([]);
    expect([c.end!.XLM.missing, c.end!.sEURC.missing, c.end!.still_in]).toEqual(["0.0000000", "0.0000000", []]);
    expect(Object.keys(c.users)).toEqual([...USERS]);
    expect(c.calls).toBeGreaterThan(300);
    const refused = lines.findIndex((l) => l.t === "got" && l.answer === "contract #1224");
    expect(
      count(lines.map((l, n) => (n === refused ? ({ ...l, answer: "Done" } as Line) : l))).disagreements,
    ).not.toEqual([]);
    expect(
      differences(
        { ...start },
        {
          ...start,
          left: [
            [1, 1n, 1n],
            [0, 0n, 0n],
          ],
        },
      ),
    ).toHaveLength(1);
  }, 180_000);
  it("counts the saved logs as eval/ten-users/summary.json says", () => {
    expect(JSON.parse(JSON.stringify(saved().map((f) => count(readLog(f)))))).toEqual(
      JSON.parse(readFileSync(join(FOLDER, "summary.json"), "utf8")),
    );
  }, 180_000);
});
