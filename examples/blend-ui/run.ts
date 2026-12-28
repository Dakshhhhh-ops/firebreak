// A simulated user goes through the forms of Blend's web app, on the test network. Three copies of the app, built from the same commit:
//   as-it-is       nothing changed
//   address-only   nothing changed but the address that a request goes to
//   patched        with lock.patch
//   node blend-ui/run.ts <folder with the three copies> <folder for the pictures and the log>      the commands before this one are in README.md
// The pages are the app's own. The wallet is a stand-in: it sits where the browser extension of the Hana wallet would sit, and signs with a new key.
// The browser reaches the copies and the test network, nothing else. No window opens.
// What counts as a failure is written in each `assert`, and it stops the run. Everybody shares these pools and their two test feeds:
// if it stops, somebody else may have changed the prices in between. Then run it again.
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { PoolContractV2, PoolV2, RequestType } from '@blend-capital/blend-sdk';
import { Account, Contract, Keypair, Networks, TransactionBuilder, rpc, xdr } from '@stellar/stellar-sdk';
import { chromium, type Page } from 'playwright';
import record from '../../deployments/testnet-door.json' with { type: 'json' };

const [copies, out] = process.argv.slice(2).map((folder) => resolve(folder));
const { open_pool, door_pool, door, token_usdc, collateral, feed_a, feed_b } = record.contracts;
const network = { rpc: 'https://soroban-testnet.stellar.org', passphrase: Networks.TESTNET };
const server = new rpc.Server(network.rpc);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// One dropped connection should not end the run. This also covers the requests that the toolkits make by themselves.
const fetchOnce = globalThis.fetch;
globalThis.fetch = async (...request) => {
  for (let i = 1; ; i++) try { return await fetchOnce(...request); } catch (e) { if (i === 6) throw e; await sleep(1_000 * i); }
};

// ---------------------------------------------------------------- the prices, set by a second wallet
const setter = Keypair.random();
await server.fundAddress(setter.publicKey());
const account = await server.getAccount(setter.publicKey());
/** Our two test feeds let anybody write these prices. `bad` makes the newest price of XLM 106.74 instead of 1.057. */
async function stage(feed: string, bad: boolean) {
  const call = new Contract(feed).call('stage', xdr.ScVal.scvBool(bad));
  const tx = await server.prepareTransaction(new TransactionBuilder(account, { fee: '1000000', networkPassphrase: network.passphrase }).addOperation(call).setTimeout(120).build());
  tx.sign(setter);
  const done = await server.pollTransaction((await server.sendTransaction(tx)).hash, { attempts: 60 });
  assert.equal(done.status, 'SUCCESS', 'the test feed takes the price');
  while ((await server.getLatestLedger()).sequence <= done.ledger) await sleep(1_000); // a node that is a ledger behind would answer from the old state
}
async function prices(bad: boolean) {
  if (!bad) await stage(feed_b.id, false); // the second source, kept fresh
  await stage(feed_a.id, bad);
  console.log(bad ? '\none false price, 106.74 for XLM instead of 1.057' : '\nnormal prices');
}

// ---------------------------------------------------------------- the app
const wallet = Keypair.random(), user = wallet.publicKey();
await server.fundAddress(user);
const browser = await chromium.launch();
let lastRequest = 0;
const signed: string[] = [];
let whileTheWalletIsOpen = async () => {};

type Copy = 'as-it-is' | 'address-only' | 'patched';
type Form = 'Supply' | 'Borrow' | 'Repay' | 'Withdraw';
async function open(copy: Copy): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 900, height: 800 } });
  await context.route('**/*', async (route) => {
    const { host, pathname } = new URL(route.request().url());
    if (['soroban-testnet.stellar.org', 'horizon-testnet.stellar.org'].includes(host)) { lastRequest = Date.now(); return route.continue(); }
    if (host !== 'localhost') return route.abort();
    await route.fulfill({ path: `${copies}/${copy}${pathname}${pathname.endsWith('/') ? 'index.html' : ''}` }).catch(() => route.fulfill({ status: 404 }));
  });
  await context.routeWebSocket(/.*/, (socket) => { socket.close(); });
  await context.exposeFunction('standIn', async (envelope: string) => {
    await whileTheWalletIsOpen();
    const tx = TransactionBuilder.fromXDR(envelope, network.passphrase);
    tx.sign(wallet);
    signed.push(envelope);
    return tx.toXDR();
  });
  await context.addInitScript((address) => {
    localStorage.setItem('acknowledgeTos', 'true');
    localStorage.setItem('autoConnectWallet', '"hana"');
    const w = window as any;
    w.hanaWallet = { stellar: { getPublicKey: async () => address, signTransaction: ({ xdr }: { xdr: string }) => w.standIn(xdr) } };
  }, user);
  const page = await context.newPage();
  page.setDefaultTimeout(90_000);
  return page;
}
const apps = { 'as-it-is': await open('as-it-is'), 'address-only': await open('address-only'), patched: await open('patched') };

