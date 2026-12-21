// Screenshot every page for a visual check. Start `npm run dev` first; pass another base URL as argv[2] if needed.
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const base = process.argv[2] ?? "http://localhost:5173";
const pages = ["census", "replay", "arena", "risk", "adopt", "limits"];
const out = fileURLToPath(new URL("../screenshots/", import.meta.url));
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
for (const [tag, viewport] of [["desktop", { width: 1440, height: 1000 }], ["mobile", { width: 390, height: 844 }]]) {
  const page = await browser.newPage({ viewport });
  for (const p of pages) {
    if (tag === "mobile" && !["census", "replay"].includes(p)) continue;
    await page.goto(`${base}/#/${p}`, { waitUntil: "load" });
    await page.waitForSelector("main h1", { timeout: 60000 });
    await page.waitForTimeout(600);
    const file = `${out}${p}-${tag}.png`;
    await page.screenshot({ path: file, fullPage: true });
    console.log(file);
  }
  await page.close();
}
await browser.close();
