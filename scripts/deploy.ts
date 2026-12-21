// Run through scripts/deploy-testnet.sh. Every step is recorded in deployments/testnet.json and skipped on the next run.
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import {
  Asset, Chain, Operation, POOL_STATUS, PASSPHRASE, RequestType, SorobanDataBuilder, TransactionBuilder,
  contract, deployOp, rpc, scValToNative, sha256, stellarAsset, xdr, type Args,
} from '../packages/sdk/src/index.ts';
import { DEPLOYMENTS, EVIDENCE, RECORD, ROLES, ROOT, chainTime, fund, keep, loadKeys, loadRecord, saveRecord, type Role } from './lib.ts';

const UNIT = 10_000_000n; // 7 decimals, all test tokens
export const PRICE = 10n ** 14n; // the feed uses 14 decimals, like Reflector
const wasmFile = (p: string) => readFileSync(join(ROOT, p));

// Blend files must be these exact builds: the pool, factory and backstop are the mainnet ones in vendor/.
const WASM: Record<string, { path: string; sha256: string }> = {
  comet: { path: 'deployments/wasm/comet.wasm', sha256: '8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36' },
  emitter: { path: 'deployments/wasm/emitter.wasm', sha256: '438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89' },
  backstop: { path: 'vendor/blend-v2/backstop.wasm', sha256: 'c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2' },
  pool_factory: { path: 'vendor/blend-v2/pool_factory.wasm', sha256: '31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9' },
  pool: { path: 'vendor/blend-v2/pool.wasm', sha256: 'a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e' },
  test_feed: { path: 'deployments/wasm/thin_market_oracle.wasm', sha256: '01be6d6c297b4659a6111f9f72e5aff1a7eaa2f109e49ea7aa01ab2a57c36fe4' },
};

// Built from contracts/ by deploy-testnet.sh, so their hashes are read from the files, not pinned here.
for (const [name, file] of [['guardian', 'firebreak_guardian'], ['policy_engine', 'firebreak_policy']]) {
  const path = `deployments/wasm/${file}.wasm`;
  WASM[name] = { path, sha256: sha256(wasmFile(path)) };
}

const chain = new Chain();
await chain.assertTestnet();
const keys = loadKeys();
const pub = (r: Role) => keys[r].publicKey();

if (process.argv.includes('--fresh') && existsSync(RECORD)) {
  const dir = join(DEPLOYMENTS, 'archive', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true });
  renameSync(RECORD, join(dir, 'testnet.json'));
  if (existsSync(EVIDENCE)) renameSync(EVIDENCE, join(dir, 'evidence'));
  console.log(`previous record moved to ${dir}`);
}
const rec = loadRecord() ?? {
  network: 'testnet' as const, passphrase: PASSPHRASE, salt: randomBytes(16).toString('hex'),
  accounts: Object.fromEntries(ROLES.map((r) => [r, pub(r)])), contracts: {}, transactions: {},
};
for (const r of ROLES) if (rec.accounts[r] !== pub(r)) throw new Error(`the ${r} key is not the one in ${RECORD}; restore the key file or use --fresh`);
const first = Object.values(rec.contracts).find((c) => c.wasm_sha256);
if (first && (await chain.wasmHash(first.id)) === null) throw new Error(`${first.id} is gone, so testnet was probably reset; run again with --fresh`);

for (const n of ['guardian', 'policy_engine'])
  if (rec.contracts[n] && rec.contracts[n].wasm_sha256 !== WASM[n].sha256) throw new Error(`the ${n} WASM changed since it was deployed; run with --fresh`);

const id = (name: string) => rec.contracts[name].id;
const saltFor = (name: string) => Buffer.from(sha256(Buffer.from(`${rec.salt}/${name}`)), 'hex');

async function step(name: string, run: () => Promise<Awaited<ReturnType<Chain['submit']>>>, note?: string) {
  if (rec.transactions[name]) return;
  const sent = await run();
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec);
  console.log(`  ${name.padEnd(34)} ${sent.hash}`);
}
const invoke = (step_: string, role: Role, contractName: string, fn: string, args: Args = {}, note?: string) =>
  step(step_, () => chain.invoke(keys[role], id(contractName), fn, args), note);

