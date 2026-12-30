import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { committed, isSecond, ist, istDate, type Newest, watch } from "../lib/watch";
import { WatchView } from "./Watch";
import { SecondLineView, WatchLineView } from "./WatchLine";

test("the page shows every count, every refused round, and the newest run", () => {
  const w = watch(),
    html = renderToStaticMarkup(
      <WatchView w={w} newest={{ newest_round: "2026-12-30 01:40:00 UTC", rounds: 89179, false_refusals: 11 }} />,
    );
  for (const r of w.every_round!.refusals) expect(html).toContain(`${r.at} UTC, ${r.asset}, ${r.off_pct}%`);
  expect(html).toContain("89,179 rounds per asset");
  expect(html).toContain(`${w.both_feeds!.alarms} alarm`);
  expect(html).toContain("real mainnet data, read-only");
  expect(html).not.toMatch(/Fixed v2|BLNT|YieldBlox/);
  expect(renderToStaticMarkup(<WatchView w={w} newest={null} />)).toContain("could not be read");
});

test("the start page's line counts from the data, with the last round's age worked out now", () => {
  const n = committed()!,
    line = (x: Newest, copy = false) =>
      renderToStaticMarkup(
        <WatchLineView n={x} from="2026-02-21" now={Date.parse("2026-12-30T01:45:00Z")} copy={copy} />,
      );
  expect(n.rounds).toBe(watch().every_round!.by_asset.XLM.rounds);
  const live = line({ newest_round: "2026-12-30 01:40:00 UTC", rounds: 89179, false_refusals: 0 });
  expect(live).toContain("89,179 rounds");
  expect(live).toContain("Last round 5 minutes ago");
  expect(live).toContain("0 false alarms");
  expect(live).toContain('href="#/watch"');
  expect(line({ ...n, false_refusals: 11 }, true)).toContain("11 refused rounds, every one counted as a false alarm");
});

test("the second forward test: its live count, its start in IST, the first test's end and the gap between", () => {
  const w = watch(),
    t = w.second_both_feeds!,
    s = {
      start_utc: t.from,
      status: "running",
      rounds: { possible: 40, live: 38, late: 1, missing: 1 },
      prices: { live: { judged: 400, trips: 0 } },
      alarms: [],
      newest_round_utc: "2026-12-30T09:40Z",
    },
    now = Date.parse("2026-12-30T09:50:00Z"),
    line = renderToStaticMarkup(<SecondLineView s={s} now={now} firstEnded={w.both_feeds!.until} />),
    page = renderToStaticMarkup(<WatchView w={w} newest={null} second={s} now={now} />);
  expect(t.from_ist).toMatch(/^\d+ \w+ \d\d:\d\d IST$/);
  for (const html of [line, page]) {
    expect(html).toContain(`since ${t.from_ist}`);
    expect(html).toContain("10 minutes ago");
    expect(html).toContain("0 alarms");
    expect(html).toContain("eval/forward/RESULT.md");
  }
  expect(line).toContain("39 of 40 rounds");
  expect(line).toContain(`ended on ${istDate(w.both_feeds!.until)}`);
  expect(page).toContain("38 written down live, 1 late, 1 missing");
  expect(page).toContain(`ended on ${ist(t.not_recorded!.from)}`);
  expect(page).toContain(`until ${ist(t.not_recorded!.to)} nobody recorded`);
  expect(isSecond(s)).toBe(true);
  expect(isSecond({ ...s, alarms: 0 })).toBe(false);
  expect(renderToStaticMarkup(<WatchView w={w} newest={null} second={null} />)).toContain("could not be read just now");
});
