// Can everybody use every page of the site? Opens each one in Chromium, in Firefox, and in WebKit (the engine of Safari) with an iPhone's size and touch.
//   node pages.ts check     looks for barriers. Ends with code 1 if it finds one
//   node pages.ts faults    plants seven faults, one at a time, and ends with code 1 if one of them isn't noticed
//   node pages.ts record    asks Stellar's servers once and saves their answers, which the other two use. So a busy network can't fail the check
// SITE is a copy of the site on this machine, never the public one: `npm run build && npx vite preview --port 4173` in packages/web.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import axe from 'axe-core';
import { chromium, devices, firefox, webkit, type Page, type Route } from 'playwright';
import { callOf } from '../lib.ts';
import { cutOrCovered, stops } from './in-page.ts';
import { sleep } from './visitors.ts';

const SITE = process.env.SITE ?? 'http://localhost:4173', OUT = process.env.OUT ?? 'out', ANSWERS = join(import.meta.dirname, 'answers.json.gz');
if (!/^http:\/\/(localhost|127\.0\.0\.1):/.test(SITE)) throw new Error('only a copy of the site on this machine');
const POOL = 'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO'; // Fixed v2.1, the pool that JUDGE.md names
/** From the site's own list, so that a new page is looked at without a change here. */
const PAGES = [...readFileSync(join(import.meta.dirname, '../../packages/web/src/App.tsx'), 'utf8').matchAll(/^ {2}(\w+): \{ name: /gm)].map(([, name]) => name);
if (PAGES.length < 12) throw new Error(`only ${PAGES.length} pages in App.tsx`);
PAGES.push(`check/${POOL}`, 'door/real-loans');

interface Finding { page: string; seen: string; check: string; impact: string; what: string; where: string }
interface Saved { at: string; answers: Record<string, { status: number; body: unknown }> }

// ---------------------------------------------------------------- the network
const command = process.argv[2], recording = command === 'record';
const saved: Saved = recording ? { at: new Date().toISOString(), answers: {} } : JSON.parse(gunzipSync(readFileSync(ANSWERS)).toString());
const unsaved = new Set<string>();
/** Our recorders need the first server of the main network, so this asks another one. */
const MAINNET = ['mainnet.sorobanrpc.com', 'rpc.lightsail.network'], ASK = 'https://soroban-rpc.mainnet.stellar.gateway.fm';
/** Reads are asked with a random account each time, so a simulated call is known by its contract, function and arguments. */
function keyOf(url: URL, body: string | null): string {
  if (!body) return url.href;
  const { method, params } = JSON.parse(body), what = method === 'simulateTransaction' ? callOf(params.transaction) : params;
  return `${MAINNET.includes(url.host) ? 'mainnet' : url.host} ${method} ${JSON.stringify(what, (_, v) => (typeof v === 'bigint' ? String(v) : v))}`;
}
async function network(route: Route) {
  const ask = route.request(), url = new URL(ask.url()), body = ask.method() === 'POST' ? ask.postData() : null, key = keyOf(url, body);
  // Without test money no page can send anything, so a visit leaves the shared test pools alone.
  if (recording && !saved.answers[key] && url.host !== 'friendbot.stellar.org') {
    await sleep(300);
    const r = await fetch(MAINNET.includes(url.host) ? ASK : url, { signal: AbortSignal.timeout(20_000), ...(body && { method: 'POST', body, headers: { 'content-type': 'application/json' } }) }).catch(() => null);
    if (!r) return route.abort();
    const json = await r.json().catch(() => ({ error: 'not JSON' }));
    if ((r.ok || r.status === 404) && !json.error) saved.answers[key] = { status: r.status, body: json };
    else console.log(`not saved, ${r.status}: ${key.slice(0, 160)}`);
  }
  const known = saved.answers[key];
  if (!known) { unsaved.add(key.slice(0, 160)); return route.abort(); }
  const json = body ? { ...known.body as object, id: JSON.parse(body).id } : known.body;
  return route.fulfill({ status: known.status, headers: { 'access-control-allow-origin': '*' }, json }).catch(() => {}); // the visitor has left
}

// ---------------------------------------------------------------- one page
type Kind = 'chromium' | 'firefox' | 'iphone';
const desk = { viewport: { width: 1280, height: 800 } };
const KINDS = { chromium: { type: chromium, screen: desk }, firefox: { type: firefox, screen: desk }, iphone: { type: webkit, screen: devices['iPhone 15'] } };

/** With axe-core, by the rules of WCAG 2.2, levels A and AA, and axe's own advice. */
async function barriers(page: Page): Promise<Omit<Finding, 'page' | 'seen'>[]> {
  await page.evaluate(axe.source);
  const found = await page.evaluate(() => (window as never as { axe: typeof axe }).axe.run(document, {
    resultTypes: ['violations'], runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'],
  }).then((r) => r.violations.flatMap((v) => v.nodes.map((n) => ({ check: `axe: ${v.id}`, impact: n.impact ?? 'minor', what: v.help, where: `${n.target.join(' ')} ${n.any[0]?.message ?? ''}` })))));
  return found;
}
const words = (page: Page) => page.locator('main').innerText();
/** Pictures one after the other. What a visitor without a wish for less motion sees moving must stand still here. Text that changes is news, not motion. */
async function moves(page: Page): Promise<string | null> {
  const running = await page.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').map((a) => ((a.effect as KeyframeEffect | null)?.target as Element | null)?.className ?? '?'));
  if (running.length) return `${running.length} animations run: ${[...new Set(running)].slice(0, 5).join(', ')}`;
  // What only settles late, such as a picture that has just arrived, stands still at the second try.
  const picture = () => page.screenshot({ fullPage: true, scale: 'css' });
  for (let i = 0; i < 2; i++) {
    const [text, one] = [await words(page), await picture()];
    await sleep(800);
    if (one.equals(await picture()) || text !== await words(page)) return null;
  }
  return 'two pictures of the page, 0.8 seconds apart, differ';
}
/** Until the page has asked nothing for a second. Playwright's own `networkidle` counts only until it has come once. */
function answered(page: Page) {
  let open = 0, last = Date.now();
  const more = () => { open++; last = Date.now(); }, less = () => { open--; last = Date.now(); };
  page.on('request', more).on('requestfinished', less).on('requestfailed', less);
  return async () => {
    const until = Date.now() + 90_000;
    last = Date.now();
    while ((open > 0 || Date.now() - last < 1_000) && Date.now() < until) await sleep(100);
  };
}
const quiet = async (page: Page, idle: () => Promise<void>) => {
  await page.locator('main h1').first().waitFor({ timeout: 30_000 });
  await idle();
  await page.getByText(/^(Loading|Reading the price sources)/).first().waitFor({ state: 'hidden', timeout: 30_000 });
  // Some parts only show up when the visitor gets there.
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += innerHeight) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); } scrollTo(0, 0); await document.fonts.ready; });
};

