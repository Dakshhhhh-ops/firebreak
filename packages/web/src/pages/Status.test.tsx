import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { allowFor, cronEvery, lastRuns, lightOf, PARTS, RateLimited, WORKFLOWS, workflowRow } from "../lib/status";
import { StatusBoard, summary } from "./Status";

const MIN = 60_000,
  HOUR = 60 * MIN,
  NOW = Date.parse("2026-12-31T10:00:00Z");

test("the interval of every schedule in our workflow files, the longest wait between two runs", () => {
  expect(cronEvery("*/5 * * * *")).toBe(5 * MIN);
  expect(cronEvery("22 * * * *")).toBe(HOUR);
  expect(cronEvery("7,37 * * * *")).toBe(30 * MIN);
  expect(cronEvery("17 */2 * * *")).toBe(2 * HOUR);
  expect(cronEvery("17 6 * * *")).toBe(24 * HOUR);
  expect(cronEvery("17 5 * * 1")).toBe(7 * 24 * HOUR);
  expect(cronEvery("0 9-17 * * *")).toBe(16 * HOUR);
  // Every schedule the build found in .github/workflows can be read.
  for (const c of Object.values(PARTS.crons).flat()) expect(cronEvery(c)).toBeGreaterThan(0);
  expect(PARTS.crons["site-check.yml"]).toEqual(["22 * * * *"]);
  expect(allowFor(5 * MIN)).toBe(65 * MIN);
  expect(allowFor(24 * HOUR)).toBe(48 * HOUR);
});

test("green only if passed and on time; amber if late or unknown; red if failed, however recent", () => {
  expect(lightOf(true, NOW - 30 * MIN, HOUR, NOW)).toBe("green");
  expect(lightOf(true, NOW - 2 * HOUR, HOUR, NOW)).toBe("amber");
  expect(lightOf(true, NOW - 400 * 24 * HOUR, null, NOW)).toBe("green");
  expect(lightOf(false, NOW - MIN, HOUR, NOW)).toBe("red");
  expect(lightOf(null, NOW - MIN, HOUR, NOW)).toBe("amber");
  expect(lightOf(true, null, HOUR, NOW)).toBe("amber");
});

const run = (conclusion: string, ago: number, head_branch = "main") => ({
  conclusion,
  updated_at: new Date(NOW - ago).toISOString(),
  html_url: "https://github.com/Dakshhhhh-ops/firebreak/actions/runs/1",
  head_branch,
  event: "schedule",
});
const site = WORKFLOWS.find((w) => w.file === "site-check.yml")!,
  ci = WORKFLOWS.find((w) => w.file === "ci.yml")!;

test("a workflow's row: its schedule from its file, its last run, its link", () => {
  const late = workflowRow(site, run("success", 7 * HOUR), PARTS.crons["site-check.yml"], NOW);
  expect(late).toMatchObject({ light: "amber", said: "Passed", allow: 2 * HOUR });
  expect(workflowRow(site, run("success", 50 * MIN), PARTS.crons["site-check.yml"], NOW).light).toBe("green");
  expect(workflowRow(site, run("failure", MIN), PARTS.crons["site-check.yml"], NOW)).toMatchObject({
    light: "red",
    said: "Failed",
  });
  expect(workflowRow(ci, run("success", 30 * 24 * HOUR), [], NOW)).toMatchObject({ light: "green", allow: null });
  expect(workflowRow(ci, run("cancelled", MIN, "rehearsal"), [], NOW)).toMatchObject({
    light: "amber",
    said: "Ended: cancelled on the branch rehearsal",
  });
  expect(workflowRow(ci, null, [], NOW)).toMatchObject({ light: "amber", href: null });
});

test("one read of main's runs, one more only for a workflow not in it, kept ten minutes; GitHub's limit is told apart, and then the saved answer is shown", async () => {
  const kept = new Map<string, string>(),
    store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) };
  const asked: string[] = [];
  const onMain = WORKFLOWS.filter((w) => w.file !== "evidence-rehearsal.yml").map((w) => ({
    ...run("success", MIN),
    path: `.github/workflows/${w.file}`,
  }));
  const ok = (async (url: string) => {
    asked.push(url);
    return new Response(
      JSON.stringify({ workflow_runs: url.includes("/workflows/") ? [run("success", HOUR, "rehearsal")] : onMain }),
    );
  }) as typeof fetch;
  const got = await lastRuns(ok, store, NOW);
  expect(asked).toHaveLength(2);
  expect(asked[1]).toContain("/workflows/evidence-rehearsal.yml/runs?per_page=1&status=completed");
  expect(asked[1]).not.toContain("branch=main");
  expect(got.runs["evidence-rehearsal.yml"]?.head_branch).toBe("rehearsal");
  expect(got.runs["ci.yml"]?.path).toBe(".github/workflows/ci.yml");
  expect((await lastRuns(ok, store, NOW + 9 * MIN)).at).toBe(NOW);
  expect(asked).toHaveLength(2);
  await lastRuns(ok, store, NOW + 11 * MIN);
  expect(asked).toHaveLength(4);
  const limited = (async () =>
    new Response("{}", {
      status: 403,
      headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1798713600" },
    })) as typeof fetch;
  const e = await lastRuns(limited, null, NOW).catch((x) => x);
  expect(e).toBeInstanceOf(RateLimited);
  expect(e).toMatchObject({ reset: 1798713600 });
  // Over the limit, the last answer this browser saved comes back, however old.
  expect((await lastRuns(limited, store, NOW + 60 * MIN)).at).toBe(NOW + 11 * MIN);
});

test("the board: one row per part, the summary counts only green, every row links its evidence", () => {
  const rows = [
    workflowRow(site, run("success", 50 * MIN), PARTS.crons["site-check.yml"], NOW),
    workflowRow(site, run("success", 7 * HOUR), PARTS.crons["site-check.yml"], NOW),
    workflowRow(ci, run("failure", MIN), [], NOW),
  ];
  const board = { rows, read: [NOW - 3 * MIN, NOW - MIN, NOW], limited: null };
  expect(summary(board, NOW)).toBe(
    `1/3 parts working; late: ${site.part}, last run 7 hours ago; failed: ${ci.part}, last run 60 seconds ago; checked 3 minutes ago`,
  );
  const all = { ...board, rows: [rows[0]], read: [NOW - 3 * MIN] };
  expect(summary(all, NOW)).toBe("1/1 parts working; checked 3 minutes ago");
  expect(summary({ ...board, rows: [rows[0], null, null] }, NOW)).toBe("Reading 3 parts: 1 done…");
  const html = renderToStaticMarkup(<StatusBoard board={board} now={NOW} />);
  expect(html.match(/<tr class="light-/g)).toHaveLength(3);
  expect(html).toContain("Working");
  expect(html).toContain("Failed");
  expect(html).toContain("7 hours ago");
  expect(html.match(/actions\/runs\/1/g)).toHaveLength(3);
  const limited = renderToStaticMarkup(
    <StatusBoard board={{ ...board, limited: new RateLimited(1798713600) }} now={NOW} />,
  );
  expect(limited).toContain("hourly limit for your address is used up, try again after");
});