async function upload(name: string): Promise<void> {
  const wasm = wasmFile(WASM[name].path);
  if (sha256(wasm) !== WASM[name].sha256) throw new Error(`${WASM[name].path} is not the expected build`);
  await step(`upload_${name}`, () => chain.send(keys.deployer, Operation.uploadContractWasm({ wasm }), `upload ${name}`));
}
function constructorArgs(name: string, args: Args) {
  const spec = contract.Spec.fromWasm(wasmFile(WASM[name].path));
  return spec.funcs().some((f) => f.name.toString() === '__constructor') ? spec.funcArgsToScVals('__constructor', args) : [];
}
/** The ID a deploy will produce, from simulating it. The factory and the backstop each need the other's. */
async function predict(name: string, args: Args): Promise<string> {
  const op = deployOp(pub('deployer'), WASM[name].sha256, saltFor(name), constructorArgs(name, args));
  const sim = await chain.simulate(await chain.build(pub('deployer'), op), `predict ${name}`);
  return scValToNative(sim.result!.retval);
}
async function deploy(name: string, args: Args, note?: string): Promise<void> {
  if (rec.contracts[name]) return;
  const sent = await chain.send(keys.deployer, deployOp(pub('deployer'), WASM[name].sha256, saltFor(name), constructorArgs(name, args)), `deploy ${name}`);
  rec.transactions[`deploy_${name}`] = keep(sent);
  rec.contracts[name] = { id: String(sent.value), wasm_sha256: WASM[name].sha256, tx: sent.hash, ...(note && { note }) };
  saveRecord(rec);
  console.log(`  ${name.padEnd(34)} ${rec.contracts[name].id}`);
}

console.log('accounts');
for (const r of ROLES) await fund(chain, pub(r));

console.log('test tokens');
const TOKENS = { token_blnd: 'tBLND', token_usdc: 'tUSDC', token_ustry: 'tUSTRY' };
for (const [name, code] of Object.entries(TOKENS)) {
  const asset = new Asset(code, pub('deployer'));
  if (!rec.contracts[name]) {
    const sac = asset.contractId(PASSPHRASE);
    // same key, new record: the token contract is still there from last time
    const exists = await chain.server.getContractInstance(sac).then(() => true, () => false);
    const sent = exists ? null : await chain.send(keys.deployer, Operation.createStellarAssetContract({ asset }), `deploy ${code}`);
    if (sent) rec.transactions[`deploy_${name}`] = keep(sent);
    rec.contracts[name] = { id: sac, wasm_sha256: null, tx: sent?.hash ?? null, note: `Test token ${code}, issued by the deployer. Stellar Asset Contract, no WASM. Worth nothing.` };
    saveRecord(rec);
  }
}
for (const [role, code, name, amount] of [
  ['supplier', 'tUSDC', 'token_usdc', 1_000_000n * UNIT], ['borrower', 'tUSDC', 'token_usdc', 1_000n * UNIT], ['borrower', 'tUSTRY', 'token_ustry', 10_000n * UNIT],
] as const) {
  await step(`trust_${code}_${role}`, async () => {
    const tx = await chain.build(pub(role), Operation.changeTrust({ asset: new Asset(code, pub('deployer')) }));
    tx.sign(keys[role]);
    return chain.submit(tx);
  });
  await invoke(`mint_${code}_${role}`, 'deployer', name, 'mint', { to: pub(role), amount });
}

console.log('Blend v2');
for (const n of Object.keys(WASM)) await upload(n);
await deploy('comet', {}, 'BLND:USDC 80/20 pool whose LP token is the backstop token');
const tokens = [id('token_blnd'), id('token_usdc')];
const allow = 6_000_000n * UNIT;
const expiry = (await chain.server.getLatestLedger()).sequence + 17_280;
for (const t of ['token_blnd', 'token_usdc'])
  await invoke(`approve_${t}_comet`, 'deployer', t, 'approve', { from: pub('deployer'), spender: id('comet'), amount: allow, live_until_ledger: expiry, expiration_ledger: expiry });