async function look(page: Page, name: string, kind: Kind, plant?: (page: Page) => Promise<unknown>): Promise<Finding[]> {
  const found: Finding[] = [], console_: string[] = [];
  const add = (seen: string, list: Omit<Finding, 'page' | 'seen'>[]) => { for (const f of list) if (!found.some((g) => g.check === f.check && g.where === f.where)) found.push({ page: name, seen: `${kind}, ${seen}`, ...f }); };
  const wide = async (seen: string) => add(seen, (await page.evaluate(cutOrCovered)).map((w) => ({ check: 'width', impact: 'serious', what: 'cut off, covered or too wide', where: w })));
  const still = async (seen: string) => { const m = await moves(page); if (m) add(seen, [{ check: 'motion', impact: 'serious', what: 'moves although the visitor asked for less motion', where: m }]); };
  // An address without a saved answer fails on purpose. Its line in the console is ours.
  page.on('console', (m) => m.type() === 'error' && !(/^Failed to load resource/.test(m.text()) && !m.location().url.startsWith(SITE)) && console_.push(m.text().slice(0, 300)));
  page.on('pageerror', (e) => console_.push(e.message.slice(0, 300)));
  await page.route((url) => url.origin !== SITE && /^https?:$/.test(url.protocol), network);
  const idle = answered(page);
  await page.goto(`${SITE}/#/${name}`);
  await quiet(page, idle);
  await plant?.(page);

  if (!recording) {
    await still('first look');
    await wide('first look');
    add('first look', await barriers(page));
  }
  if (kind !== 'iphone' && !recording) add('keyboard', (await stops(page)).map((where) => ({ check: 'keyboard', impact: 'critical', what: 'by keyboard alone', where })));
  // The check page wants an address before its button does anything.
  const field = page.locator('main input[required], main form input').first();
  if (await field.count() && !(await field.inputValue())) await field.fill(POOL);
  // The page's big button. Without one, any of the first three buttons or links has to do something.
  const big = page.locator('main').locator('button.primary:enabled:not([aria-pressed=true]), a.button'), any = page.locator('main button:enabled:not([aria-pressed=true])').or(page.locator('main a[href^="#"]'));
  const from = await big.count() ? big : any, tries = await big.count() ? 1 : Math.min(3, await any.count()), pressed: string[] = [];
  let files = 0;
  page.on('download', () => { files++; });
  const state = async () => files + await page.evaluate(() => location.href + document.querySelector('main')!.innerHTML + Math.round(scrollY) + (document.activeElement?.closest('main, button, a')?.matches('main') ? document.activeElement.className : ''));
  press: for (let n = 0; n < tries; n++) {
    const main = from.nth(n);
    try {
      pressed.push((await main.innerText()).slice(0, 40));
      await main.scrollIntoViewIfNeeded();
      if (kind !== 'iphone') await main.focus();
      const was = await state();
      await (kind === 'iphone' ? main.tap() : page.keyboard.press('Enter'));
      for (let i = 0; i < 20; i++) { if (await state() !== was) break press; await sleep(100); }
    } catch (e) { pressed.push(String((e as Error).message).split('\n')[0]); }
    if (n === tries - 1) add('main button', [{ check: 'main button', impact: 'critical', what: 'nothing happens when it is pressed', where: pressed.join(', ') }]);
  }
  await page.locator('main h1').first().waitFor({ timeout: 30_000 });
  await idle();
  await page.getByText(/^(Loading|Reading the price sources)/).first().waitFor({ state: 'hidden', timeout: 30_000 });
  // Some parts only show up when the visitor gets there.
  await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += innerHeight) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 30)); } scrollTo(0, 0); await document.fonts.ready; });
};

