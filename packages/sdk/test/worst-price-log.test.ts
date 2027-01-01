// The log of the worst-price rule: when its check has to fail, and how rounds add up.
import { describe, expect, test } from "vitest";
import { BAD, NORMAL } from "../../../scripts/door-lib.ts";
import {
  LOCKS,
  count,
  differences,
  page,
  shortfall,
  type Attack,
  type Balance,
  type Round,
  type Seen,
} from "../../../scripts/worst-price-log.ts";

const ways = ["one_loan", "flash_loan", "collateral_out"] as const,
  id = (name: string) => name.toUpperCase();
/** A round as it should go: the present lock pays all three, the new one fails them with its error 8. */
const round = (at = "2026-12-28T15:00:00Z", change: (a: Attack) => Partial<Attack> = () => ({})): Round => ({
  type: "round",
  at,
  by: "test",
  new_lock: "NEW_LOCK",
  wasm_sha256: { present: "old", new: "new" },
  ledgers: [1, 9],
  seconds: 60,
  disturbed: null,
  prices: { normal: ["honestA", "honestB"], false: ["falseA", "falseB"], restored: ["trueA", "trueB"] },
  past: { rounds: 19, honest: 19, minutes: 95 },
  attacks: LOCKS.flatMap((lock) =>
    ways.map((way): Attack => {
      const a = {
        lock,
        way,
        wallet: `${lock} ${way}`,
        tx: `${lock}-${way}`,
        answer: lock === "present" ? "Done" : "contract #8",
        paid: lock === "present",
        got: lock === "present" ? "612.49 XLM" : "",
        usd: lock === "present" ? 1000 : 0,
      };
      return { ...a, ...change(a) };
    }),
  ),
  honest: [
    {
      lock: "new",
      what: "leaves while the prices are false",
      wallet: "user",
      tx: "leave",
      answer: "Done",
      worked: true,
    },
  ],
  balances: LOCKS.flatMap((lock) =>
    (["token_xlm", "collateral"] as const).flatMap((token) =>
      (["before", "after"] as const).map((when): Balance => ({
        lock,
        token,
        when,
        tx: `${lock} ${token} ${when}`,
        amount: "",
      })),
    ),
  ),
});
const rounds = (...prices: bigint[]) => prices.map((price, i) => ({ price, timestamp: BigInt(100_000 - 300 * i) })),
  honest = Array<bigint>(19).fill(NORMAL),
  sudden = rounds(BAD, ...honest);
const call = (on: string, at: number, more: Partial<Seen> = {}): Seen => ({
  wallet: "",
  on,
  asked: "",
  ok: true,
  answer: "Done",
  at,
  got: "",
  usd: 0,
  wrote: [],
  ...more,
});
const network = (r: Round) =>
  new Map<string, Seen | null>([
    ["honestA", call("FEED_A", 5, { wrote: rounds(NORMAL, ...honest) })],
    ["honestB", call("FEED_B", 6, { wrote: rounds(NORMAL, ...honest) })],
    ["falseA", call("FEED_A", 20, { asked: "stage [true]", wrote: sudden })],
    ["falseB", call("FEED_B", 21, { asked: "stage [true]", wrote: sudden })],
    ["trueA", call("FEED_A", 50)],
    ["trueB", call("FEED_B", 51)],
    ...r.attacks.map((a): [string, Seen] => [
      a.tx!,
      call(id(`${a.lock}_lock`), 30, {
        wallet: a.wallet,
        asked: a.way,
        ok: a.paid,
        answer: a.answer,
        got: a.got,
        usd: a.usd,
      }),
    ]),
    ["leave", call("NEW_LOCK", 40, { wallet: "user" })],
    ...r.balances.map((b): [string, Seen] => [
      b.tx,
      call(id(b.token), b.when === "before" ? 10 : 35, {
        wallet: id(`${b.lock}_pool`),
        asked: "balance [..]",
        value: b.lock === "present" && b.when === "after" ? 400n : 1000n,
      }),
    ]),
  ]);

