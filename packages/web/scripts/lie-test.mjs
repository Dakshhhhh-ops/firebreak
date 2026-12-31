// The price that visitors drag on the start page, in a real browser: the handle has to be where the line ends, inside the chart, at every price and width.
//   npm run build, then: node scripts/lie-test.mjs [folder for pictures] [address of a running site]
// ENGINE=firefox or webkit takes another browser.
import assert from "node:assert/strict";
import * as engines from "playwright";
import { preview } from "vite";

const [pictures, address] = process.argv.slice(2), server = address ? null : await preview({ preview: { host: "127.0.0.1", port: 0 } }), base = address ?? server.resolvedUrls.local[0];
const browser = await engines[process.env.ENGINE ?? "chromium"].launch();
for (const [width, height] of [[1440, 900], [1024, 768], [360, 780]]) {
  const page = await browser.newPage({ viewport: { width, height }, hasTouch: width === 360, reducedMotion: "reduce" });
  page.on("pageerror", (e) => { throw e; });
  await page.goto(base);
  await page.waitForSelector(".lie");
  await page.evaluate(() => document.fonts.ready);
  const slider = page.locator(".feed input"), said = () => slider.getAttribute("aria-valuetext");
  const shot = async (name, what = page.locator(".lie")) => pictures && what.screenshot({ path: `${pictures}/${width}-${name}.png` });
  /** The handle's middle and the line's end, as they are drawn. */
  const places = () => page.evaluate(() => {
    const path = document.querySelector(".feed path"), b = document.querySelector(".pull b").getBoundingClientRect(), chart = document.querySelector(".feed").getBoundingClientRect();
    const end = path.getPointAtLength(path.getTotalLength()).matrixTransform(path.getScreenCTM());
    return { end: [end.x, end.y], handle: [b.x + b.width / 2, b.y + b.height / 2], inside: b.top >= chart.top && b.bottom <= chart.bottom && b.left >= chart.left && b.right <= chart.right };
  });
  const together = async (when) => {
    const { end, handle, inside } = await places();
    assert(Math.hypot(end[0] - handle[0], end[1] - handle[1]) < 1.5, `${width}px, ${when}: the handle is at ${handle}, the line ends at ${end}`);
    assert(inside, `${width}px, ${when}: the handle is outside the chart`);
  };
  await together("at the start");
  // The number that is read from the public log comes a moment later.
  if (pictures) await page.waitForFunction(() => ![...document.querySelectorAll(".numbers li")].some((e) => e.style.visibility), null, { timeout: 12_000 });
  await shot("top", page);
  // The first screen holds the three steps for judges, on a phone too. The story with the handle comes one step down.
  for (const s of [".judges li:last-child", ".judges .status-line"]) assert(await page.locator(s).first().evaluate((e) => e.getBoundingClientRect().bottom <= innerHeight), `${width}px: ${s} is below the first screen`);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);

  await slider.focus();
  for (const lasted of [false, true]) {
    await page.locator(".lasted input").setChecked(lasted);
    await slider.focus();
    await page.keyboard.press("Home");
    for (let i = 0; i < 12; i++, await page.keyboard.press("PageUp")) await together(`${await slider.inputValue()} times, ${lasted ? "for 95 minutes" : "just now"}`);
    await page.keyboard.press("End");
    await together("at the top");
    assert.match(await said(), lasted ? /^\$106\.74, .*Firebreak lends \$98\.57\.$/ : /^\$106\.74, .*Firebreak lends \$0\.$/);
    // Nothing in the two answers may lie on top of something else.
    assert.equal(await page.evaluate(() => [...document.querySelectorAll(".ours strong, .ours p, .ours h3")].filter((e) => { const r = document.createRange(); r.selectNodeContents(e); const a = r.getBoundingClientRect(), b = document.querySelector(".bolt").getBoundingClientRect(); return a.right > b.left && a.top + 0.2 * a.height < b.bottom; }).length), 0, `${width}px: the lock covers a word`);
    await shot(lasted ? "lasted" : "high");
    if (lasted) assert.match(await page.locator(".says").innerText(), /^The lock pays too\./);
  }
  await page.locator(".lasted input").uncheck();
  await slider.focus();
  await page.keyboard.press("Home");
  assert.match(await said(), /^\$1\.06, the true price\. .*lends \$1\.38\. .*lends \$1\.38\.$/);
  await page.keyboard.press("ArrowUp");
  assert.equal(await slider.inputValue(), "2");
  await shot("low");

  // With the mouse, or a finger on the phone.
  const pull = async (part) => {
    const box = await page.locator(".feed .inner").boundingBox(), { handle: [x, y] } = await places(), to = box.y + box.height * (1 - part);
    if (width === 360) await page.evaluate(([x, y, to]) => {
      const on = document.querySelector(".pull"), at = (type, clientY) => on.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: "touch", isPrimary: true, bubbles: true, cancelable: true, clientX: x, clientY }));
      on.setPointerCapture = () => {}; on.hasPointerCapture = () => true;
      at("pointerdown", y); at("pointermove", to); at("pointerup", to);
    }, [x, y, to]);
    else { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x, to, { steps: 5 }); await page.mouse.up(); }
    await together(`pulled to ${part}`);
    return Number(await slider.inputValue());
  };
  assert(Math.abs(await pull(0.5) - 50) <= 1, "half way up is not 50 times");
  assert.equal(await pull(1.4), 101); // the top: 101 times the true price, as in the story
  assert.equal(await pull(-1), 1);
  console.log(`${width}px: the handle stays on the line, by keyboard and by ${width === 360 ? "touch" : "mouse"}`);
  await page.close();
}
await browser.close();
await server?.close();