async function look(page: Page, name: string, kind: Kind, plant?: (page: Page) => Promise<unknown>): Promise<Finding[]> {
  const found: Finding[] = [], console_: string[] = [];
  const add = (seen: string, list: Omit<Finding, 'page' | 'seen'>[]) => { for (const f of list) if (!found.some((g) => g.check === f.check && g.where === f.where)) found.push({ page: name, seen: `${kind}, ${seen}`, ...f }); };
  const wide = async (seen: string) => add(seen, (await page.evaluate(cutOrCovered)).map((w) => ({ check: 'width', impact: 'serious', what: 'cut off, covered or too wide', where: w })));
  const still = async (seen: string) => { const m = await moves(page); if (m) add(seen, [{ check: 'motion', impact: 'serious', what: 'moves although the visitor asked for less motion', where: m }]); };
  // An address without a saved answer fails on purpose. Its line in the console is ours.
  page.on('console', (m) => m.type() === 'error' && !(/^Failed to load resource/.test(m.text()) && !m.location().url.startsWith(SITE)) && console_.push(m.text().slice(0, 300)));
  page.on('pageerror', (e) => console_.push(e.message.slice(0, 300)));
  await page.route((url) => url.origin !== SITE && /^https?:$/.test(url.protocol), network);
  const idle = answered(page);
  await page.goto(`${SITE}/#/${name}`);
  await quiet(page, idle);
  await plant?.(page);

  if (!recording) {
    await still('first look');
    await wide('first look');
    add('first look', await barriers(page));
  }
  // The page's big button, or the first one that isn't already pressed, or the first link to another part of the site.
  let main = page.locator('main').locator('button.primary:enabled:not([aria-pressed=true]), a.button').first();
  for (const next of ['main button:enabled:not([aria-pressed=true])', 'main a[href^="#"]']) if (!(await main.count())) main = page.locator(next).first();
  if (kind === 'chromium' && !recording) add('keyboard', (await stops(page)).map((where) => ({ check: 'keyboard', impact: 'critical', what: 'by keyboard alone', where })));
  // The check page wants an address before its button does anything.
  const field = page.locator('main input[required], main form input').first(), v = kind === 'chromium' ? keyboard : finger;
  if (await field.count() && !(await field.inputValue())) await field.fill(POOL);
  // Some buttons only lead the visitor to another place on the page.
  const state = () => page.evaluate(() => location.href + document.querySelector('main')!.innerHTML + (document.activeElement?.closest('main, button, a')?.matches('main') ? document.activeElement.className : '')), was = await state();
  const label = (await main.innerText()).slice(0, 40);
  try {
    await main.waitFor({ timeout: 5_000 });
    await page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); scrollTo(0, 0); });
    await press(v, page, main);
    for (let i = 0; await state() === was; i++) { if (i === 30) throw new Error('nothing happened'); await sleep(100); }
  } catch (e) { add('main button', [{ check: 'main button', impact: 'critical', what: `"${label}" can't be used`, where: String((e as Error).message).split('\n')[0] }]); }
  await page.locator('main h1').first().waitFor({ timeout: 30_000 });
  await idle();
  if (recording) return found;
  await still('after the main button');
  add('after the main button', await barriers(page));

  // The narrow window, with everything open that can be opened.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => { for (const d of document.querySelectorAll('details')) d.open = true; });
  await page.locator('header button[aria-expanded=false]').click();
  await sleep(200);
  add('360 px, menu open', await barriers(page));
  await page.keyboard.press('Escape');
  await wide('360 px');
  for (const text of new Set(console_)) add('console', [{ check: 'console', impact: 'serious', what: 'an error in the console', where: text }]);
  return found;
}

