// Local production build only. No wallet and no access to external services.
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  const base = server.resolvedUrls.local[0];
  await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(base + "#/resilience");
  const selector = page.locator(".lab select");
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 810 });
    for (const preset of ["storm", "false", "repeat", "outage", "crash", "watcher", "congestion", "neighbour", "interrupt", "race"]) {
      await selector.selectOption(preset);
      assert.equal(await page.locator(".lab-track span").count(), 19);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), preset + " at " + width);
      if (preset === "repeat") await page.getByText("Review requested.", { exact: true }).waitFor();
      if (preset === "race") {
        await page.getByText("Loan blocked.", { exact: true }).waitFor();
        await page.getByLabel("Base response time").press("End");
        await page.getByText("Loan allowed.", { exact: true }).waitFor();
      }
    }
    await page.getByText("Reset simulation").click();
    assert.equal(await selector.inputValue(), "storm");
    console.log("10 presets, timing and reset passed at " + width);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.httpServer.close();
}