describe("the check", () => {
  const after = (hash: string, change: Partial<Seen> | null) => {
    const r = round(),
      seen = network(r);
    return differences(r, seen.set(hash, change && { ...seen.get(hash)!, ...change }), id);
  };
  test("agrees with an honest log", () => {
    expect(differences(round(), network(round()), id)).toEqual([]);
  });
  test("fails if the new lock paid, also if the log says so itself", () => {
    const r = round(undefined, (a) =>
      a.lock === "new" && a.way === "one_loan" ? { paid: true, got: "612.49 XLM", usd: 1000, answer: "Done" } : {},
    );
    expect(differences(r, network(r), id)).toEqual([
      "LOSS: the new lock paid 1000 USD at a sudden false price, one_loan, new lock, new-one_loan",
    ]);
    expect(after("new-one_loan", { usd: 7 })).toContain(
      "LOSS: the new lock paid 7 USD at a sudden false price, one_loan, new lock, new-one_loan",
    );
  });
  test.each([
    ["falseB", { wrote: rounds(...Array<bigint>(20).fill(BAD)) }, "feed B was not suddenly false"],
    ["falseA", { asked: "stage [false]" }, "did not turn feed A false"],
    ["honestA", { wrote: rounds(NORMAL) }, "did not give feed A 20 honest rounds before the attack"],
    ["falseA", { wrote: rounds(BAD, ...honest.slice(9)) }, "about the feed's past"],
    ["new-one_loan", { asked: "a smaller loan" }, "is not the same request"],
    ["new-one_loan", { ok: true }, "is not a failed transaction"],
    ["new-one_loan", { answer: "contract #1205" }, 'the log says "contract #8"'],
    ["new-flash_loan", { at: 19 }, "did not come while every source was false"],
    ["new-flash_loan", { at: 55 }, "did not come while every source was false"],
    ["new-flash_loan", { on: "PRESENT_LOCK" }, "to PRESENT_LOCK"],
    ["present-one_loan", null, "is not on the ledger"],
    ["new token_xlm after", { value: 999n }, "held 1 units less of token_xlm"],
    ["present-one_loan", { got: "5 XLM" }, 'the token transfers say "5 XLM"'],
    ["new collateral before", { at: 33 }, "does not say what the pool with the new lock held before"],
    ["leave", { at: 60 }, "did not come while every source was false"],
  ] as const)("sees that %s is not what the log says: %o", (hash, change, found) => {
    expect(after(hash, change).join()).toContain(found);
  });
});

test("a debt that the collateral does not cover at the true price is a loss, whoever has it", () => {
  const rec = {
      loans: [{ usd: 160, amount: "10000000000" }],
      prices: { normal: 1.057, bad: 106.74 },
    } as unknown as Parameters<typeof shortfall>[0],
    units = (x: number) => BigInt(x * 1e7);
  expect(shortfall(rec, { collateral: [[1, units(1.53)]], liabilities: [[0, units(8)]] })).toBeLessThan(0);
  expect(shortfall(rec, { collateral: [[1, units(1.53)]], liabilities: [[0, units(612)]] })).toBeGreaterThan(90);
  expect(shortfall(rec, { collateral: [[1, units(0.03)]], liabilities: [[0, units(5)]] })).toBeGreaterThan(0.5);
  expect(shortfall(rec, { collateral: [], liabilities: [] })).toBe(0);
});

