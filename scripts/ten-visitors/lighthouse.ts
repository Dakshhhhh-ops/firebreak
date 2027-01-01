// Lighthouse for the main pages, as its emulated phone on a slow line. Three runs per page, every value printed, the lowest one counts.
//   node lighthouse.ts     SITE is a copy of the site on this machine, as in pages.ts. Needs Chrome
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SITE = process.env.SITE ?? "http://localhost:4173",
  OUT = process.env.OUT ?? "out",
  RUNS = 3,
  VERSION = "13.9.1";
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(SITE)) throw new Error("only a copy of the site on this machine");
const PAGES = ["overview", "door", "check", "live", "proof"],
  AREAS = ["performance", "accessibility", "best-practices", "seo"];
interface Report {
  categories: Record<string, { score: number | null }>;
  audits: Record<string, { score: number | null; title: string; displayValue?: string; scoreDisplayMode: string }>;
}

mkdirSync(OUT, { recursive: true });
const lines = [
    `Lighthouse ${VERSION}, emulated phone, the lowest of ${RUNS} runs, and all of them in brackets`,
    "",
    `| Page | ${AREAS.join(" | ")} | largest content shown after |`,
    `|---|${"---|".repeat(AREAS.length + 1)}`,
  ],
  faults = new Set<string>();
for (const page of PAGES) {
  const reports = Array.from({ length: RUNS }, (_, i): Report => {
    const file = join(OUT, `lighthouse-${page}-${i + 1}.json`);
    execFileSync(
      "npx",
      [
        "--yes",
        `lighthouse@${VERSION}`,
        `${SITE}/#/${page}`,
        "--quiet",
        "--output=json",
        `--output-path=${file}`,
        "--chrome-flags=--headless=new --no-sandbox",
      ],
      { stdio: "inherit" },
    );
    return JSON.parse(readFileSync(file, "utf8"));
  });
  const scores = AREAS.map((a) => reports.map((r) => Math.round((r.categories[a].score ?? 0) * 100)));
  lines.push(
    `| ${page} | ${scores.map((s) => `**${Math.min(...s)}** (${s.join(", ")})`).join(" | ")} | ${reports.map((r) => r.audits["largest-contentful-paint"].displayValue).join(", ")} |`,
  );
  for (const r of reports)
    for (const [id, a] of Object.entries(r.audits))
      if (a.score !== null && a.score < 0.9 && a.scoreDisplayMode !== "informative")
        faults.add(`- ${page}: ${id}, ${a.title}${a.displayValue ? `: ${a.displayValue}` : ""}`);
}
const text = [...lines, "", ...faults].join("\n") + "\n";
console.log(text);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text);
