// Screenshots of every page at desktop and phone width. Run `npm run build && npm run preview` first; another address can be passed as the first argument.
import { chromium } from "playwright";
import { mkdirSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";

const base = process.argv[2] ?? "http://localhost:4173";
const out = fileURLToPath(new URL("../screenshots/", import.meta.url));
rmSync(out, { recursive: true, force: true });
mkdirSync(out);

const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
for (const [tag, viewport] of [["desktop", { width: 1280, height: 900 }], ["phone", { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport });
  page.on("console", (m) => m.type() === "error" && console.error(`${tag}: ${m.text()}`));
  page.on("pageerror", (e) => console.error(`${tag}: ${e.message}`));
  for (const p of ["overview", "replay", "door", "risk", "resilience", "check", "proof", "live", "policy", "evidence", "limits"]) {
    // FixedV2.1, the only opened pool where borrowing is on.
    await page.goto(`${base}/#/${p}${p === "check" ? "/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO" : ""}`);
    await page.waitForSelector("main h1");
    if (p === "replay") {
      await page.click(".play button");
      await page.waitForFunction(() => document.querySelectorAll(".duel .tag").length === 6);
    }
    if (p === "live") {
      await page.waitForSelector(".status", { timeout: 30_000 }).catch(() => console.error("testnet not reachable"));
      await page.click("section[aria-labelledby=ask] button.primary");
      await page.waitForSelector(".answer-box", { timeout: 30_000 });
    }
    if (p === "proof") {
      await page.click(".page-head button.primary");
      await page.waitForSelector(".page-head [role=status] strong", { timeout: 150_000 });
    }
    if (p === "check") await page.waitForSelector("#stop", { timeout: 90_000 });
    if (p === "policy") await page.waitForSelector(".plot");
    await page.evaluate(() => document.fonts.ready);
    const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (wide > 0) console.error(`${p} ${tag}: page is ${wide}px too wide`);
    await page.screenshot({ path: `${out}${p}-${tag}.jpg`, fullPage: true, type: "jpeg", quality: 60 });
  }
  await page.close();
}
await browser.close();
