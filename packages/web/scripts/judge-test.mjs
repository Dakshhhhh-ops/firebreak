// The judge wallet on #/rob against Stellar's real test network: three presses at each width, each in a fresh browser, timed from the press to the linked answer.
//   npm run build, then: node scripts/judge-test.mjs [address of a running site]
import * as engines from "playwright";
import { preview } from "vite";

const [address] = process.argv.slice(2),
  server = address ? null : await preview({ preview: { host: "127.0.0.1", port: 0 } }),
  base = address ?? server.resolvedUrls.local[0];
const browser = await engines.chromium.launch();
const runs = [];
for (const width of [1440, 390])
  for (let i = 0; i < 3; i++) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: width === 390 }),
      page = await context.newPage();
    await page.goto(`${base}#/rob`);
    const button = page.getByRole("button", { name: /make a wallet and attack/i });
    const t = Date.now();
    await button.click();
    const answer = page.locator("#judge ~ p strong").first(),
      steps = [];
    // When each step was done, in seconds after the press.
    for (let n = 1; n <= 3; n++)
      steps.push(await page.locator("#judge ~ ol li.done").nth(n - 1).waitFor({ timeout: 120_000 }).then(() => (Date.now() - t) / 1000, () => null));
    await answer.waitFor({ timeout: 120_000 }).catch(() => {});
    const seconds = (Date.now() - t) / 1000,
      said = (await answer.textContent().catch(() => null)) ?? (await page.locator("#judge ~ .bad").textContent().catch(() => "no answer")),
      tx = await page.locator("#judge ~ p a[href*='/tx/']").first().getAttribute("href").catch(() => null);
    runs.push({ width, seconds, steps, said, tx });
    console.log(width, seconds.toFixed(1), "s", steps, said, tx);
    // The prices go back before the next press.
    await page.getByRole("button", { name: /again, with a new wallet/i }).waitFor({ timeout: 60_000 }).catch(() => {});
    await context.close();
  }
await browser.close();
await server?.close();
console.log(JSON.stringify(runs));
