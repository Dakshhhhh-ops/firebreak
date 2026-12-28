// Trouble on purpose: what does a simulated visitor see when something around the site fails? The rules and the results: docs/TEN-VISITORS.md
//   node trouble.ts [part of a name | none | pools]   runs every case, or only those with this in their name, or those that leave the test pools alone, or those that use them
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserContext, Page, Route } from 'playwright';
import { nativeToScVal, scValToNative, TransactionBuilder, xdr } from '../../packages/sdk/src/index.ts';
import { callOf } from '../lib.ts';
import { judge, type Judged } from './judge.ts';
import { listen, live, open, press, rob, ROB, SITE, sleep, type Press, type Visitor, VISITORS } from './visitors.ts';

const OUT = process.env.OUT ?? 'out';
const FAUCET = 'https://friendbot.stellar.org/**', TESTNET = 'https://soroban-testnet.stellar.org/**';
const by = (name: string): Visitor => VISITORS.find((v) => v.name === name)!;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' };
const answer = (status: number, body = '{}') => (r: Route) => r.fulfill({ status, headers: cors, contentType: 'application/json', body });
const silent = () => new Promise<void>(() => {});
const refused = (r: Route) => r.abort('connectionrefused');

type Guest = Awaited<ReturnType<typeof open>> & { notes: { console: string[]; failed: string[] }; v: Visitor };
type Result = { presses?: (Press & Partial<Judged>)[]; note?: string };
/** `lane`: cases in the same lane use the same pools, so they run one after another. */
interface Case { name: string; lane: 'none' | 'door' | 'live'; ok: (r: Result) => boolean; run: (come: Come) => Promise<Result> }
type Come = (hash: string, name?: string, before?: (page: Page, context: BrowserContext) => Promise<unknown>) => Promise<Guest>;

const rob1 = async (g: Guest, page = g.page) => { const p = await rob(g.v, page); return { ...p, ...(await judge(p)) }; };
const last = (r: Result) => r.presses!.at(-1)!.outcome;
const never = (r: Result) => !r.presses!.some((p) => p.outcome === 'failure');
/** Nothing failed, and the last press gave a true result. */
const fine = (r: Result) => never(r) && last(r) === 'true result';
const text = (page: Page) => page.locator('body').innerText().then((t) => t.replace(/\s+/g, ' ').trim());
/** Presses once with the trouble and once without it. */
const thenWithout = (pattern: string, trouble: (r: Route) => unknown) => async (come: Come) => {
  const g = await come('#/door', 'chrome', (p) => p.route(pattern, trouble));
  const first = await rob1(g);
  await g.page.unroute(pattern);
  return { presses: [first, ...(first.label === 'Try again' ? [await rob1(g)] : [])] };
};