/** Waits until the app has asked the test network nothing for two seconds. */
async function quiet() {
  do await sleep(500); while (Date.now() - lastRequest < 2_000);
}
/** Opens a page of the app and waits until it knows the wallet and has loaded its data. */
async function show(copy: Copy, page: string, pool: string, asset = '') {
  await apps[copy].goto(`http://localhost/${page}/?poolId=${pool}&assetId=${asset}`);
  await apps[copy].locator('#wallet-dropdown-button').waitFor();
  await quiet();
  return apps[copy];
}
/** Types an amount into a form. Returns what the app says below it, or nothing if the user can send. */
async function type(copy: Copy, form: Form, pool: string, asset: string, amount: number, seconds = 60): Promise<string> {
  const app = await show(copy, form.toLowerCase(), pool, asset);
  await app.getByPlaceholder('0', { exact: true }).fill(String(amount));
  const message = app.locator('.MuiAlert-message');
  const says = async () => ((await message.allInnerTexts())[0] ?? '').trim(); // in one go: the message can vanish at any moment
  for (let i = 0; i < seconds && (await says()) === 'Loading estimate...'; i++) await sleep(1_000);
  await quiet();
  const answer = await says();
  assert.equal(await app.getByRole('button', { name: form, exact: true }).isEnabled(), !answer, 'the button works if, and only if, the app has no objection');
  return answer;
}
/** Presses the button of the form and reads the last screen. `asked`: whether the wallet had to sign. */
async function send(copy: Copy, form: Form) {
  const app = apps[copy], before = signed.length;
  await app.getByRole('button', { name: form, exact: true }).click();
  const title = app.getByText(/^Transaction (submitted successfully|submission failed)!$/);
  await title.waitFor({ timeout: 150_000 });
  const screen = title.locator('..'), link = screen.getByRole('link');
  const says = (await screen.innerText()).split('\n').map((l) => l.trim()).filter((l) => l && l !== 'Return' && !l.startsWith('View the'));
  return { says: says.join(' '), hash: (await link.count()) ? (await link.getAttribute('href'))!.split('/').pop()! : '', asked: signed.length > before };
}
const LABEL = {
  'as-it-is': "Blend's app, unchanged, built by us for our test pools. Not Blend's site.",
  'address-only': "Our copy of Blend's app with only the address changed, not Blend's site.",
  patched: "Our changed copy of Blend's app, not Blend's site.",
};
async function picture(copy: Copy, name: string) {
  const shot = (await apps[copy].screenshot()).toString('base64');
  const frame = await browser.newPage({ viewport: { width: 900, height: 100 } });
  await frame.setContent(`<body style="margin:0;background:#fff"><p style="margin:0;padding:10px 16px;font:16px/1.4 sans-serif">${LABEL[copy]} Test network, simulated user.</p><img style="display:block" src="data:image/png;base64,${shot}">`);
  await frame.screenshot({ path: `${out}/${name}.png`, fullPage: true });
  await frame.close();
}