async function visit(jobs: { name: string; kind: Kind; plant?: (page: Page) => Promise<unknown> }[], atOnce: number): Promise<Finding[][]> {
  const out: Finding[][] = [], kinds = [...new Set(jobs.map((j) => j.kind))];
  const browsers = Object.fromEntries(await Promise.all(kinds.map(async (k) => [k, await KINDS[k].type.launch()] as const)));
  const left = jobs.entries();
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (const [i, { name, kind, plant }] of left) {
      const context = await browsers[kind].newContext({ ...KINDS[kind].screen, reducedMotion: 'reduce' }), page = await context.newPage();
      page.setDefaultTimeout(30_000);
      await page.clock.install({ time: saved.at }); // the saved prices are as old as they were then
      try { out[i] = await look(page, name, kind, plant); } catch (e) {
        out[i] = [{ page: name, seen: kind, check: 'broke off', impact: 'critical', what: 'the check could not finish', where: String((e as Error).message).split('\n')[0] }];
      }
      console.log(`${String(Math.round((Date.now() - at) / 1000)).padStart(4)} s  ${name} (${kind}): ${out[i].length || 'nothing'} found`);
      if (out[i].length) await page.screenshot({ path: join(OUT, `${i}-${kind}-${name.split('/')[0]}.jpg`), fullPage: true, type: 'jpeg', quality: 50, scale: 'css' }).catch(() => {});
      await page.unrouteAll({ behavior: 'ignoreErrors' });
      await context.close();
    }
  }));
  await Promise.all(Object.values(browsers).map((b) => b.close()));
  return out;
}