const CASES: Case[] = [
  { name: 'the test money service refuses', lane: 'door', ok: fine, run: thenWithout(FAUCET, answer(429)) },
  { name: 'the test money service needs 40 seconds', lane: 'door', ok: fine, run: async (come) => ({ presses: [await rob1(await come('#/door', 'chrome', (p) => p.route(FAUCET, async (r) => { await sleep(40_000); await r.continue(); })))] }) },
  { name: 'the test money service never answers', lane: 'none', ok: never, run: async (come) => ({ presses: [await rob1(await come('#/door', 'chrome', (p) => p.route(FAUCET, silent)))] }) },
  { name: 'the test network refuses the connection', lane: 'door', ok: fine, run: thenWithout(TESTNET, refused) },
  { name: 'the test network never answers', lane: 'none', ok: never, run: async (come) => ({ presses: [await rob1(await come('#/door', 'chrome', (p) => p.route(TESTNET, silent)))] }) },
  { name: 'the test network is overloaded (error 503)', lane: 'none', ok: never, run: async (come) => ({ presses: [await rob1(await come('#/door', 'chrome', (p) => p.route(TESTNET, answer(503, 'Service Unavailable'))))] }) },
  { name: 'the line drops for a minute after the price has jumped', lane: 'door', ok: never, run: async (come) => {
    const g = await come('#/door', 'android'), first = rob1(g);
    await g.page.getByText(/^3 of 4/).first().waitFor({ timeout: 120_000 });
    await g.context.setOffline(true);
    await sleep(60_000);
    await g.context.setOffline(false);
    return { presses: [await first, await rob1(g)] };
  } },
  { name: 'the prices are older than a day', lane: 'door', ok: fine, run: async (come) => {
    const start = Date.now() / 1000;
    // Every price written before this case started is shown as 25 hours older.
    const g = await come('#/door', 'chrome', (p) => p.route(TESTNET, async (r) => {
      const ask = r.request().postDataJSON();
      const response = await r.fetch();
      if (ask?.method !== 'simulateTransaction' || callOf(ask.params.transaction).call !== 'lastprice') return r.fulfill({ response });
      const body = await response.json(), was = scValToNative(xdr.ScVal.fromXDR(body.result.results[0].xdr, 'base64')) as { price: bigint; timestamp: bigint };
      if (Number(was.timestamp) < start) body.result.results[0].xdr = nativeToScVal({ price: was.price, timestamp: was.timestamp - 90_000n }, { type: { price: ['symbol', 'i128'], timestamp: ['symbol', 'u64'] } }).toXDR('base64');
      return r.fulfill({ response, json: body });
    }));
    const p = await rob1(g);
    return { presses: [p], note: `it wrote fresh prices first: ${p.said.some(([, s]) => /fresh normal price/.test(s))}` };
  } },
  { name: 'the page is loaded again in the middle', lane: 'door', ok: fine, run: async (come) => {
    const g = await come('#/door', 'firefox');
    void rob(g.v, g.page).catch(() => {});
    await g.page.getByText(/^3 of 4/).first().waitFor({ timeout: 120_000 });
    await g.page.reload();
    return { presses: [await rob1(g)] };
  } },
  { name: 'two tabs of one visitor at once', lane: 'door', ok: never, run: async (come) => {
    const g = await come('#/door', 'chrome'), second = await g.context.newPage();
    await listen(second, g.notes);
    await second.goto(`${SITE}/#/door`);
    return { presses: await Promise.all([rob1(g), sleep(2_000).then(() => rob1(g, second))]) };
  } },
  { name: 'the phone sleeps for 70 seconds in the middle', lane: 'door', ok: (r) => never(r) && r.presses![0].seconds > 70, run: async (come) => {
    const g = await come('#/door', 'android'), cdp = await g.context.newCDPSession(g.page), first = rob1(g);
    await g.page.getByText(/^3 of 4/).first().waitFor({ timeout: 120_000 });
    // The browser's own command for a frozen page left it running. The debugger really stops every script on it.
    await cdp.send('Debugger.enable');
    await cdp.send('Debugger.pause');
    await sleep(70_000);
    await cdp.send('Debugger.disable');
    return { presses: [await first, await rob1(g)] };
  } },
  { name: 'somebody leaves while the price is wrong, the next one comes at once', lane: 'door', ok: fine, run: async (come) => {
    const [gone, next] = [await come('#/door', 'chrome'), await come('#/door', 'firefox')];
    void rob(gone.v, gone.page).catch(() => {});
    await gone.page.getByText(/^3 of 4/).first().waitFor({ timeout: 120_000 });
    await gone.browser.close();
    return { presses: [await rob1(next)] };
  } },
  { name: 'somebody leaves the live page while its pool is stopped, the next one comes at once', lane: 'live', ok: (r) => /^All steps ran/.test(r.note!), run: async (come) => {
    const [gone, next] = [await come('#/live', 'chrome'), await come('#/live', 'firefox')];
    void live(gone.v, gone.page).catch(() => {});
    await gone.page.getByText(/^Step 6 of/).first().waitFor({ timeout: 180_000 });
    await gone.browser.close();
    const r = await live(next.v, next.page);
    return { note: `${r.text} ${r.why}` };
  } },
  { name: 'the live page, when the test money service refuses', lane: 'none', ok: (r) => /^It stopped .*(Try again|again in a minute)/.test(r.note!), run: async (come) => {
    const g = await come('#/live', 'chrome', (p) => p.route(FAUCET, answer(429))), r = await live(g.v, g.page);
    return { note: `${r.text} ${r.why}` };
  } },
  ...([['refuse', refused], ['never answer', silent]] as const).map(([how, trouble]): Case => ({ name: `a pool is checked while the main network's servers ${how}`, lane: 'none', ok: (r) => /We couldn't read mainnet.*Try again/.test(r.note!), run: async (come) => {
    const g = await come('#/check/CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO', 'chrome', async (p) => { for (const h of ['mainnet.sorobanrpc.com', 'rpc.lightsail.network', 'horizon.stellar.org']) await p.route(`https://${h}/**`, trouble); });
    const at = Date.now();
    await g.page.getByText(/couldn't read mainnet/i).first().waitFor({ timeout: 240_000 });
    return { note: `after ${Math.round((Date.now() - at) / 1000)} s: ${await g.page.locator('main [role=status]').first().innerText()}`.replace(/\s+/g, ' ') };
  } })),
  { name: "the attack log's newest count can't be read", lane: 'none', ok: (r) => /can't be read right now/.test(r.note!), run: async (come) => {
    const g = await come('#/door', 'chrome', (p) => p.route('https://raw.githubusercontent.com/**', refused));
    await sleep(3_000);
    return { note: (await text(g.page)).match(/[^.]*can't be read right now[^.]*\./)?.[0] ?? 'the page says nothing about it' };
  } },
  { name: 'one file of the site does not arrive when another page is opened', lane: 'none', ok: (r) => /again|reload/i.test(r.note!), run: async (come) => {
    // Also what happens to a page that was open while a new version of the site went online: its files are gone.
    const g = await come('', 'iphone');
    await g.page.route(/\/assets\/Door-.*\.js/, (r) => r.fulfill({ status: 404, body: 'not found' }));
    await g.page.evaluate(() => { location.hash = '#/door'; });
    await sleep(5_000);
    return { note: (await text(g.page)).slice(0, 300) || 'an empty page' };
  } },
  // Not a trouble: the dry run on the emergency stop's page has to move by itself.
  ...['iphone', 'tablet', 'safari', 'chrome'].flatMap((n) => [n, `${n}, moves without movement ignored`]).map((name): Case => ({ name: `the dry run plays by itself: ${name}`, lane: 'none', ok: (r) => /step 02/.test(r.note!), run: async (come) => {
    const g = await come('#/overview', name.split(',')[0], (p) => name.includes('ignored') ? p.addInitScript(() => addEventListener('pointermove', (e) => { if (!e.movementX && !e.movementY) e.stopPropagation(); }, true)) : Promise.resolve());
    await press(g.v, g.page, g.page.locator('main').getByRole('link', { name: 'emergency stop', exact: true }));
    const play = g.page.getByRole('button', { name: /^play dry run/i });
    await play.waitFor();
    await g.page.evaluate(() => { const seen: string[] = ((window as never as { __p: string[] }).__p = []); for (const t of ['pointermove', 'pointerleave', 'pointerdown']) document.querySelector('.scene')!.addEventListener(t, (e) => { const p = e as PointerEvent; seen.push(`${t} ${p.pointerType} at ${p.clientX},${p.clientY} moved ${p.movementX},${p.movementY}`); }); });
    await press(g.v, g.page, play);
    const seen: string[] = [];
    for (let i = 1; i <= 12; i++) {
      await sleep(1_000);
      seen.push(await g.page.evaluate(() => { const b = document.querySelector('.walk')!.getBoundingClientRect(); return `step ${document.querySelector('.story-copy .tour-tag')!.textContent!.slice(0, 2)}, ${document.querySelector('.transport')!.getAttribute('aria-label')}, top ${Math.round(b.top)} of ${innerHeight}`; }));
    }
    return { note: `${seen.join(' | ')} || ${(await g.page.evaluate(() => (window as never as { __p: string[] }).__p)).join(', ')}` };
  } })),
];

async function run(c: Case) {
  const guests: Guest[] = [], at = Date.now();
  const come: Come = async (hash, name = 'chrome', before) => {
    const v = by(name), notes = { console: [] as string[], failed: [] as string[] }, g = { ...(await open(v, notes)), notes, v };
    guests.push(g);
    await before?.(g.page, g.context);
    await g.page.goto(`${SITE}/${hash}`);
    await g.page.locator('main h1').first().waitFor();
    if (hash === '#/door') await g.page.getByRole('button', { name: ROB }).first().waitFor();
    return g;
  };
  let r: Result, ok = false;
  try { r = await c.run(come); ok = c.ok(r); } catch (e) { r = { note: `the case broke off: ${String((e as Error).message).split('\n')[0]}` }; }
  for (const [i, g] of guests.entries()) {
    if (g.browser.isConnected()) await g.page.screenshot({ path: join(OUT, 'shots', `${c.name.replace(/\W+/g, '-')}-${i}.jpg`), fullPage: true, type: 'jpeg', quality: 50, scale: 'css' }).catch(() => {});
    await g.browser.close().catch(() => {});
  }
  console.log(`${ok ? 'ok    ' : 'FAULT '} ${c.name} (${Math.round((Date.now() - at) / 1000)} s)`);
  for (const p of r.presses ?? []) console.log(`         ${p.seconds} s, ${p.outcome}: ${p.why}`);
  if (r.note) console.log(`         ${r.note}`);
  return { name: c.name, ok, at: new Date(at).toISOString(), seconds: Math.round((Date.now() - at) / 1000), ...r, console: guests.flatMap((g) => g.notes.console) };
}

mkdirSync(join(OUT, 'shots'), { recursive: true });
const cases = CASES.filter((c) => (process.argv[2] === 'pools' ? c.lane !== 'none' : c.lane === process.argv[2]) || c.name.includes(process.argv[2] ?? '')), results: Awaited<ReturnType<typeof run>>[] = [];
const lane = async (which: Case[]) => { for (const c of which) results.push(await run(c)); };
const quiet = cases.filter((c) => c.lane === 'none'), half = Math.ceil(quiet.length / 2);
await Promise.all([lane(cases.filter((c) => c.lane === 'door')), lane(cases.filter((c) => c.lane === 'live')), lane(quiet.slice(0, half)), lane(quiet.slice(half))]);
console.log(`${results.filter((r) => r.ok).length} of ${results.length} as they should be`);
writeFileSync(join(OUT, 'trouble.json'), JSON.stringify({ site: process.env.VERSION ?? SITE, results }, (_, v) => (typeof v === 'bigint' ? String(v) : v), 1) + '\n');
