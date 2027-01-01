// The forward test of eval/forward/RULE.md: the recorder's verdict against the Rust recorder's, and the counting rules one by one.
import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import {
  endOf,
  loadPolicy,
  loadRule,
  parseUpdate,
  read,
  sha,
  verdictOf,
  type FeedRound,
  type Rule,
} from "../../../scripts/forward-lib.ts";
import { changedFiles, parseLog, score, type LogFile } from "../../../scripts/forward-score.ts";

const published = loadRule(),
  cfg = loadPolicy(published);

test("gives every verdict the Rust recorder logged, field by field", () => {
  const text = read("eval/live-shadow.jsonl");
  let window: FeedRound[] = [],
    rounds = 0,
    prices = 0,
    tripped = 0;
  for (const l of text
    .slice(0, text.lastIndexOf("\n"))
    .split("\n")
    .map((x) => JSON.parse(x))) {
    if (l.type !== "round") continue;
    window = [l, ...window].slice(0, 20);
    if (!l.verdict) continue; // from before the thresholds were frozen
    const v = verdictOf(window, cfg, published.thresholds.sha256);
    expect(v, `round ${l.ts}`).toEqual(l.verdict);
    (rounds++, (prices += v.judged), (tripped += v.tripped));
  }
  expect(rounds).toBeGreaterThanOrEqual(683);
  expect(prices).toBeGreaterThanOrEqual(17_075);
  expect(tripped).toBeGreaterThanOrEqual(14);
}, 60_000);

test("reads a real mainnet event as the Rust recorder does", () => {
  const event = JSON.parse(
    readFileSync(new URL("../../../crates/watcher/testdata/reflector-update-event.json", import.meta.url), "utf8"),
  );
  const r = parseUpdate(event)!;
  expect([r.feed, r.ledger, r.ts % 300, r.closed_at - r.ts, Object.keys(r.prices).length]).toEqual([
    event.contractId,
    66113027,
    0,
    21,
    25,
  ]);
  expect(r.prices.CBLV4ATSIWU67CFSQU2NVRKINQIKUZ2ODSZBUJTJ43VJVRSBTZYOPNUR).toMatch(/^108\d{12}$/);
  expect(parseUpdate({ ...event, topic: [event.topic[1], event.topic[0], event.topic[2]] })).toBeNull();
});

// Until the test ends nobody may change these files. If this fails, put the file back: a change makes the test void.
test.skipIf(Date.now() / 1000 > endOf(published))("the published rule and the files it names are untouched", () => {
  expect(changedFiles(published)).toEqual([]);
  expect(read("eval/forward/RULE.md")).toContain(published.thresholds.sha256);
});

