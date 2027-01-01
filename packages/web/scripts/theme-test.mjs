// Run against the production build. Keep network and wallet actions offline.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const base = server.resolvedUrls.local[0];
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  const page = await browser.newPage({ reducedMotion: "reduce", viewport: { width: 360, height: 800 } });
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", r => r.request().url().startsWith(base) ? r.continue() : r.abort());
  await page.goto(base);
  const menu = page.locator(".site-nav button");
  await menu.click();
  const hashes = links => links.map(a => a.hash);
  const routes = await page.locator("#all-pages a").evaluateAll(hashes);
  assert.deepEqual(routes, ["#/overview", "#/run", "#/price", "#/proof", "#/limits", "#/archive"]);
  await page.keyboard.press("Escape");
  // The archive has a link to every other page of the site.
  await page.goto(base + "#/archive");
  await page.locator("main .more a").first().waitFor();
  const archived = await page.locator("main .more a").evaluateAll(hashes);
  // The routes are in App.tsx, and the experiment pages in experiments/routes.tsx.
  const read = f => readFile(new URL(`../src/${f}`, import.meta.url), "utf8");
  const app = (await read("App.tsx")) + (await read("experiments/routes.tsx"));
  const all = [...app.matchAll(/^ {2,4}(\w+): \{\s*name: /gm)].map(([, name]) => "#/" + name);
  assert.deepEqual([...routes, ...archived].sort(), all.sort());
  routes.push(...archived);
  // Safari doesn't focus a button that is clicked. Escape has to close the menu there too.
  await menu.evaluate(b => b.addEventListener("mousedown", e => e.preventDefault()));

  for (const width of [360, 768, 961, 1366]) {
    await page.setViewportSize({ width, height: 800 });
    await page.evaluate(() => document.activeElement.blur());
    const narrow = width <= 960;
    assert.equal(await menu.isVisible(), narrow, width + " the menu button is for narrow windows only");
    if (narrow) {
      await menu.click();
      assert.equal(await menu.getAttribute("aria-expanded"), "true", width + " the menu opens");
      await page.keyboard.press("Escape");
      assert.equal(await menu.getAttribute("aria-expanded"), "false", width + " Escape closes the menu");
    }
    for (const hash of routes) {
      const where = width + " " + hash;
      if (archived.includes(hash)) {
        await page.goto(base + "#/archive");
        await page.waitForFunction(() => document.title.startsWith("Archive"));
      }
      const before = await page.title(), from = new URL(page.url()).hash || "#/overview";
      const link = page.locator('.mast a[href="' + hash + '"]:visible').last();
      if (archived.includes(hash)) await page.locator('main .more a[href="' + hash + '"]').click();
      else {
        if (!await link.isVisible()) await menu.click();
        await link.click();
      }
      await page.waitForURL(base + hash);
      // The address changes first. The title changes once the page before has gone.
      if (hash !== from) await page.waitForFunction(title => document.title !== title, before);
      await page.locator("main h1").waitFor();
      await page.evaluate(() => document.fonts.ready);
      assert.equal(await menu.getAttribute("aria-expanded"), "false", where);
      const layout = await page.evaluate(() => {
        const style = selector => getComputedStyle(document.querySelector(selector));
        return {
          scheme: style("html").colorScheme,
          background: style("body").backgroundColor,
          nav: style(".mast").backgroundColor,
          heading: style("main h1").fontFamily,
          brand: style(".wordmark").fontFamily,
          overflow: document.documentElement.scrollWidth > innerWidth,
        };
      });
      assert.equal(layout.scheme, "dark", where);
      assert.equal(layout.background, layout.nav, where);
      assert.equal(layout.heading, layout.brand, where);
      assert.equal(layout.overflow, false, where);
      if (hash !== "#/overview" && hash !== "#/story" && hash !== "#/stop" && hash !== "#/door" && hash !== "#/proof" && hash !== "#/check") {
        assert.equal(await page.locator(".page-head .kicker").count(), 1, where);
        const orbit = page.locator(".page-head .instrument .satellite");
        assert.equal(await orbit.evaluate(el => getComputedStyle(el).animationName), "none", where);
      }
      if (hash === "#/proof") {
        // The button is on the first screen, and so is the first claim.
        for (const what of [".tool-copy button.primary", ".board li"]) assert(await page.locator(what).first().evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), where + " " + what);
      }
      if (hash === "#/door") {
        // The answer to the picked loan is on the first screen, and the arrow keys go through all four.
        const picked = page.locator(".sends input:checked"), answer = page.locator(".end[role=status]");
        assert(await answer.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight), where);
        assert.equal(await page.locator(".sends label").first().evaluate(el => getComputedStyle(el).transitionDuration), "0s", where);
        await picked.focus();
        const answers = [];
        for (let i = 0; i < 4; i++) {
          await page.keyboard.press("ArrowRight");
          assert(await picked.evaluate(el => el === document.activeElement), where);
          answers.push(await answer.innerText());
        }
        for (const [i, says] of ["pays the thief", "The loan stands", "never opened", "whole transaction failed"].entries()) assert(answers[i].includes(says), where + ": " + answers[i]);
      }
      if (hash === "#/resilience") {
        const rows = await page.locator(".lab-modes button").evaluateAll(buttons => buttons.map(b => b.offsetTop));
        assert.equal(new Set(rows).size, 1, where);
      }
      if (hash === "#/check") {
        await page.getByRole("button", { name: "Review trial plan" }).click();
        const saving = page.waitForEvent("download");
        await page.getByRole("button", { name: "Download trial plan" }).click();
        const file = await saving;
        assert.equal(file.suggestedFilename(), "firebreak-pilot.json");
        const plan = JSON.parse(await readFile(await file.path(), "utf8"));
        assert.equal(plan.mode, "offline-review");
        assert(plan.assets.length > 0 && plan.assets.every(a => a.hourly === null));
        await page.getByRole("button", { name: "Hide trial plan" }).click();
      }
      if (hash === "#/policy") {
        const selects = page.locator(".controls select");
        await selects.first().waitFor();
        assert(await selects.evaluateAll(fields => fields.every(el => el.clientWidth >= 220)), where);
        await selects.last().selectOption("4");
        await page.getByRole("button", { name: "Back to our thresholds" }).click();
      }
    }
    console.log(routes.length + " routes passed navigation, theme and layout checks at " + width);
  }
  assert.deepEqual(errors, []);

  // After a new version the old page files give 404. The site loads itself again once, never for ever, and never while a run of the visitor goes on.
  const visit = async (missing, running) => {
    const p = await (await browser.newContext({ viewport: { width: 360, height: 740 } })).newPage();
    let loads = 0, asked = 0;
    // The test network doesn't answer at all, so a run that has started stays open.
    await p.route("**/*", r => r.request().url().startsWith(base) ? r.continue() : undefined);
    await p.route(/\/assets\/Proof-[^/]*\.js$/, r => ++asked > missing ? r.continue() : r.fulfill({ status: 404 }));
    p.on("load", () => loads++);
    await p.goto(base + (running ? "#/rob" : ""));
    if (running) await p.getByRole("button", { name: "Try to steal", exact: true }).click();
    await p.evaluate(() => { location.hash = "#/proof"; });
    return { p, loads: () => loads, heading: text => p.getByRole("heading", { level: 1, name: text }).waitFor() };
  };
  const once = await visit(1);
  await once.heading("Don't take our word for it");
  assert.equal(once.loads(), 2);
  assert.equal(new URL(once.p.url()).hash, "#/proof");
  const never = await visit(Infinity);
  await never.heading("This page didn't load");
  await never.p.waitForTimeout(3000);
  assert.equal(never.loads(), 2);
  const run = await visit(1, true);
  await run.heading("This page didn't load");
  assert.equal(run.loads(), 1);
  await run.p.getByRole("link", { name: "Go back to it" }).click();
  await run.p.getByRole("button", { name: "Running…" }).waitFor();
  assert.equal(run.loads(), 1);
  console.log("A page file that is gone: loads the site again once, no loop, and a run is not lost");
} finally {
  await browser?.close();
  server.httpServer.close();
}
