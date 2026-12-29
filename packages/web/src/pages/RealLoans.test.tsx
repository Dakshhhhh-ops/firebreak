import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { load, type LoanLog, RealLoans, shown } from "./RealLoans";

// Made up, in the shape eval/real-loans/log.ts writes.
const t = (allowed: number, refused = 0, couldnt_judge = 0) => ({
  judged: allowed + refused + couldnt_judge,
  allowed,
  refused,
  couldnt_judge,
});
const s: LoanLog = {
  first_round_at: "2026-12-28T12:23:10Z",
  last_round_at: "2026-12-28T18:00:04Z",
  covered_from: "2026-12-21T14:30:00Z",
  covered_until: "2026-12-28T17:59:50Z",
  gaps: [],
  live: { ...t(17, 2, 1), repaid_at_once: t(14) },
  read_back: { ...t(1498), repaid_at_once: t(1408) },
  last_loan: {
    at: "2026-12-28T17:40:00Z",
    pool: "BLNT Fixed",
    asset: "EURC",
    answer: "can't be judged",
    tx: "ab".repeat(32),
  },
};
const html = (x: object = {}, now = "2026-12-28T18:10:00Z") =>
  renderToStaticMarkup(shown({ ...s, ...x }, Date.parse(now))).replace(/<!-- -->/g, "");
afterEach(() => {
  vi.unstubAllGlobals();
});

test("shows both counts, never their sum, the last loan with its link and the last round", () => {
  const h = html();
  expect(h).toContain(
    "20 real loans judged live since 28 Dec 2026, 12:23 UTC: 17 allowed, 2 refused, 1 couldn&#x27;t be judged.",
  );
  expect(h).toContain("14 of the live ones and 1,408 of the others were paid back in the same transaction.");
  expect(h).toContain("1,498");
  expect(h).not.toContain("1,518");
  expect(h).toContain("Last loan: 28 Dec 2026, 17:40 UTC, EURC at BLNT Fixed, couldn&#x27;t be judged <a");
  expect(h).toContain(`href="https://stellar.expert/explorer/public/tx/${"ab".repeat(32)}"`);
  expect(h).toContain("Last round: 28 Dec 2026, 18:00 UTC. The log covers");
});

test("says it when the log is behind, has a gap, or has no new loan yet", () => {
  expect(html({}, "2026-12-28T20:10:00Z")).toContain("more than two hours ago, so this is behind");
  expect(html({ gaps: [{}] })).toMatch(/with <a [^>]+>1 gap<\/a>/);
  expect(html({ live: { ...t(0), repaid_at_once: t(0) } })).toContain(
    "No new loan since we started on 28 Dec 2026, 12:23 UTC.",
  );
});

test("a log that can't be read is said so, and never becomes a zero", async () => {
  const zero = /\b0\b|No new loan/;
  expect(renderToStaticMarkup(<RealLoans />)).toContain("Reading the log…");
  for (const body of [
    "404: Not Found",
    "{}",
    "null",
    JSON.stringify({ ...s, live: {} }),
    JSON.stringify({ ...s, live: { ...s.live, judged: 0 } }),
    JSON.stringify({ ...s, last_round_at: "x" }),
  ]) {
    vi.stubGlobal("fetch", async () => new Response(body));
    const h = renderToStaticMarkup(await load());
    expect(h).toContain("The log can&#x27;t be read right now");
    expect(h).not.toMatch(zero);
  }
  vi.stubGlobal("fetch", async () => {
    throw new TypeError("offline");
  });
  expect(renderToStaticMarkup(await load())).toContain("The log can&#x27;t be read right now");
  vi.stubGlobal("fetch", async () => new Response(JSON.stringify(s)));
  expect(renderToStaticMarkup(await load())).toContain("20 real loans judged live");
});
