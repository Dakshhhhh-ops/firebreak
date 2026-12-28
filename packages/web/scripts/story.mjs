// Run after the production build. The capture uses only the local, recorded walkthrough.
import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { chromium, webkit } from "playwright";
import { preview } from "vite";

const server = await preview({ preview: { host: "127.0.0.1", port: 0 } });
const base = server.resolvedUrls.local[0];
let browser;
try {
  browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || undefined });
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
  await page.goto(base + "#/stop");
  const walk = page.locator(".walk");
  await walk.waitFor();
  await page.evaluate(() => document.fonts.ready);
  const action = name => page.getByRole("button", { name, exact: true });
  const selected = () => walk.locator("[aria-current=step]").textContent();
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [360, 390, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 850 });
    await action("Play dry run").click();
    assert.equal(await selected(), "Normal");
    assert.equal(await walk.locator(".orbital").evaluate(el => getComputedStyle(el).animationName), "none");
    assert.equal(await action("Play steps").count(), 1);
    const ids = new Set();
    for (const name of ["Normal", "Shadow", "Trigger", "Borrow", "Exit", "Recover"]) {
      assert.equal(await selected(), name);
      const url = await walk.locator(".story-copy a").getAttribute("href");
      assert.match(url, /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[a-f0-9]{64}$/);
      ids.add(url);
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth &&
        [".walk",".scene",".tour-controls",".chapters"].every(sel => {
          const n = document.querySelector(sel);
          return n.scrollWidth <= n.clientWidth + 1;
        })), width + " " + name);
      await action("Next step").click();
    }
    assert.equal(ids.size, 6);
    await page.keyboard.press("ArrowLeft");
    assert.equal(await selected(), "Recover");
    await page.keyboard.press("ArrowRight");
    assert.equal(await selected(), "Normal");
    await action("Previous step").click();
    assert.equal(await selected(), "Recover");
    await action("Step 4 Borrow").click();
    assert.match(await walk.locator("h2").textContent(), /50,000/);
    if (width < 960) {
      await action("Menu").click();
      await page.keyboard.press("Escape");
      assert.equal(await action("Menu").getAttribute("aria-expanded"), "false");
    }
    console.log("Dry run, receipts, keyboard and layout passed at " + width);
  }
  const scene = await page.locator(".scene").boundingBox();
  await page.mouse.move(scene.x + 180,scene.y + 50);
  await page.mouse.down();
  await page.mouse.move(scene.x + 80,scene.y + 50,{steps:5});
  await page.mouse.up();
  assert.equal(await selected(),"Exit");
  await page.locator(".chart-link").scrollIntoViewIfNeeded();
  await page.waitForFunction(()=>document.querySelector(".chart-link img").naturalWidth === 1080);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await action("Play dry run").click();
  await page.mouse.move(1,1);
  await walk.locator("[aria-current=step]").filter({hasText:"Shadow"}).waitFor({timeout:8000});
  await action("Pause dry run").click();
  assert.equal(await action("Play steps").count(),1);
  await page.goto(base + "#/overview");
  await page.getByRole("link", {name:"attack a copy of a real pool"}).click();
  await page.getByRole("button", {name:"Fake the price"}).waitFor();
  await page.goto(base + "#/replay/play");
  await page.locator("#delay").waitFor();
  // It plays by itself until all six answers are there.
  await page.locator(".duel .tag").nth(5).waitFor({ timeout: 60_000 });
  await page.route("**/assets/GetsThrough-*.js", route => route.abort());
  await page.goto(base + "#/limits");
  await page.getByRole("button", {name:"Load it again"}).waitFor();
  await page.goto(base + "#/overview/dry-run");
  await walk.waitFor();
  assert(await walk.evaluate(el => el.getBoundingClientRect().top < innerHeight));
  assert.deepEqual(errors, []);
  // WebKit, Safari's engine, reports a mouse move when the page scrolls under a resting pointer. That must not hold the dry run.
  const safari = await webkit.launch();
  try {
    // At this size the scene stops right under the pointer.
    const p = await safari.newPage({ viewport: { width: 820, height: 1180 } });
    await p.route("**/*", route => route.request().url().startsWith(base) ? route.continue() : route.abort());
    await p.goto(base + "#/stop");
    await p.evaluate(() => document.fonts.ready);
    await p.getByRole("button", { name: "Play dry run", exact: true }).click();
    const second = p.locator(".walk [aria-current=step]").filter({ hasText: "Shadow" });
    await second.waitFor({ timeout: 10_000 });
    assert(await p.evaluate(() => document.querySelector(".scene").matches(":hover")), "the pointer has to rest on the scene, or this checks nothing");
    // A real move still holds it.
    const { x, y } = await p.locator(".scene").boundingBox();
    await p.mouse.move(x + 200, y + 100);
    await p.mouse.move(x + 230, y + 120);
    await p.waitForTimeout(6_000);
    assert.equal(await second.count(), 1);
  } finally { await safari.close(); }
  console.log("Dry run plays under a resting pointer in WebKit");
  if (process.argv.includes("--gif")) {
    // Use Chrome for PNG decoding, keeping GIF tooling out of the application bundle.
    await page.setViewportSize({ width: 1100, height: 840 });
    const encoder = await readFile(new URL("../node_modules/gifenc/dist/gifenc.esm.js",import.meta.url),"utf8");
    const output = new URL("../../../docs/img/", import.meta.url);
    await mkdir(output,{recursive:true});
    const gif = await page.evaluateHandle(async code => {
      const mod = await import(URL.createObjectURL(new Blob([code],{type:"text/javascript"})));
      return { mod, encoder: mod.GIFEncoder() };
    },encoder);
    await page.addStyleTag({content:".walk {border-radius:0} .scene {min-height:390px} .relay {transition:none} .walk * {animation-play-state:paused!important}"});
    let size;
    for(let i=0;i<6;i++){
      await walk.locator(".chapters button").nth(i).click();
      await page.mouse.move(0,0);
      await page.evaluate(()=>document.activeElement.blur());
      for(let f=0;f<4;f++){
        await walk.evaluate((el,time)=>el.getAnimations({subtree:true}).forEach(a=>{a.currentTime=time;}),(i*4+f)*750);
        const box = await walk.boundingBox();
        size ??= box.height;
        assert.equal(box.height,size);
        const frame = await walk.screenshot();
        await page.evaluate(async ({gif, png}) => {
          const image = new Image();
          image.src = "data:image/png;base64,"+png;
          await image.decode();
          const canvas = document.createElement("canvas");
          const w=canvas.width=image.width, h=canvas.height=image.height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(image,0,0);
          const pixels=ctx.getImageData(0,0,w,h).data;
          const palette=gif.mod.quantize(pixels,160);
          gif.encoder.writeFrame(gif.mod.applyPalette(pixels,palette),w,h,{palette, delay:1100, repeat:0});
        },{gif,png:frame.toString("base64")});
      }
    }
    const raw=await gif.evaluate(async ({encoder})=>{
      encoder.finish();
      const reader=new FileReader();
      const result=new Promise(resolve=>reader.onload=()=>resolve(reader.result));
      reader.readAsDataURL(new Blob([encoder.bytes()]));
      return result;
    });
    const bytes=Buffer.from(raw.split(",")[1],"base64");
    assert.equal(bytes.subarray(0,6).toString(),"GIF89a");
    await writeFile(new URL("dry-run.gif",output),bytes);
    console.log("Recorded 24 frames",bytes.length,"bytes");
  }
} finally {
  await browser?.close();
  server.httpServer.close();
}
