// The ladder on the page "Try to steal", in a real browser against the real test network: every live rung shows lock v3's answer, with its number,
// as deployments/testnet-ladder.json says it was checked, and in how long. Three runs at each width.
//   npm run build, then: node scripts/ladder-test.mjs [address of a running site]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
import { preview } from "vite";

const record = JSON.parse(readFileSync(new URL("../../../deployments/testnet-ladder.json", import.meta.url), "utf8"));
const WHY = ["", "NoRule", "Abnormal", "CannotJudge", "NoSecondSource", "PoolPriceDiffers", "EngineFailed"];
const LOCK = { 2: "OverCeiling", 8: "NotCovered" };
/** What the page has to show for a checked answer of the record. */
const shown = ({ answer }) => (answer === "Done" ? ["Done", null] : answer.startsWith("Refused: ") ? [`Refused(${answer.slice(9)})`, WHY.indexOf(answer.slice(9))] : [LOCK[answer.slice(10)], Number(answer.slice(10))]);

const [address] = process.argv.slice(2), server = address ? null : await preview({ preview: { host: "127.0.0.1", port: 0 } }), base = address ?? server.resolvedUrls.local[0];
const browser = await chromium.launch(), times = {};
for (const [width, height] of [[1440, 900], [390, 844]]) {
  times[width] = [];
  for (let run = 1; run <= 3; run++) {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on("pageerror", (e) => { throw e; });
    const start = Date.now();
    await page.goto(`${base}#/rob`);
    await page.waitForSelector(".ladder [data-rung]");
    await page.waitForFunction(() => { const t = document.querySelector(".ladder").textContent; return !t.includes("asking…") && !t.includes("Asking the test network") || t.includes("didn't answer"); }, null, { timeout: 60_000 });
    const wall = Date.now() - start, text = await page.locator(".ladder").innerText();
    assert(!text.includes("didn't answer"), `${width}px, run ${run}: ${text.slice(0, 300)}`);
    for (const r of record.rungs) {
      const [name, code] = shown(r.checked), li = page.locator(`[data-rung="${r.key}"]`);
      assert.equal(await li.locator(".said strong").first().innerText(), name, `${width}px, ${r.key}`);
      if (code !== null) assert.equal(await li.locator(".said code").first().innerText(), `#${code}`, `${width}px, ${r.key}`);
      assert.match(await li.locator(".said .muted").first().innerText(), /from lock v3/);
      assert.match(await li.innerText(), /live, simulated now/);
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width, `${width}px: the page is wider than the screen`);
    const said = Number(/all rungs in ([\d.]+) s/.exec(text)[1]);
    times[width].push({ run, rungs_s: said, page_s: wall / 1000 });
    console.log(`${width}px run ${run}: all rungs answered in ${said} s (the page's own count), ${(wall / 1000).toFixed(1)} s from opening the page`);
    await page.close();
  }
}
await browser.close();
await server?.close();
const worst = Math.max(...Object.values(times).flat().map((t) => t.page_s));
console.log(JSON.stringify(times));
assert(worst < 10, `the slowest run took ${worst} s`);
