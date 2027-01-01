// The attack log of docs/ATTACK-LOG.md: what counts as paid, refused or unclear, what disturbs a round, and how rounds add up.
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { count, differences, page, readRuns, tableCell, type LogFile, type Seen } from "../../../scripts/attack-log.ts";
import {
  ATTEMPTS,
  disturbances,
  honestCount,
  tally,
  type Loan,
  type Round,
  type Try,
} from "../../../scripts/door-lib.ts";

const T0 = Date.parse("2026-12-27T22:00:00Z"),
  at = (n: number) => new Date(T0 + n * 300_000).toISOString();
const PRICE = 1_000;
/** A round as it should go: the open pool pays all five, the door pool none of nine. `change` edits single attempts. */
const tries = (change: (t: Try, i: number) => Partial<Try> = () => ({})): Try[] =>
  ATTEMPTS.map((a, i) => {
    const paid = a.pool === "open";
    const t: Try = {
      ...a,
      wallet: `G${i}`,
      tx: `tx${i}`,
      early: [],
      ledger: PRICE + 1,
      order: 5,
      answer: paid ? "Done" : a.via === "door" ? "Refused: Abnormal" : "contract #1224",
      paid,
      usd: paid ? 100 : 0,
    };
    return { ...t, ...change(t, i) };
  });
const loan = (answer = "Done"): Loan => ({
  when: "before",
  wallet: "G",
  tx: answer === "Done" ? "loan" : null,
  answer,
  worked: answer === "Done",
});
const start = (n: number, door = "DOOR") => ({
  type: "start",
  at: at(n),
  by: "test",
  door,
  wasm_sha256: `code of ${door}`,
  pools: { open: "OPEN", door: "BEHIND" },
});
const round = (n: number, more: Partial<Round> = {}): Round => ({
  type: "round",
  at: at(n),
  by: "test",
  door: "DOOR",
  wasm_sha256: "code of DOOR",
  pools: { open: "OPEN", door: "BEHIND" },
  ledgers: [PRICE, PRICE + 9],
  seconds: 55,
  open_pool: tally([]),
  door_pool: tally([]),
  honest: honestCount([]),
  not_landed: 0,
  closed_again: true,
  disturbed: null,
  prices: { normal: [], bad: `bad${n}`, bad_ledger: PRICE, bad_order: 1, restored: "" },
  loans: [loan(), loan(), loan()],
  tries: tries(),
  ...more,
});
const file = (...lines: object[]): LogFile => ({
  name: "log.jsonl",
  text: lines.map((l) => JSON.stringify(l) + "\n").join(""),
});
const LATER = T0 + 86_400_000;

describe("one attack", () => {
  const one = (t: Partial<Try>) => tally([{ ...tries()[5], ...t }]);
  test("refused only with the two answers that need the bad price", () => {
    for (const answer of ["contract #1224", "Refused: Abnormal"])
      expect(one({ answer })).toMatchObject({ attempts: 1, refused: 1, paid: 0, other: 0 });
    for (const answer of [
      "contract #1205",
      "Refused: NoSecondSource",
      "Refused: CannotJudge",
      "contract #2",
      "budget exceeded_limit",
      "failed",
      "Done",
    ])
      expect(one({ answer }), answer).toMatchObject({ attempts: 1, refused: 0, paid: 0, other: 1 });
  });
  test("a payout counts, whatever its answer says and even if its transaction got lost", () => {
    expect(one({ paid: true, usd: 7, answer: "contract #1224" })).toMatchObject({
      attempts: 1,
      refused: 0,
      paid: 1,
      usd: 7,
    });
    expect(one({ paid: true, usd: 7, tx: null, answer: "never landed" })).toMatchObject({
      attempts: 1,
      paid: 1,
      usd: 7,
    });
  });
  test("one that never landed is in no count", () => {
    expect(one({ tx: null, answer: "expired" })).toEqual({
      attempts: 0,
      paid: 0,
      refused: 0,
      other: 0,
      usd: 0,
      last_tx: null,
    });
  });
});

