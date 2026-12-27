// The picture people see when they share the site's link, drawn from the recorded run in the start page's look: `npm run share`.
// Writes public/share.png and its description in index.html. If the run changes and nobody did this again, src/share.test.ts fails.
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { attackOf, day, dollars } from "../../../scripts/attack-picture.ts";

const file = (path) => new URL(`../${path}`, import.meta.url);
const run = attackOf(JSON.parse(readFileSync(file("../../deployments/testnet-door.json"), "utf8")));
const got = (pool) => dollars(run.loans.reduce((n, l) => n + l[pool].usd, 0));
const lock = "a lock on the pool that opens only for a checked price";
const pool = (name, word, key) => `<div class="${key}">${name}<b>${word}</b><p>Attacker got <strong>${got(key)}</strong></p></div>`;
const font = readFileSync(file("node_modules/@fontsource-variable/dm-sans/files/dm-sans-latin-wght-normal.woff2")).toString("base64");
const [colours] = readFileSync(file("src/story.css"), "utf8").match(/:root \{[^}]*\}/);
// Nothing smaller than 36 px: at a phone's 400 px it is a third of that.
const html = `<style>
  @font-face { font-family:"DM Sans Variable"; src:url(data:font/woff2;base64,${font}); font-weight:100 1000; }
  ${colours}
  * { margin:0; box-sizing:border-box; }
  body { height:630px; padding:44px 56px; display:flex; flex-direction:column; justify-content:space-between; background:var(--night); color:var(--paper); font:500 40px/1.3 var(--display); letter-spacing:-.02em; }
  header { display:flex; align-items:center; gap:14px; font-weight:700; letter-spacing:-.04em; }
  svg { color:var(--lilac); }
  h1 { font-size:64px; line-height:1.1; letter-spacing:-.05em; font-weight:500; }
  main { display:grid; grid-template-columns:1fr 1fr; gap:24px; }
  div { padding:24px 32px 18px; background:#1c1b20; border:2px solid #444248; border-radius:16px; }
  b { display:block; width:fit-content; margin:14px 0 6px; padding:2px 24px; border:3px solid currentColor; border-radius:8px; font-size:44px; letter-spacing:0; }
  div p { display:flex; justify-content:space-between; align-items:baseline; color:var(--dim); font-size:36px; }
  strong { font-size:72px; line-height:1.2; font-weight:500; letter-spacing:-.05em; color:var(--paper); }
  .door b { background:var(--lilac); border-color:var(--lilac); color:#181422; }
  .door strong { color:var(--lilac); }
  footer p { color:var(--dim); font-size:36px; }
</style>
<header><svg viewBox="0 0 34 34" width="44" height="44"><path fill="currentColor" d="M6 2H18L12 32H0ZM22 2H34L28 32H16Z"/></svg>Firebreak</header>
<h1>Same false price, two lending pools.</h1>
<main>${pool("Without Firebreak", "PAID", "open")}${pool("With Firebreak", "REFUSED", "door")}</main>
<footer>${lock[0].toUpperCase() + lock.slice(1)}.<p>Real transactions with test money. We set the false price.</p></footer>`;

const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
writeFileSync(file("public/share.png"), await page.screenshot());
await browser.close();
const words = `Same false price, two lending pools. Without Firebreak: paid, the attacker got ${got("open")}. With Firebreak, ${lock}: refused, the attacker got ${got("door")}. Test money, real transactions on Stellar's test network, ${day(run.from)}. We set the false price.`;
const index = readFileSync(file("index.html"), "utf8");
writeFileSync(file("index.html"), index.replace(/(?<=og:image:alt" content=")[^"]*/, () => words));
console.log(words);
