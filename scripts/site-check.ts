// The site check: every hour a robot opens the site that is online as a brand-new visitor (new browser, nothing cached), presses "Play it all for me" on #/rob and waits for the end.
// It passes only if the page says "$0 stolen" for the sudden lie and both honest loans were lent. One line per run, also a failed one, goes to site-check.jsonl on the branch site-check.
//   node scripts/site-check.ts visit --out <file.jsonl>      one visit, one line. Ends with code 1 if it did not pass
// The time is the visitor's, from the press to the end. A visitor who left in the middle of a run can leave a false price behind, and then the next run waits for it: that time is counted too.
// Needs no key: the site makes throwaway keys, as for every visitor. The job is .github/workflows/site-check.yml. Driver: scripts/ten-visitors.
import { writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { AGAIN, CHECKPOINT, open, SITE, sleep, stopped, VISITORS, words } from "./ten-visitors/visitors.ts";
import type { SiteCheck } from "../packages/web/src/lib/site-check.ts";

/** Milliseconds for the whole visit. Play it all takes 90 seconds at most for each lie, then the page is over. */
const LIMIT = 200_000;

async function visit(): Promise<SiteCheck> {
  const log = { console: [] as string[], failed: [] as string[] },
    start = Date.now();
  const r: SiteCheck = {
    at: new Date(start).toISOString(),
    commit: null,
    site: "unknown",
    pass: false,
    seconds: 0,
    answer: null,
    why: "",
    job: process.env.JOB ?? null,
  };
  const { browser, page } = await open(VISITORS[0], log);
  let met = false,
    at = 0;
  page.on("response", (res) => {
    if (stopped(res)) {
      met = true;
      void browser.close();
    }
  });
  const limit = setTimeout(() => void browser.close(), LIMIT);
  try {
    // "?us": the page marks these attempts as ours, so the wall of thieves doesn't count them.
    await page.goto(`${SITE}/?us#/rob`);
    const play = page.getByRole("button", { name: /^Play it all for me$/ });
    await play.waitFor({ timeout: 60_000 });
    r.commit = await page
      .locator("meta[name=commit]")
      .getAttribute("content", { timeout: 1_000 })
      .then(
        (c) => (c && /^[0-9a-f]{40}$/.test(c) ? c : null),
        () => null,
      );
    r.site = await page.evaluate(
      () =>
        document.querySelector<HTMLScriptElement>('script[src*="assets/index-"]')?.src.split("/").pop() ?? "unknown",
    );
    at = Date.now();
    await play.click();
    const box = page.locator(".answer-box").first();
    await box.waitFor({ timeout: 180_000 });
    r.answer = Math.round((Date.now() - at) / 100) / 10;
    // The honest loans come after the answer. The button "Do it again" is back when the page is done.
    await page.getByRole("button", { name: AGAIN }).first().waitFor({ timeout: 180_000 });
    r.seconds = Math.round((Date.now() - at) / 100) / 10;
    const verdict = (await box.innerText()).replace(/\s+/g, " ").trim();
    // The sudden lie's own table is the first one after the answer box.
    const honest = (
      await page.locator(".answer-box ~ table.duel").first().locator("tbody tr").last().locator("td").allInnerTexts()
    ).map((t) => t.replace(/\s+/g, " ").trim());
    const zero = verdict.includes("$0 stolen"),
      paid = honest.length === 2 && honest.every((t) => /Honest loan of .*: Lent\b/.test(t));
    r.pass = zero && paid;
    if (!r.pass) {
      const said = (
        await page
          .locator(".answer-box ~ p.said")
          .first()
          .innerText()
          .catch(() => "")
      ).trim();
      r.why = [
        !zero && `the verdict did not say $0 stolen: "${verdict.slice(0, 200)}"`,
        !paid && `the honest loans were not both lent: ${honest.join(" / ") || "none shown"}`,
        said && `the page said: ${said.slice(0, 200)}`,
      ]
        .filter(Boolean)
        .join("; ");
    }
  } catch (e) {
    r.why = met ? CHECKPOINT : Date.now() - start >= LIMIT - 1_000 ? `no end within ${LIMIT / 1000} seconds` : words(e);
    // From the press if there was one, else from the start of the visit.
    r.seconds = Math.round((Date.now() - (at || start)) / 100) / 10;
  }
  clearTimeout(limit);
  await Promise.race([browser.close(), sleep(10_000)]);
  if (!r.pass) for (const line of [...log.console, ...log.failed].slice(-30)) console.log(line);
  return r;
}

const {
  values: o,
  positionals: [phase],
} = parseArgs({ allowPositionals: true, options: { out: { type: "string" } } });
if (phase === "visit" && o.out) {
  const r = await visit();
  writeFileSync(o.out, JSON.stringify(r) + "\n");
  console.log(r);
  process.exit(r.pass ? 0 : 1);
} else throw new Error("usage: site-check.ts visit --out <file>");