await invoke('comet_init', 'deployer', 'comet', 'init', {
  controller: pub('deployer'), tokens, weights: [8_000_000n, 2_000_000n], balances: [1_000n * UNIT, 25n * UNIT], swap_fee: 30_000n,
});
const LP = 50_000n * UNIT;
await invoke('comet_join', 'deployer', 'comet', 'join_pool', { pool_amount_out: LP, max_amounts_in: [500_001n * UNIT, 12_501n * UNIT], user: pub('deployer') });

await deploy('emitter', {});
const factoryArgs = (backstop: string) => ({ pool_init_meta: { backstop, blnd_id: id('token_blnd'), pool_hash: Buffer.from(WASM.pool.sha256, 'hex') } });
const backstopArgs = (pool_factory: string) => ({
  backstop_token: id('comet'), emitter: id('emitter'), blnd_token: id('token_blnd'), usdc_token: id('token_usdc'), pool_factory, drop_list: [],
});
if (!rec.contracts.backstop) {
  const backstop = await predict('backstop', backstopArgs(id('comet')));
  await deploy('pool_factory', factoryArgs(backstop));
  await deploy('backstop', backstopArgs(id('pool_factory')));
  if (id('backstop') !== backstop) throw new Error(`backstop is ${id('backstop')}, but the factory was told ${backstop}`);
}
await invoke('emitter_initialize', 'deployer', 'emitter', 'initialize', { blnd_token: id('token_blnd'), backstop: id('backstop'), backstop_token: id('comet') });

console.log('price feed (TEST ONLY: the deployer sets every price)');
const RESOLUTION = 300;
await deploy('test_feed', { admin: pub('deployer'), base: { tag: 'Other', values: ['USD'] }, decimals: 14, resolution: RESOLUTION },
  'TEST FEED. SEP-40 interface, but the deployer writes the prices by hand. Not an oracle.');
const now = Math.floor((await chainTime(chain)) / RESOLUTION) * RESOLUTION;
await invoke('price_usdc', 'deployer', 'test_feed', 'set_price', { asset: stellarAsset(id('token_usdc')), price: PRICE, timestamp: BigInt(now) });
for (let i = 12; i >= 0; i--)
  await invoke(`price_ustry_${String(13 - i).padStart(2, '0')}`, 'deployer', 'test_feed', 'set_price',
    { asset: stellarAsset(id('token_ustry')), price: (1057n * PRICE) / 1000n, timestamp: BigInt(now - i * RESOLUTION) });

console.log('lending pool');
if (!rec.contracts.pool) {
  const sent = await chain.invoke(keys.dao, id('pool_factory'), 'deploy', {
    admin: pub('dao'), name: 'Firebreak test pool', salt: saltFor('pool'), oracle: id('test_feed'),
    backstop_take_rate: 1_000_000, max_positions: 4, min_collateral: 0n,
  });
  rec.transactions.deploy_pool = keep(sent);
  rec.contracts.pool = { id: String(sent.value), wasm_sha256: WASM.pool.sha256, tx: sent.hash, note: 'Real Blend v2 pool WASM, deployed by our own copy of the Blend factory' };
  saveRecord(rec);
}
const reserve = { decimals: 7, util: 5_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 300_000, r_two: 2_000_000, r_three: 10_000_000, reactivity: 50, supply_cap: 10n ** 18n, enabled: true };
for (const [name, index, factors] of [
  ['token_usdc', 0, { c_factor: 9_500_000, l_factor: 9_500_000 }], ['token_ustry', 1, { c_factor: 9_000_000, l_factor: 9_000_000 }],
] as const) {
  await invoke(`queue_reserve_${name}`, 'dao', 'pool', 'queue_set_reserve', { asset: id(name), metadata: { ...reserve, ...factors, index } });
  await invoke(`set_reserve_${name}`, 'dao', 'pool', 'set_reserve', { asset: id(name) });
}
await invoke('backstop_deposit', 'deployer', 'backstop', 'deposit', { from: pub('deployer'), pool_address: id('pool'), amount: LP });
await invoke('pool_set_on_ice', 'dao', 'pool', 'set_status', { pool_status: 3 }, 'leaves Setup');
await invoke('pool_update_status', 'dao', 'pool', 'update_status', {}, 'Blend checks the backstop and sets Active');

