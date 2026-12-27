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
    await page.getByRole("button", { name: "Historical replay" }).click();
    await page.getByText("Tie the first loan").click();
    assert.equal(await page.locator(".lab tbody tr").first().locator("td").last().textContent(), "Borrowed");
    await page.locator(".lab select").first().selectOption("accepted_round");
    await page.getByText("Tie the first loan").click();
    assert.equal(await page.getByLabel("Response delay").getAttribute("aria-valuetext"), "23 seconds");
    await page.locator(".lab select").last().selectOption("USTRY");
    assert.equal(await page.locator(".lab").last().locator("tbody tr").count(), 1);
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "history at " + width);
    await page.getByRole("button", { name: "Local failover" }).click();
    await page.getByText("20 failover cycles passed").waitFor();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "failover at " + width);
    await page.getByRole("button", { name: "Simulation" }).click();
    console.log("Historical replay, asset filter and local performance at " + width);
    if (width < 961) await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("navigation").locator("a[href='#/risk']:visible").click();
    await page.locator(".risk-bars").waitFor();
    assert.equal(await page.locator(".risk-bars button").count(), 6);
    assert.equal(await page.locator(".risk tbody tr").count(), 3);
    const baseline = await page.locator(".risk-summary").textContent();
    await page.locator(".risk-bars button").first().click();
    assert.equal(await page.locator(".risk select").inputValue(), "10");
    await page.getByLabel("Minimum bids").press("End");
    await page.getByLabel("Maximum spread").press("Home");
    await page.locator(".risk summary").click();
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "risk at " + width);
    const [file] = await Promise.all([page.waitForEvent("download"), page.getByText("Download recorded evidence").click()]);
    assert.equal(file.suggestedFilename(), "risk-snapshot.json");
    await page.getByText("Reset limits").click();
    assert.equal(await page.locator(".risk-summary").textContent(), baseline);
    if (width < 961) await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("navigation").locator("a[href='#/resilience']:visible").click();
    await selector.waitFor();
    console.log("Risk controls, source data and download passed at " + width);
  }
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  server.httpServer.close();
}
