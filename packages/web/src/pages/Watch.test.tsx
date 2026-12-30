import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { committed, type Newest, watch } from "../lib/watch";
import { WatchView } from "./Watch";
import { WatchLineView } from "./WatchLine";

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