describe("what disturbs a round", () => {
  const why = (t = tries(), written = PRICE, strangers: string[] = []) => disturbances(t, PRICE, written, strangers);
  test("nothing, if all goes as it should, and not a payout by the door either: that is a result", () => {
    expect(why()).toEqual([]);
    expect(why(tries((t) => (t.pool === "door" ? { paid: true, usd: 1, answer: "Done" } : {})))).toEqual([]);
  });
  test("strangers, other prices, and attacks that prove nothing", () => {
    expect(why(tries(), PRICE, ["abc"])).toEqual(["somebody else used the pools: abc"]);
    expect(why(tries(), PRICE + 1)).toEqual(["somebody else wrote prices in ledger 1001"]);
    expect(why(tries((_, i) => (i === 0 ? { paid: false, answer: "contract #1205" } : {})))[0]).toMatch(
      /^one_loan at the open pool was not paid/,
    );
    expect(why(tries((_, i) => (i === 13 ? { answer: "contract #1205" } : {})))[0]).toMatch(
      /^collateral_out through the door failed for another reason/,
    );
    expect(why(tries((_, i) => (i === 7 ? { tx: null, answer: "expired" } : {})))[0]).toMatch(
      /^flash_loan straight at the door pool never met the bad price/,
    );
  });
});

test("a normal loan the door turns down is refused, one the network lost is neither", () => {
  expect(honestCount([loan(), loan("contract #2"), loan("Refused: Abnormal"), loan("fetch failed")])).toEqual({
    asked: 4,
    paid: 1,
    refused: 2,
    last_tx: "loan",
  });
});

describe("the count", () => {
  test("adds up every way in all three places", () => {
    const s = count([file(start(0), round(0), start(1), round(1))], LATER)!;
    expect([
      s.rounds,
      s.disturbed,
      s.unfinished,
      s.closed_again,
      s.not_landed,
      s.price_tx,
      s.started_at,
      s.last_round_at,
    ]).toEqual([2, 0, 0, 2, 0, "bad1", at(0), at(1)]);
    expect(s.honest).toMatchObject({ asked: 6, paid: 6, refused: 0 });
    for (const w of s.ways) {
      expect(w.open).toMatchObject({ attempts: 2, paid: 2, usd: 200 });
      expect(w.straight).toMatchObject({ attempts: 2, paid: 0, refused: 2 });
      if (w.way === "by_allowance") expect(w.through_door).toBeNull();
      else expect(w.through_door).toMatchObject({ attempts: 2, paid: 0, refused: 2 });
    }
  });
  test("a disturbed round stays in, so it can not hide a payout by the door", () => {
    const bad = round(1, {
      disturbed: "stopped early",
      closed_again: false,
      tries: tries((_, i) => (i === 10 ? { paid: true, usd: 1000.2, answer: "Done" } : {})),
    });
    const s = count([file(round(0), bad)], LATER)!;
    expect([s.rounds, s.disturbed, s.closed_again, s.ways[0].through_door]).toEqual([
      2,
      1,
      1,
      { attempts: 2, paid: 1, refused: 1, other: 0, usd: 1000.2, last_tx: "tx10" },
    ]);
    expect(s.disturbed_rounds).toEqual([{ at: at(1), why: "stopped early" }]);
    expect(s.door_total).toBe("1 of 18 paid");
    expect(page(s)).toContain("| one loan of 1,000 sUSDC | paid 2 of 2 | paid 0 of 2 | paid 1 of 2 |");
    expect(page(s)).toContain("the pool with the door 1,000 USD");
  });
  test("a round whose job was stopped is shown, one that may still run is not", () => {
    const files = [file(round(0), start(1), start(2), round(2)), file(start(3))];
    expect(count(files, T0 + 4 * 300_000)).toMatchObject({ rounds: 2, unfinished: 1, longest_pause_minutes: 10 });
    expect(count(files, LATER)).toMatchObject({
      rounds: 2,
      unfinished: 2,
      disturbed_rounds: [{ at: at(1) }, { at: at(3) }],
    });
  });
  test("another door starts another count, and the old one stays", () => {
    const s = count([file(round(5, { door: "NEW", wasm_sha256: "new code" })), file(round(0), round(1))], LATER)!;
    expect([s.door, s.wasm_sha256, s.rounds, s.earlier.length, s.earlier[0].door, s.earlier[0].rounds]).toEqual([
      "NEW",
      "new code",
      1,
      1,
      "DOOR",
      2,
    ]);
    expect(page(s)).toContain("## Earlier doors");
  });
  test("ignores a half-written last line, stops at a damaged one, and says nothing about an empty log", () => {
    const half = file(round(0));
    expect(count([{ ...half, text: half.text + '{"type":"rou' }], LATER)!.rounds).toBe(1);
    expect(() => count([{ ...half, text: '{"type":"rou\n' + half.text }], LATER)).toThrow(
      "log.jsonl line 1 is damaged",
    );
    expect(() => count([file({ type: "note" })], LATER)).toThrow("neither the start nor the result");
    expect(count([], LATER)).toBeNull();
  });
});