// ---------------------------------------------------------------- what to do
/** Faults on a page that has none of them, and the check that must notice each. */
const FAULTS: { fault: string; by: RegExp; kind: Kind; plant: (page: Page) => Promise<unknown> }[] = [
  { fault: 'a button without a name', by: /^axe: button-name/, kind: 'chromium', plant: (p) => p.evaluate(() => { document.querySelector('main button')!.replaceChildren(); }) },
  { fault: 'text with too little contrast', by: /^axe: color-contrast/, kind: 'iphone', plant: (p) => p.addStyleTag({ content: 'main p { color: #b0b0b0 !important; background: #fff !important }' }) },
  { fault: 'the Tab key is stuck on the main button', by: /^keyboard/, kind: 'chromium', plant: (p) => p.evaluate(() => { document.querySelector('main button')!.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Tab') e.preventDefault(); }); }) },
  { fault: 'a box that is too wide for a phone', by: /^width/, kind: 'iphone', plant: (p) => p.evaluate(() => { document.querySelector('main h1')!.insertAdjacentHTML('afterend', '<div style="width:380px">wide</div>'); }) },
  { fault: 'an error in the console', by: /^console/, kind: 'chromium', plant: (p) => p.evaluate(() => { setTimeout(() => { throw new Error('planted'); }); }) },
  { fault: 'no mark around what the keyboard has reached', by: /^keyboard/, kind: 'chromium', plant: (p) => p.addStyleTag({ content: ':focus-visible { outline: none !important; box-shadow: none !important }' }) },
  { fault: 'something moves although less motion is asked for', by: /^motion/, kind: 'iphone', plant: (p) => p.addStyleTag({ content: '@keyframes planted { to { transform: translateX(9px) } } main h1 { animation: planted 1s infinite alternate }' }) },
];
const lines: string[] = [], say = (line = '') => { console.log(line); lines.push(line); };
mkdirSync(OUT, { recursive: true });
const at = Date.now();
if (command === 'faults') {
  const found = await visit(FAULTS.map(({ kind, plant }) => ({ name: 'door', kind, plant })), 3);
  const clean = (await visit([{ name: 'door', kind: 'chromium' }, { name: 'door', kind: 'iphone' }], 2)).flat();
  let missed = 0;
  for (const [i, { fault, by, kind }] of FAULTS.entries()) {
    const f = found[i].find((g) => by.test(g.check) && !clean.some((c) => c.check === g.check && c.where === g.where));
    if (!f) missed++;
    say(`- ${f ? 'noticed' : '**MISSED**'}: ${fault} (${kind})${f ? `. ${f.check}: ${f.where}`.slice(0, 200) : ''}`);
  }
  say(`\n${FAULTS.length - missed} of ${FAULTS.length} planted faults noticed, ${Math.round((Date.now() - at) / 1000)} s`);
  if (missed) process.exitCode = 1;
} else if (command === 'check' || recording) {
  const only = process.argv.slice(3), pages = PAGES.filter((p) => !only.length || only.includes(p));
  const jobs = pages.flatMap((name) => (['chromium', ...(recording || process.env.ONLY ? [] : ['firefox', 'iphone'])] as Kind[]).map((kind) => ({ name, kind })));
  const found = (await visit(jobs, recording ? 1 : Number(process.env.AT_ONCE ?? 4))).flat();
  for (const impact of ['critical', 'serious', 'moderate', 'minor']) for (const f of found.filter((g) => g.impact === impact)) say(`- **${impact}** ${f.page} (${f.seen}): ${f.check}, ${f.what}: \`${f.where.replace(/\s+/g, ' ').slice(0, 260)}\``);
  say(`\n${pages.length} pages, ${jobs.length} visits: ${['critical', 'serious', 'moderate', 'minor'].map((i) => `${found.filter((f) => f.impact === i).length} ${i}`).join(', ')}. ${Math.round((Date.now() - at) / 1000)} s`);
  if (unsaved.size) say(`\nNo saved answer for ${unsaved.size} requests, so those parts were seen without data:\n${[...unsaved].map((k) => `    ${k}`).join('\n')}`);
  writeFileSync(join(OUT, 'pages.json'), JSON.stringify(found, null, 1) + '\n');
  if (recording) writeFileSync(ANSWERS, gzipSync(JSON.stringify(saved), { level: 9 }));
  else if (found.length) process.exitCode = 1;
} else throw new Error('check, faults or record');
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n') + '\n');
