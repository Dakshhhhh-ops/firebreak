import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { big, load, running } from "./ForwardTest";

// Made up, in the shape scripts/forward-score.ts writes.
const s = {
  made_at_utc: "2026-12-28T05:32:10Z",
  void_because_changed: [] as string[],
  status: "running",
  end_utc: "2026-12-29T16:00:00Z",
  rounds: { possible: 1320, live: 1302, late: 10, missing: 8, live_pct: 98.6, bar_pct: 95, bar_met: true },
  alarms: [] as { asset: string }[],
};
const html = (x: object = {}, now = "2026-12-28T05:40:00Z") =>
  renderToStaticMarkup(running({ ...s, ...x }, Date.parse(now)));
afterEach(() => {
  vi.unstubAllGlobals();
});

test("says how many rounds are live, how many alarms there were and when it was counted", () => {
  const h = html();
  expect(h).toContain("Live test running until 29 Dec 2026, 16:00 UTC.");
  expect(h).toContain("1,302 of 1,320 price rounds live");
  expect(h).toContain("98.6%, at or above our bar of 95%");
  expect(h).toContain("raised 0 alarms.");
  expect(h).toContain("Updated 28 Dec 2026, 05:32 UTC.");
});

test("says it when the test goes badly", () => {
  expect(html({ rounds: { ...s.rounds, live: 1200, live_pct: 90.9, bar_met: false } })).toContain(
    "90.9%, below our bar of 95%",
  );
  expect(html({ alarms: [{ asset: "USDGLO" }, { asset: "USDGLO" }] })).toContain(
    "raised 2 alarms (USDGLO), counted as false.",
  );
  expect(html({ void_because_changed: ["eval/thresholds.json"] })).toContain(
    "Live test void, because eval/thresholds.json changed.",
  );
  expect(html({}, "2026-12-28T06:40:00Z")).toContain("more than an hour ago");
  expect(html({ status: "ended" }, "2027-01-05T00:00:00Z")).not.toContain("hour ago");
});

test("falls back to a plain sentence", async () => {
  for (const body of [
    "404: Not Found",
    "{}",
    JSON.stringify({ ...s, rounds: { ...s.rounds, possible: 0, live: 0 } }),
  ]) {
    vi.stubGlobal("fetch", async () => new Response(body));
    expect(renderToStaticMarkup(await load())).toContain("can&#x27;t be read right now");
  }
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("offline");
  });
  expect(renderToStaticMarkup(await load())).toContain("can&#x27;t be read right now");
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(s)));
  expect(renderToStaticMarkup(await load())).toContain("1,302 of 1,320");
});

test("the two big numbers of the live page: every alarm counts against the rule, and a void or empty test shows none", () => {
  const at = (x: object = {}) =>
    renderToStaticMarkup(big({ ...s, prices: { live: { judged: 2629 } }, ...x }))
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ");
  expect(at()).toMatch(/2,629 real prices judged live .*28 Dec 2026, 05:32 UTC 0 false alarms/);
  expect(at({ alarms: [{ asset: "USDGLO" }] })).toContain(" 1 false alarm ");
  expect(
    at({ prices: undefined }) + at({ prices: { live: { judged: 0 } } }) + at({ void_because_changed: ["x"] }),
  ).toBe("");
});
