// Puts the lock in front of a pool that runs Blend's code, on the test network, in one command. It creates a policy engine and a lock, owned by the pool's admin,
// sets a price policy and an hourly ceiling for every asset of the pool, and hands the lock the pool's admin role. Nothing about the pool's money moves.
//   node scripts/install-lock.ts --pool <id> --second <feed> --dry-run   sends nothing: reads the pool and prints every call with its arguments
//   node scripts/install-lock.ts --pool <id> --second <feed>             sends them, signed with the admin's test network key (~/.config/firebreak/testnet-keys.json)
//     --second <feed>        a second price source with the SEP-40 interface and a price for each asset. Give it twice for two; one that agrees is then enough. Required
//     --ceiling <asset>=<n>  the hourly ceiling of an asset, by symbol (XLM for lumens) or address, in whole tokens. Default: 5% of what the pool holds of it now
//     --wasm <file>          another build of the lock. Default: lock v3, deployments/wasm/firebreak_door_v3.wasm
//   node scripts/install-lock.ts --pool <id> --remove [--dry-run]       takes the lock out again: its owner calls give_back, and is the pool's admin again
// The calls are those of new-pool.ts --plan that concern the lock, in the same order. The record goes to deployments/testnet-install-lock.json, without any key.
import { readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { POOL_STATUS, sha256, type Args } from '../packages/sdk/src/index.ts';
import { CLOSED } from './door-lib.ts';
import { DEPLOYMENTS, ROOT, loadKeys, loadRecord, saveRecord } from './lib.ts';
import { CODE, LATER, LOCK, chain, fees, ownerCall, ownerCalls, show, title, transactions, type Settings } from './new-pool.ts';

const USAGE = 'usage: node scripts/install-lock.ts --pool <id> --second <feed> [--second <feed>] [--ceiling <asset>=<tokens>]... [--wasm <file>] [--dry-run], or --pool <id> --remove [--dry-run]';
/** XLM's numbers in examples/new-pool.json, for every asset: require_ref on refused no honest loan in our ten-user test (docs/TEN-USERS.md). */
const RULE = { band_bps: 750, require_ref: true, min_history: 18 }, MAX_AGE = 1800;
const LOCK_CALLS = ['upload', 'create', 'set_policy', 'set_rule', 'propose_admin', 'install'];
const RECORD = join(DEPLOYMENTS, 'testnet-install-lock.json');
const need = (ok: unknown, why: string): void => { if (!ok) throw new Error(why); };

const { values: o } = parseArgs({ options: { pool: { type: 'string' }, second: { type: 'string', multiple: true }, ceiling: { type: 'string', multiple: true }, wasm: { type: 'string' }, remove: { type: 'boolean' }, 'dry-run': { type: 'boolean' } } });
need(o.pool && (o.remove ? !o.second && !o.ceiling && !o.wasm : o.second?.length), USAGE);
if (!o.remove) o.wasm ??= 'deployments/wasm/firebreak_door_v3.wasm';
const pool = o.pool!, seconds = o.second ?? [];
const signer = (address: string, of: string) => {
  const role = Object.entries(loadKeys()).find(([, k]) => k.publicKey() === address);
  need(role, `none of the test network keys is ${of} ${address}, so nothing was sent`);
  return { name: role![0], key: role![1], address };
};
const ceilings = new Map((o.ceiling ?? []).map((c) => {
  const [asset, n] = c.split('=');
  need(asset && /^\d+$/.test(n ?? ''), `--ceiling ${c}: write it as <asset>=<whole tokens>`);
  return [asset, Number(n)] as const;
}));
if (o.wasm) {
  // shortcut: a file on another drive than the repo can't be read by new-pool.ts, so keep it inside the repo
  const file = relative(ROOT, resolve(o.wasm));
  Object.assign(LOCK, { file, sha256: sha256(readFileSync(join(ROOT, file))) });
  CODE.door = file;
}
await chain.assertTestnet();

if (o.remove) {
  const lock = await chain.view<string>(pool, 'get_admin');
  need(lock.startsWith('C') && (await chain.view<boolean>(lock, 'installed').catch(() => false)), `the pool's admin is ${lock}, not a lock that is in`);
  const owner = await chain.view<string>(lock, 'owner');
  console.log(`The lock ${lock} gives ${pool} back to its owner ${owner}: one call, give_back. It asks no price and has no delay.`);
  if (o['dry-run']) {
    await chain.simulate(await chain.build(owner, await chain.callOp(lock, 'give_back', { to: owner }), '0'), 'give_back');
    console.log('Dry run: the network would take it. Nothing was sent.');
  } else {
    const by = signer(owner, "the lock's owner");
    const { hash } = await chain.invoke(by.key, lock, 'give_back', { to: owner });
    const [admin, { min_collateral }] = await Promise.all([chain.view<string>(pool, 'get_admin'), chain.view<{ min_collateral: bigint }>(pool, 'get_config')]);
    need(admin === owner && min_collateral !== CLOSED, `unexpected: after ${hash} the pool's admin is ${admin} and its min_collateral ${min_collateral}`);
    // The install of this pool keeps its record, and the way out goes into it too.
    const rec = loadRecord<{ pool: string; transactions: object[] } & Record<string, unknown>>(RECORD);
    if (rec?.pool === pool) saveRecord({ ...rec, removed_at: new Date().toISOString(), min_collateral_after: String(min_collateral), transactions: [...rec.transactions, { by: by.name, what: 'give_back on the lock: the owner is the admin again', hash }] }, RECORD);
    console.log(`https://stellar.expert/explorer/testnet/tx/${hash}\nThe owner is the pool's admin again, with the min_collateral it had. The pool lends without the lock now.`);
  }
  process.exit(0);
}

// ---------------------------------------------------------------- what the pool is now
const blend = sha256(readFileSync(join(ROOT, CODE.pool))), code = await chain.wasmHash(pool);
need(code === blend, `${pool} doesn't run Blend's pool code: it has ${code ?? 'no code'}, Blend's is ${blend}`);
const admin = await chain.view<string>(pool, 'get_admin');
need(admin.startsWith('G'), `the pool's admin is ${admin}, a contract. A lock may be in already; its admin has to be an account`);
const config = await chain.view<{ oracle: string; min_collateral: bigint; status: number }>(pool, 'get_config');
need(config.min_collateral !== CLOSED, 'the pool is closed already: its min_collateral is the largest number there is');
const assets = await Promise.all((await chain.view<string[]>(pool, 'get_reserve_list')).map(async (token) => {
  const { config: reserve, data } = await chain.view<{ config: Args & { decimals: number; c_factor: number }; data: { b_supply: bigint; b_rate: bigint } }>(pool, 'get_reserve', { asset: token });
  const name = await chain.view<string>(token, 'symbol'), symbol = name === 'native' ? 'XLM' : name;
  need(reserve.c_factor < 10_000_000, `c_factor of ${symbol} is 100%, so a false price of the pool's own source can get past the lock`);
  const held = Number((data.b_supply * data.b_rate) / 10n ** 12n / 10n ** BigInt(reserve.decimals)); // b_rate has 12 decimals
  const hourly_ceiling = ceilings.get(symbol) ?? ceilings.get(token) ?? Math.floor(held / 20);
  return { symbol, token, held, second_prices: seconds.map((s) => ({ source: { Sep40: [s, { Stellar: token }] }, max_age: MAX_AGE })), price_rule: RULE, hourly_ceiling, reserve } as Settings['assets'][number] & { held: number };
}));
need(assets.length > 0, 'the pool has no assets yet. Add them first: the lock needs a rule for each');
for (const key of ceilings.keys()) need(assets.some((a) => a.symbol === key || a.token === key), `--ceiling ${key}: the pool has no such asset`);
// Only the fields that the lock's calls read are filled in.
const settings = { owner: admin, assets, pool: { oracle: config.oracle }, insurance: { tokens: 0 } } as unknown as Settings;
const made = { ...LATER, pool }, calls = () => ownerCalls(settings, made).filter((s) => LOCK_CALLS.includes(s.call));

console.log(`The lock in front of ${pool}, on Stellar's test network${o['dry-run'] ? '. Dry run: nothing is sent' : ''}
The pool:      Blend's own code, ${POOL_STATUS[config.status] ?? `status ${config.status}`}. Its admin, ${admin}, becomes the owner of the lock
Its price:     ${config.oracle}, which the lock judges
Second price:  ${seconds.join(', ')}${seconds.length > 1 ? ', one that agrees is enough' : ''}, at most ${MAX_AGE / 60} minutes old
The rule:      a price within ${RULE.band_bps / 100}% of its own median and agreed by the second source, ${RULE.min_history} of the 19 earlier prices there
The lock:      ${LOCK.file}, sha256 ${LOCK.sha256}. Not audited`);
for (const a of assets) console.log(`${a.symbol.padEnd(14)} the pool holds ${a.held.toLocaleString('en-US')}. Ceiling ${a.hourly_ceiling.toLocaleString('en-US')} an hour${ceilings.has(a.symbol) || ceilings.has(a.token) ? '' : ', 5% of that'}${a.hourly_ceiling ? '' : ': nothing can be borrowed until you raise it with set_rule'}`);
for (const s of seconds) for (const a of assets) {
  const p = await chain.view<{ price: bigint } | undefined>(s, 'lastprice', { asset: { tag: 'Stellar', values: [a.token] } }).catch(() => 'no answer');
  console.log(`${''.padEnd(14)} ${s.slice(0, 8)}… says for ${a.symbol}: ${typeof p === 'string' ? p : p ? String(p.price) : 'no price yet'}`);
}

if (o['dry-run']) {
  calls().forEach((s, i) => {
    console.log(`\n${i + 1}. ${s.who === 'owner' ? 'The owner' : 'Anyone'}: ${title(s)}\n   ${s.what}`);
    const on = s.call === 'upload' ? { file: CODE[s.on], sha256: sha256(readFileSync(join(ROOT, CODE[s.on]))) } : s.call === 'create' ? { file: CODE[s.on], ...s.args } : { contract: s.on === 'pool' ? pool : made[s.on as 'engine' | 'door'], ...s.args };
    for (const [k, v] of Object.entries(on)) console.log(`     ${k.padEnd(20)}${show(v)}`);
  });
  console.log(`\n${calls().length} calls. Run it again without --dry-run to send them.`);
} else {
  const by = signer(admin, "the pool's admin");
  console.log(`\nSigned by the test network key "${by.name}"`);
  for (const i of calls().keys()) {
    const s = calls()[i]; // asked again each time: the call before may have made an address
    // shortcut: create's salt comes from this label, so the pool is in it. A second install by the same owner on the same pool needs another label
    await ownerCall(s, `${i + 1}. ${title(s)}${s.call === 'create' ? ` for ${pool.slice(0, 6)}` : ''}`, by, settings, made);
  }
  const [now, closed, installed] = await Promise.all([chain.view<string>(pool, 'get_admin'), chain.view<{ min_collateral: bigint }>(pool, 'get_config'), chain.view<boolean>(made.door, 'installed')]);
  need(now === made.door && closed.min_collateral === CLOSED && installed, `unexpected: the pool's admin is ${now}, its min_collateral ${closed.min_collateral}, installed ${installed}`);
  const file = RECORD;
  saveRecord({
    network: 'testnet', installed_at: new Date().toISOString(), command: `node scripts/install-lock.ts --pool ${pool} ${seconds.map((s) => `--second ${s}`).join(' ')}${[...ceilings].map(([k, n]) => ` --ceiling ${k}=${n}`).join('')}`,
    pool, owner: admin, owner_key: by.name, lock_wasm: LOCK, contracts: { engine: made.engine, lock: made.door, price_source: config.oracle, second_price_sources: seconds },
    rules: assets.map(({ symbol, token, hourly_ceiling }) => ({ symbol, token, hourly_ceiling, ...RULE, max_age: MAX_AGE })), fees_xlm: fees / 1e7, transactions,
  }, file);
  console.log(`\nThe lock ${made.door} is the pool's admin, and the pool lends only through it. ${transactions.length} transactions, ${(fees / 1e7).toFixed(2)} test XLM in fees. Record: ${file}
To take it out again: node scripts/install-lock.ts --pool ${pool} --remove`);
}