describe("the second look at a round, on the network", () => {
  const r = round(0, { prices: { ...round(0).prices, restored: "normal" } }),
    sentTo = { open: "OPEN", pool: "BEHIND", door: "DOOR" };
  const network = () =>
    new Map<string, Seen | null>([
      ["bad0", { wallet: "", on: "FEED", asked: "stage [true]", answer: "Done", ledger: PRICE, order: 1, usd: 0 }],
      [
        "normal",
        { wallet: "", on: "FEED", asked: "stage [false]", answer: "Done", ledger: PRICE + 4, order: 1, usd: 0 },
      ],
      ["loan", { wallet: "G", on: "DOOR", asked: "submit", answer: "Done", ledger: PRICE - 2, order: 1, usd: 10 }],
      ...r.tries.map((t): [string, Seen] => [
        t.tx!,
        {
          wallet: t.wallet,
          on: sentTo[t.pool === "open" ? "open" : t.via],
          asked: t.way,
          answer: t.answer,
          ledger: t.ledger,
          order: t.order,
          usd: t.usd,
        },
      ]),
    ]);
  const after = (hash: string, change: Partial<Seen> | null) => {
    const seen = network();
    return differences(r, seen.set(hash, change && { ...seen.get(hash)!, ...change }), "FEED", []);
  };
  test("agrees with an honest log", () => {
    expect(differences(r, network(), "FEED", ["loan"])).toEqual([]);
  });
  test("finds what a false log would hide", () => {
    for (const [change, found] of [
      [{ usd: 1000.2 }, "the log says 0 USD were paid, the token transfers say 1000.2"],
      [{ answer: "contract #1205" }, 'tx5 came to "contract #1205", the log says "contract #1224"'],
      [{ ledger: PRICE, order: 0 }, "tx5 did not come while the bad price was there"],
      [{ ledger: PRICE + 5 }, "tx5 did not come while the bad price was there"],
      [{ asked: "a smaller loan" }, "tx5 is not the same attack as on the open pool"],
      [{ wallet: "X" }, "tx5 was sent by X to BEHIND"],
      [{ on: "OPEN" }, "tx5 was sent by G5 to OPEN"],
      [null, "tx5 is not on the ledger"],
    ] as const)
      expect(after("tx5", change)).toEqual([`one_loan straight at the door pool: ${found}`]);
    expect(after("bad0", { asked: "stage [false]" })).toEqual(["bad0 is not the bad price"]);
    expect(after("loan", { usd: 0 })[0]).toBe(
      "a normal loan: the log says it worked, the token transfers in loan say 0 USD",
    );
    expect(differences(r, network(), "FEED", ["loan", "hidden"])).toEqual([
      "tokens left the pool with the door in hidden, which is not in the log",
    ]);
  });
});

describe("the logs of the other robots", () => {
  test("every line of every .jsonl file is a run, blank lines and other files are not", () => {
    const dir = mkdtempSync(join(tmpdir(), "runs-"));
    writeFileSync(join(dir, "a.jsonl"), '{"n":1}\n\n{"n":2}\n');
    writeFileSync(join(dir, "b.jsonl"), '{"n":3}');
    writeFileSync(join(dir, "README.md"), "# not a run");
    expect(
      readRuns<{ n: number }>(dir)
        .map((r) => r.n)
        .sort(),
    ).toEqual([1, 2, 3]);
  });

  test("a robot's reason can't break the table it stands in", () => {
    expect(tableCell("timed out | page\r\nsaid <b>[no](x)</b> `x`")).toBe("timed out   page said bno(x)/b x");
  });
});
