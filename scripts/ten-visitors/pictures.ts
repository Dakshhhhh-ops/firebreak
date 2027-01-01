// Pictures of pages of a copy of the site, for a person to look at: node pictures.ts overview rob ...
import { join } from "node:path";
import { chromium } from "playwright";

const SITE = process.env.SITE ?? "http://localhost:4173",
  OUT = process.env.OUT ?? "out";
const browser = await chromium.launch();
for (const width of [1440, 360]) {
  const page = await browser.newPage({
    viewport: { width, height: width === 360 ? 780 : 900 },
    reducedMotion: "reduce",
  });
  for (const name of process.argv.slice(2)) {
    await page.goto(`${SITE}/#/${name}`);
    await page.locator("main h1").waitFor();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(1500); // the page after the first is loaded in place
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
    if (name !== "rob") continue;
    // The page after a result. Without a network it shows the run that we recorded, so this sends nothing.
    await page.route(
      (url) => url.origin !== SITE,
      (r) => r.abort(),
    );
    await page.getByRole("button", { name: "Try to steal" }).click();
    await page.getByText("as we ran it with this page").waitFor({ timeout: 90_000 });
    await page.screenshot({ path: join(OUT, `rob-result-${width}.png`), fullPage: true });
    await page.unrouteAll();
  }
  await page.close();
}
await browser.close();