describe("the counting rules", () => {
  const FEED = "FEED",
    T0 = Date.parse("2027-01-01T00:00:00Z") / 1000;
  const rule: Rule = {
    ...published,
    start_utc: "2027-01-01T00:00:00Z",
    end_utc: "2027-01-01T04:00:00Z",
    feeds: [{ contract: FEED, name: "feed", assets: [{ name: "A", feed_asset: "A" }] }],
  };
  const LATER = T0 + 86_400;
  /** Round `n` counts from the start, so negative ones are history. */
  const line = (n: number, price: number | null = 1000, delay = 10, more = {}) => ({
    type: "round",
    feed: FEED,
    ts: T0 + n * 300,
    ledger: 1000 + n,
    closed_at: T0 + n * 300 + 25,
    tx: `tx${n}`,
    recorded_at: T0 + n * 300 + 25 + delay,
    prices: price === null ? {} : { A: String(price) },
    ...more,
  });
  const log = (lines: object[], name = "github-1-1.jsonl"): LogFile => ({
    name,
    text: lines.map((l) => JSON.stringify(l) + "\n").join(""),
  });
  const range = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
  const history = range(-20, 0).map((n) => line(n));
  const run = (lines: object[], more: LogFile[] = [], now = LATER, r = rule) =>
    score(r, cfg, [log([...history, ...lines]), ...more], now);

  test("a whole quiet test: every round once, history and the end itself not counted", () => {
    const s = run(range(0, 60).map((n) => line(n)));
    expect([
      s.status,
      s.hours,
      s.rounds.possible,
      s.rounds.live,
      s.rounds.late,
      s.rounds.missing,
      s.rounds.live_pct,
      s.rounds.bar_met,
    ]).toEqual(["ended", 4, 48, 48, 0, 0, 100, true]);
    expect([s.prices.live.judged, s.prices.live.trips, s.alarms, s.gaps]).toEqual([48, 0, [], []]);
  });

  test("live ends 300 s after the ledger closed, and a clock may be 60 s wrong", () => {
    const s = run(
      [line(0, 1000, 300), line(1, 1000, 301), line(2, 1000, -60), line(3, 1000, -61)],
      [],
      T0 + 4 * 300 + 1200,
    );
    expect([s.rounds.live, s.rounds.late, s.rounds.missing]).toEqual([2, 2, 0]);
  });

  test("a round counts as live if any recorder had it in time, and only once", () => {
    const s = run(
      [line(0, 1000, 999), line(1), line(2)],
      [log([line(0), line(1)], "live-shadow.jsonl"), log([line(2)], "github-2-1.jsonl")],
      T0 + 3 * 300 + 1200,
    );
    expect([s.rounds.live, s.rounds.late, s.rounds.live_by]).toEqual([3, 0, { github: 2, laptop: 2 }]);
  });

  test("nothing newer than 20 minutes is counted, so a log on its way is not called missing", () => {
    const s = run([line(0)], [], T0 + 300 + 1200);
    expect([s.status, s.rounds.possible, s.rounds.missing]).toEqual(["running", 1, 0]);
  });

  test("each gap has its reason", () => {
    const start = { type: "start", at: T0 - 7000 },
      silent = {
        type: "gap",
        feed: FEED,
        after_ts: T0 + 300,
        before_ts: T0 + 900,
        missing_rounds: 1,
        cause: "feed_published_nothing",
        recorded_at: T0 + 950,
      };
    const s = score(
      rule,
      cfg,
      [
        log([
          start,
          ...history,
          line(0),
          line(1),
          silent,
          line(3),
          { type: "error", at: T0 + 1210, message: "HTTP 503" },
          { type: "ok", at: T0 + 1700 },
          line(4, 1000, 460),
          line(5),
          { type: "stop", at: T0 + 1600 },
        ]),
        log([line(6, 1000, 5000), line(8)], "live-shadow.jsonl"),
      ],
      T0 + 9 * 300 + 1200,
    );
    expect(s.gaps.map((g) => [g.from_utc.slice(11, 16), g.rounds, g.late, g.missing, g.reasons, g.error])).toEqual([
      ["00:10", 1, 0, 1, { feed_published_nothing: 1 }, undefined],
      ["00:20", 1, 1, 0, { recorder_error: 1 }, "HTTP 503"],
      ["00:30", 2, 1, 1, { no_recorder_running: 2 }, undefined],
    ]);
  });

  test("a recorder that ran and still missed the round is not called switched off", () => {
    const s = score(
      rule,
      cfg,
      [
        log([
          { type: "start", at: T0 - 7000 },
          ...history,
          line(0, 1000, 400),
          line(1),
          { type: "stop", at: T0 + 900 },
        ]),
      ],
      T0 + 600 + 1200,
    );
    expect(s.gaps[0].reasons).toEqual({ recorder_error: 1 });
  });

  test("trips within 6 calm rounds are one alarm, after that a new one", () => {
    const bad = new Set([1, 2, 8, 15]); // 5 calm rounds after 2, 6 after 8
    const s = run(
      range(0, 20).map((n) => line(n, bad.has(n) ? 1076 : 1000)),
      [],
      T0 + 20 * 300 + 1200,
    );
    expect(s.prices.live.trips).toBe(4);
    expect(
      s.alarms.map((a) => [
        a.from_utc.slice(11, 16),
        a.to_utc.slice(11, 16),
        a.trips,
        a.price,
        a.median,
        a.distance_pct,
        a.live,
        a.tx,
      ]),
    ).toEqual([
      ["00:05", "00:40", 3, "1076", "1000", 7.6, true, "tx1"],
      ["01:15", "01:15", 1, "1076", "1000", 7.6, true, "tx15"],
    ]);
  });

  test("an alarm goes on across a gap: a round nobody has is neither calm nor a new alarm", () => {
    // Trip, four rounds in no log, trip, then five calm rounds, two more missing, and a trip again.
    const s = run(
      [line(1, 1076), line(6, 1076), ...range(7, 12).map((n) => line(n)), line(14, 1076)],
      [],
      T0 + 15 * 300 + 1200,
    );
    expect(s.alarms.map((a) => [a.from_utc.slice(11, 16), a.to_utc.slice(11, 16), a.trips])).toEqual([
      ["00:05", "01:10", 3],
    ]);
    expect(s.gaps.map((g) => [g.from_utc.slice(11, 16), g.missing])).toEqual([
      ["00:00", 1],
      ["00:10", 4],
      ["01:00", 2],
    ]);
    expect([s.rounds.possible, s.rounds.live, s.rounds.missing]).toEqual([15, 8, 7]);
  });

  test("exactly 7.5% is no trip", () =>
    expect(run([line(0, 1075), line(1, 925)], [], T0 + 600 + 1200).prices.live.trips).toBe(0));

  test("a round that only one recorder has is judged on what it wrote, whoever it was", () => {
    const s = run([line(0), line(2)], [log([line(1, 1076)], "live-shadow.jsonl")], T0 + 900 + 1200);
    expect([
      s.rounds.live,
      s.rounds.live_by,
      s.prices.live.judged,
      s.prices.live.unjudgeable,
      s.alarms.map((a) => a.tx),
    ]).toEqual([3, { github: 2, laptop: 1 }, 3, {}, ["tx1"]]);
  });

  test("different prices from two recorders are no alarm and no all-clear, even if one of them would trip", () => {
    const s = run([line(0), line(1, 2000)], [log([line(1, 1000)], "live-shadow.jsonl")], T0 + 600 + 1200);
    expect([s.rounds.live, s.prices.live.judged, s.prices.live.trips, s.prices.live.unjudgeable, s.alarms]).toEqual([
      2,
      1,
      0,
      { recorders_disagree: 1 },
      [],
    ]);
  });

  test("late rounds are judged, but counted apart", () => {
    const s = run([line(0, 2000, 4000), line(1)], [], T0 + 600 + 1200);
    expect([s.prices.late.trips, s.prices.live.trips, s.prices.live.judged, s.alarms[0].live]).toEqual([
      1,
      0,
      1,
      false,
    ]);
  });

  test("what the rule cannot judge is never counted as quiet", () => {
    const none = run([line(0, null)], [], T0 + 300 + 1200),
      zero = run([line(0, 0)], [], T0 + 300 + 1200);
    const short = score(rule, cfg, [log([...range(-8, 0).map((n) => line(n)), line(0)])], T0 + 300 + 1200);
    const two = run([line(0)], [log([line(0, 1001)], "live-shadow.jsonl")], T0 + 300 + 1200);
    expect(
      [none, zero, short, two].map((s) => [s.rounds.live, s.prices.live.judged, s.prices.live.unjudgeable]),
    ).toEqual([
      [1, 0, { no_price_in_this_round: 1 }],
      [1, 0, { BadData: 1 }],
      [1, 0, { ShortHistory: 1 }],
      [1, 0, { recorders_disagree: 1 }],
    ]);
  });

  test("a logged verdict that this recount does not share is counted", () => {
    const said = (reason: string, tripped: boolean) => ({
      verdict: { not_ok: reason === "Ok" ? {} : { A: { reason, tripped } } },
    });
    const s = run(
      [
        line(0, 1000, 10, said("Ok", false)),
        line(1, 1000, 10, said("Deviation", true)),
        line(2, 2000, 10, said("Deviation", true)),
      ],
      [],
      T0 + 900 + 1200,
    );
    expect(s.recorded_verdicts).toEqual({ compared: 3, different: 1 });
  });

  test("without a start time nothing is counted", () => {
    const s = run([line(0)], [], LATER, { ...rule, start_utc: null });
    expect([s.status, s.rounds.possible, s.rounds.live_pct, s.rounds.bar_met, s.newest_round_utc]).toEqual([
      "not started",
      0,
      0,
      false,
      "2027-01-01T00:00Z",
    ]);
  });

  test("a half-written last line is left out, damage anywhere else stops the count", () => {
    expect(parseLog({ name: "x", text: JSON.stringify(line(0)) + '\n{"type":"rou' }).lines).toHaveLength(1);
    expect(() => parseLog({ name: "x", text: '{"type":"rou\n' + JSON.stringify(line(0)) + "\n" })).toThrow(
      "x line 1 is damaged",
    );
    expect(() => parseLog({ name: "x", text: '{"type":"round","ts":1}\n' })).toThrow("x line 1 is not a round");
  });

  test("reads the log of one pool too, but not its verdicts, which use a second price", () => {
    const [first] = parseLog({
      name: "live-shadow-fixed-v2.1.jsonl",
      text: read("eval/live-shadow-fixed-v2.1.jsonl"),
    }).lines;
    expect([first.by, first.feed, Object.keys(first.prices).sort(), first.verdict]).toEqual([
      "laptop",
      published.feeds[1].contract,
      ["EURC", "USDC", "XLM"],
      undefined,
    ]);
  });
});

test("finds the USDGLO alarm of 22 December in the real log: 14 trips, one alarm, none of it live", () => {
  const rule = { ...published, start_utc: "2026-12-22T10:00:00Z", end_utc: "2026-12-22T13:00:00Z" };
  const s = score(
    rule,
    cfg,
    [{ name: "live-shadow.jsonl", text: read("eval/live-shadow.jsonl") }],
    Date.parse("2026-12-24T00:00:00Z") / 1000,
  );
  expect(s.alarms).toEqual([
    expect.objectContaining({
      asset: "USDGLO",
      from_utc: "2026-12-22T10:15Z",
      to_utc: "2026-12-22T12:00Z",
      trips: 14,
      distance_pct: 8.13,
      live: false,
    }),
  ]);
  expect([s.prices.live.trips, s.prices.late.trips, s.recorded_verdicts.different]).toEqual([0, 14, 0]);
});

test("hashes text with LF line ends, whatever the checkout did", () =>
  expect(sha(read("eval/thresholds.json"))).toBe(published.thresholds.sha256));