// ---------------------------------------------------------------- what we compare it with
/** The call in a transaction, without the sender's fee and number. */
const callIn = (envelope: string) => (TransactionBuilder.fromXDR(envelope, network.passphrase).operations[0] as any).func.toXDR('base64') as string;
/** The same request, built by Blend's toolkit for this address. */
function callTo(address: string, request_type: RequestType, asset: string, amount: number): string {
  const requests = [{ request_type, address: asset, amount: BigInt(amount * 1e7) }];
  const operation = xdr.Operation.fromXDR(new PoolContractV2(address).submit({ from: user, spender: user, to: user, requests }), 'base64');
  return callIn(new TransactionBuilder(new Account(user, '0'), { fee: '100', networkPassphrase: network.passphrase }).addOperation(operation).setTimeout(0).build().toXDR());
}
async function debt(pool: string): Promise<number> {
  const loaded = await PoolV2.load(network, pool);
  return (await loaded.loadUser(user)).getLiabilitiesFloat(loaded.reserves.get(token_usdc.id)!);
}
const steps: Record<string, unknown>[] = [];
function note(step: { copy: Copy; pool: 'without the lock' | 'with the lock'; what: string; says: string; hash?: string; asked?: boolean }) {
  steps.push(step);
  console.log(`  ${step.copy.padEnd(14)}${step.pool.padEnd(18)}${step.what}\n${''.padEnd(34)}${step.says}${step.hash ? `\n${''.padEnd(34)}https://stellar.expert/explorer/testnet/tx/${step.hash}` : ''}`);
}
const SENT = 'Transaction submitted successfully!', NOT_SENT = 'Transaction submission failed!';
const REFUSED = 'Refused by the lock on this pool. No money has moved. XLM: its price has just jumped, or its two price sources disagree. Try again later.';
const [usdc, xlm] = [token_usdc.id, collateral.id];

/** Types an amount, sends it, and expects that it goes through, as one call to `address`. */
async function goesThrough(copy: Copy, form: 'Supply' | 'Borrow', pool: string, address: string, amount: number) {
  const [asset, symbol, kind] = form === 'Supply' ? [xlm, 'XLM', RequestType.SupplyCollateral] : [usdc, 'sUSDC', RequestType.Borrow];
  assert.equal(await type(copy, form, pool, asset, amount), '', 'the app has no objection');
  let what = `${form} ${amount} ${symbol}`;
  if (form === 'Borrow') {
    const [title, now, then] = (await apps[copy].getByText('Your total borrowed').locator('..').innerText()).split('\n').filter((l) => l.trim());
    what += `, the preview says "${title}: ${now} -> ${then}"`;
    if (address === door.id) await picture(copy, 'honest-loan-before-sending');
  }
  const { says, hash } = await send(copy, form);
  note({ copy, pool: pool === door_pool.id ? 'with the lock' : 'without the lock', what, says, hash });
  assert.equal(says, SENT, 'the app says that it went through');
  assert.equal(callIn(signed.at(-1)!), callTo(address, kind, asset, amount), `the wallet signs one call to ${address}`);
}

mkdirSync(out, { recursive: true });
const pledge = Math.ceil(Number(record.collateral) / 1e7);
const started = new Date().toISOString();
try {
  await prices(false);
  console.log(`simulated user, a new wallet from friendbot: ${user}`);

  for (const copy of ['as-it-is', 'patched'] as const) {
    await goesThrough(copy, 'Supply', open_pool.id, open_pool.id, pledge);
    await goesThrough(copy, 'Borrow', open_pool.id, open_pool.id, 10);
  }

  // What the pool with the lock looks like in the app of today.
  const minimum = async (copy: Copy) => {
    const app = await show(copy, 'dashboard', door_pool.id);
    await app.getByRole('button', { name: 'Borrow', exact: true }).first().click();
    const says = (await app.getByText('Users must have a collateral value of').innerText()).trim();
    note({ copy, pool: 'with the lock', what: 'opens the page of the pool', says });
    return says;
  };
  assert.equal(await minimum('as-it-is'), 'Users must have a collateral value of $1,701.41Z to borrow from this pool', 'the app shows the unreachable number');
  await picture('as-it-is', 'before-minimum');
  assert.equal(await minimum('patched'), 'Users must have a collateral value of $1.00 to borrow from this pool', "the patched app shows the owner's number");
  await goesThrough('as-it-is', 'Supply', door_pool.id, door_pool.id, pledge);
  const before = await type('as-it-is', 'Borrow', door_pool.id, usdc, 10);
  note({ copy: 'as-it-is', pool: 'with the lock', what: 'Borrow 10 sUSDC, not sent', says: before });
  assert.equal(before, 'MinCollateralNotMet', 'the pool turns the app of today away');
  await picture('as-it-is', 'before-loan');
  const stuck = await type('address-only', 'Borrow', door_pool.id, usdc, 10, 45);
  note({ copy: 'address-only', pool: 'with the lock', what: 'Borrow 10 sUSDC, 45 seconds after typing', says: stuck });
  assert.equal(stuck, 'Loading estimate...', 'with only the address changed, the form never gets an estimate');
  await picture('address-only', 'only-the-address');

  // The honest loan.
  await goesThrough('patched', 'Supply', door_pool.id, door.id, pledge);
  await goesThrough('patched', 'Borrow', door_pool.id, door.id, 10);
  await picture('patched', 'honest-loan');

  // The false price is there before the user types.
  await prices(true);
  const refused = await type('patched', 'Borrow', door_pool.id, usdc, 1_000);
  note({ copy: 'patched', pool: 'with the lock', what: 'Borrow 1000 sUSDC, not sent', says: refused });
  assert.equal(refused, REFUSED, 'the app says why, and the button does not work');
  await picture('patched', 'refusal');
  for (const copy of ['as-it-is', 'patched'] as const) await goesThrough(copy, 'Borrow', open_pool.id, open_pool.id, 1_000);

  // The false price comes after the estimate, and the user presses the button.
  await prices(false);
  assert.equal(await type('patched', 'Borrow', door_pool.id, usdc, 10), '', 'the app has no objection');
  await prices(true);
  const late = await send('patched', 'Borrow');
  note({ copy: 'patched', pool: 'with the lock', what: 'Borrow 10 sUSDC, the price turns false before the button is pressed', ...late });
  assert.deepEqual([late.says, late.asked], [`${NOT_SENT} ${REFUSED}`, false], 'the app says why before the wallet opens');

  // The false price comes while the wallet is open. The transaction succeeds and lends nothing.
  await prices(false);
  const owed = await debt(door_pool.id);
  assert.equal(await type('patched', 'Borrow', door_pool.id, usdc, 10), '', 'the app has no objection');
  whileTheWalletIsOpen = () => prices(true);
  const last = await send('patched', 'Borrow');
  whileTheWalletIsOpen = async () => {};
  note({ copy: 'patched', pool: 'with the lock', what: 'Borrow 10 sUSDC, the price turns false while the wallet is open', ...last });
  assert.equal(last.says, `${NOT_SENT} ${REFUSED}`, 'the app does not call this a success');
  assert.equal((await server.getTransaction(last.hash)).status, 'SUCCESS', 'the transaction itself succeeded');
  assert(Math.abs((await debt(door_pool.id)) - owed) < 0.01, 'nothing was lent');
  await picture('patched', 'refusal-after-signing');

  // Paying back and leaving works at the false price too.
  for (const [form, asset, amount] of [['Repay', usdc, 11], ['Withdraw', xlm, 3 * pledge]] as const) {
    assert.equal(await type('patched', form, door_pool.id, asset, amount), '', 'the app has no objection');
    const { says, hash } = await send('patched', form);
    note({ copy: 'patched', pool: 'with the lock', what: `${form} everything, at the false price`, says, hash });
    assert.equal(says, SENT, 'paying back and leaving goes through');
  }
  assert.equal(await debt(door_pool.id), 0, 'no debt is left');

  // More than the ceiling per hour, at normal prices.
  await prices(false);
  await goesThrough('patched', 'Supply', door_pool.id, door.id, 5_000);
  const cap = Number(record.rules.find((r) => r.asset === usdc)!.cap) / 1e7;
  const over = await type('patched', 'Borrow', door_pool.id, usdc, cap + 1);
  note({ copy: 'patched', pool: 'with the lock', what: `Borrow ${cap + 1} sUSDC, the ceiling is ${cap} per hour, not sent`, says: over });
  assert.equal(over, 'This is more of one asset than may leave the pool within an hour. Try less, or try again later.', 'the app names the ceiling');
  console.log(`\nevery check passed: ${steps.length} steps`);
} catch (e) {
  for (const [copy, app] of Object.entries(apps)) await app.screenshot({ path: `${out}/failed-${copy}.png` }).catch(() => {});
  throw e;
} finally {
  writeFileSync(`${out}/run.json`, `${JSON.stringify({ started, finished: new Date().toISOString(), user, pool: door_pool.id, lock: door.id, lock_code_sha256: door.wasm_sha256, pool_without: open_pool.id, steps }, null, 2)}\n`);
  await stage(feed_a.id, false);
  await browser.close();
}