const submit = (role: Role, token: string, amount: bigint, request_type: number): Args =>
  ({ from: pub(role), spender: pub(role), to: pub(role), requests: [{ address: id(token), amount, request_type }] });
await invoke('supply_usdc', 'supplier', 'pool', 'submit', submit('supplier', 'token_usdc', 1_000_000n * UNIT, RequestType.Supply));
await invoke('supply_collateral', 'borrower', 'pool', 'submit', submit('borrower', 'token_ustry', 1_000n * UNIT, RequestType.SupplyCollateral));
await invoke('first_borrow', 'borrower', 'pool', 'submit', submit('borrower', 'token_usdc', 100n * UNIT, RequestType.Borrow), 'proof that the pool lends');

console.log('Firebreak');
await deploy('guardian', { dao: pub('dao'), policy_engine: undefined }, 'Admin of the pool. The DAO on testnet is a plain account, not a governor.');
await deploy('policy_engine', { dao: pub('dao'), guardian: id('guardian') });
await invoke('guardian_set_engine', 'dao', 'guardian', 'set_policy_engine', { engine: id('policy_engine') });
await invoke('guardian_set_target', 'dao', 'guardian', 'set_target', { pool: id('pool'), enabled: true });
await invoke('pool_propose_guardian', 'dao', 'pool', 'propose_admin', { new_admin: id('guardian') }, 'hand-over, step 1');
await invoke('guardian_accept_pool', 'dao', 'guardian', 'accept_pool_admin', { pool: id('pool') }, 'hand-over, step 2');
const admin = await chain.view(id('pool'), 'get_admin');
if (admin !== id('guardian')) throw new Error(`pool admin is ${admin}, not the guardian`);

// New entries live only about 7 days on testnet. Keep everything the pool, the feed and Firebreak read alive for 60.
await step('extend_ttl', async () => {
  const reads: [string, string, Args][] = [
    ['pool', 'submit', submit('borrower', 'token_usdc', UNIT, RequestType.Borrow)], ['pool', 'submit', submit('supplier', 'token_usdc', UNIT, RequestType.Withdraw)],
    ['backstop', 'pool_data', { pool: id('pool') }], ['pool_factory', 'is_pool', { pool_address: id('pool') }], ['emitter', 'get_backstop', {}],
    ['comet', 'get_total_supply', {}], ['guardian', 'is_ready', { pool: id('pool'), engine: id('policy_engine') }], ['policy_engine', 'dao', {}],
    ['token_blnd', 'decimals', {}], ['token_ustry', 'decimals', {}],
  ];
  const entries = new Map<string, xdr.LedgerKey>();
  for (const [name, fn, args] of reads) {
    const role = args.from === pub('supplier') ? 'supplier' : 'borrower';
    const { transactionData } = await chain.simulate(await chain.build(pub(role), await chain.callOp(id(name), fn, args)), fn);
    for (const k of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()])
      if (k.type === 'contractData' || k.type === 'contractCode') entries.set(k.toXDR('base64'), k);
  }
  const op = Operation.extendFootprintTtl({ extendTo: 60 * 17_280 });
  const bare = await chain.build(pub('deployer'), op);
  const data = new SorobanDataBuilder().setReadOnly([...entries.values()]).build();
  const tx = TransactionBuilder.cloneFrom(bare, { fee: '10000', sorobanData: data }).build();
  const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, 'extend_ttl')).build();
  ready.sign(keys.deployer);
  const sent = await chain.submit(ready);
  if (!sent.ok) throw new Error(`extend_ttl failed: ${sent.hash}`);
  return sent;
}, 'testnet entries would otherwise expire after about a week');

const cfg = await chain.view<{ status: number }>(id('pool'), 'get_config');
const positions = await chain.view(id('pool'), 'get_positions', { address: pub('borrower') });
console.log(`pool ${id('pool')} is ${POOL_STATUS[cfg.status]}; admin is the guardian ${admin}`);
console.log('borrower positions:', positions);