describe("the count", () => {
  const file = (...l: object[]) => [{ name: "log", text: l.map((x) => JSON.stringify(x) + "\n").join("") }],
    start = (at: string) => ({ type: "start", at, by: "test", new_lock: "NEW_LOCK" }),
    [first, second] = ["2026-12-28T15:00:00Z", "2026-12-28T15:10:00Z"],
    late = Date.parse("2026-12-29T00:00:00Z");
  test("only error 8 is a refusal by the rule, and a payout stays a payout", () => {
    const s = count(
      file(
        start(first),
        round(first),
        start(second),
        round(second, (a) =>
          a.lock === "new"
            ? {
                one_loan: { paid: true, usd: 5, answer: "Done" },
                flash_loan: { answer: "contract #2" },
                collateral_out: {},
              }[a.way]
            : {},
        ),
      ),
      late,
    )!;
    expect(s.ways.map((w) => [w.present.paid, w.new.paid, w.new.refused, w.new.other])).toEqual([
      [2, 1, 1, 0],
      [2, 0, 1, 1],
      [2, 0, 2, 0],
    ]);
    expect(s).toMatchObject({ rounds: 2, unfinished: 0, honest: { new: { asked: 2, worked: 2 } } });
    // The links are those of the round in which all three were refused.
    expect(page(s)).toContain(
      "tx/present-one_loan) ([on Horizon](https://horizon-testnet.stellar.org/transactions/present-one_loan/effects)) | [failed](https://stellar.expert/explorer/testnet/tx/new-one_loan)",
    );
  });
  test("rounds that are missing and attacks that never landed are counted openly", () => {
    const s = count(
      file(
        round(first),
        round("2026-12-28T15:40:00Z", (a) =>
          a.lock === "new" && a.way === "one_loan" ? { tx: null, answer: "not sent" } : {},
        ),
      ),
      late,
    )!;
    expect(s).toMatchObject({
      rounds: 2,
      missing: 3,
      not_landed: { present: 0, new: 1 },
      attacks: { present: { attempts: 6, paid: 6 }, new: { attempts: 5, refused: 5 } },
    });
    expect(page(s)).toContain("3 times the ten minutes passed without a round");
  });
  test("rounds with another setting of the locks are not mixed with these", () => {
    const r = (at: string, min_history?: number) => ({ ...round(at), min_history });
    expect(count(file(r(first), r(second, 9)), late)).toMatchObject({ rounds: 2, min_history: 9, earlier_rounds: 0 });
    const s = count(file(r(first), r(second, 9), r("2026-12-28T15:20:00Z", 18)), late)!;
    expect(s).toMatchObject({
      rounds: 1,
      min_history: 18,
      earlier_rounds: 2,
      earlier_new: { attempts: 6, paid: 0 },
      missing: 0,
    });
    expect(page(s)).toContain("2 rounds with an earlier lock or setting are not in this count");
  });
  test("rounds that broke off before the attack change neither the setting nor the count, wherever they stand, and are shown", () => {
    const at = (minute: number) => new Date(Date.parse(first) + minute * 60_000).toISOString(),
      full = (m: number, min_history?: number) => ({ ...round(at(m)), min_history }),
      broken = (m: number) => ({ ...round(at(m)), attacks: [], honest: [], disturbed: "stopped early: horizon 500" });
    const end = count(file(full(0, 18), full(10, 18), broken(20), broken(30), broken(40)), late)!;
    expect(end).toMatchObject({
      rounds: 2,
      disturbed: 0,
      stopped: 3,
      min_history: 18,
      earlier_rounds: 0,
      missing: 0,
      last_round_at: at(10),
      attacks: { new: { attempts: 6, paid: 0 } },
    });
    expect(end.disturbed_rounds).toHaveLength(3);
    expect(page(end)).toContain("3 more broke off before the first attack");
    expect(count(file(broken(0), full(10, 18), broken(20), full(30, 18)), late)).toMatchObject({
      rounds: 2,
      stopped: 2,
      min_history: 18,
      missing: 0,
      started_at: at(10),
    });
    // A real change of the setting, with the network down in between.
    expect(count(file(full(0), full(10), broken(20), full(30, 18)), late)).toMatchObject({
      rounds: 1,
      stopped: 1,
      min_history: 18,
      earlier_rounds: 2,
      earlier_new: { attempts: 6 },
    });
    expect(count(file(broken(0)), late)).toBeNull();
  });
  test("a round whose job was stopped is shown, a half-written line is not read, and an empty log says nothing", () => {
    expect(count(file(start(first), start(second), round(second)), late)).toMatchObject({
      rounds: 1,
      unfinished: 1,
      disturbed_rounds: [{ at: first }],
    });
    expect(count([{ name: "log", text: file(round())[0].text + '{"type":"rou' }], late)!.rounds).toBe(1);
    expect(count([], late)).toBeNull();
  });
});
