// Run through scripts/verify.sh. Compares deployments/testnet.json with the network and with the saved evidence.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chain, TESTNET_HORIZON, busy, envelopeMatches, sha256, sleep } from '../packages/sdk/src/index.ts';
import { DEPLOYMENTS, EVIDENCE, FIXED_V2, RECORD, ROOT, type ContractEntry, type Record_, type TxEntry } from './lib.ts';

const args = process.argv.slice(2);
const offline = args.includes('--offline');
const file = args.find((a) => !a.startsWith('--')) ?? RECORD;
const rec: Record_ = JSON.parse(readFileSync(file, 'utf8'));

let bad = 0;
let good = 0;
function report(ok: boolean, what: string, detail = ''): void {
  if (ok) good++;
  else bad++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}${ok || !detail ? '' : `: ${detail}`}`);
}
async function attempt(what: string, run: () => Promise<string | null>): Promise<void> {
  const problem = await run().catch((e) => String(e));
  report(problem === null, what, problem ?? '');
}

/** Twelve at a time: Horizon allows 3,600 requests an hour per address, and one run needs about 200. */
async function inParallel<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items];
  await Promise.all(Array.from({ length: 12 }, async () => {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) await run(item);
  }));
}

const txs: [string, TxEntry][] = [
  ...Object.entries(rec.transactions),
  ...(rec.scenario?.steps ?? []).map((s): [string, TxEntry] => [`scenario: ${s.step}`, s.tx]),
  ...(rec.scenario?.setup ?? []).map((t): [string, TxEntry] => [`scenario setup: ${t.note}`, t]),
];
for (const [i, b] of (rec.scenario?.bot ?? []).entries()) txs.push([`bot run ${i + 1}: bad price`, b.price], [`bot run ${i + 1}: trigger`, b.trigger]);
for (const c of rec.status_admin?.checks ?? []) report(c.ok, `status-admin check ${c.when}: ${c.read}`, c.value);
for (const s of rec.status_admin?.steps ?? []) txs.push([`status-admin: ${s.step}`, s.tx]);
for (const t of rec.status_admin?.setup ?? []) txs.push([`status-admin setup: ${t.note}`, t]);
for (const w of rec.sandbox?.walkthrough ?? []) txs.push([`sandbox: ${w.step}`, w.tx]);
const inside = (where: string, set: Record<string, ContractEntry> = {}) => Object.entries(set).map(([n, c]): [string, ContractEntry] => [`${where}.${n}`, c]);
const contracts = [...Object.entries(rec.contracts), ...inside('sandbox', rec.sandbox?.contracts), ...inside('status_admin', rec.status_admin?.contracts)];
const known = new Set(txs.map(([, t]) => t.hash));

// ---- files in this repo
const REPO_WASM: Record<string, string> = {
  comet: 'comet.wasm', emitter: 'emitter.wasm', test_feed: 'thin_market_oracle.wasm', guardian: 'firebreak_guardian.wasm', policy_engine: 'firebreak_policy.wasm',
  'sandbox.feed': 'thin_market_oracle.wasm', 'sandbox.guardian': 'firebreak_guardian.wasm', 'sandbox.policy_engine': 'firebreak_policy.wasm', 'sandbox.token_usd': 'token.wasm',
  'status_admin.feed': 'thin_market_oracle.wasm', 'status_admin.guardian': 'firebreak_guardian.wasm', 'status_admin.policy_engine': 'firebreak_policy.wasm',
  'status_admin.status_admin': 'vendor/pool-status-admin/pool_status_admin.wasm', 'status_admin.rehearsal': 'vendor/pool-status-admin/pool_status_admin.wasm', 'status_admin.pool': 'vendor/blend-v2/pool.wasm',
  pool: 'vendor/blend-v2/pool.wasm', 'sandbox.pool': 'vendor/blend-v2/pool.wasm', pool_factory: 'vendor/blend-v2/pool_factory.wasm', backstop: 'vendor/blend-v2/backstop.wasm',
};
for (const [name, c] of contracts)
  if (REPO_WASM[name])
    await attempt(`${name} is deployed from ${REPO_WASM[name]}`, async () => {
      const f = REPO_WASM[name];
      const h = sha256(readFileSync(f.startsWith('vendor/') ? join(ROOT, f) : join(DEPLOYMENTS, 'wasm', f)));
      return h === c.wasm_sha256 ? null : `file is ${h}, record says ${c.wasm_sha256}`;
    });
for (const [name, c] of contracts)
  if (c.tx !== null) report(known.has(c.tx), `${name} names a recorded transaction`, c.tx);
for (const [name, t] of txs)
  await attempt(`evidence ${name}`, async () => {
    const f = join(EVIDENCE, `${t.hash}.json`);
    if (!existsSync(f)) return 'file missing';
    const e = JSON.parse(readFileSync(f, 'utf8'));
    if (!envelopeMatches(e.envelopeXdr, t.hash)) return 'the saved envelope has a different hash';
    return e.ledger === t.ledger && (e.status === 'SUCCESS') === t.ok ? null : 'saved ledger or status differs from the record';
  });

// ---- network
if (!offline) {
  const chain = new Chain();
  await chain.assertTestnet();
  await inParallel(contracts, ([name, c]) => attempt(`contract ${name} ${c.id}`, async () => {
    const { executable } = await chain.server.getContractInstance(c.id);
    if (c.wasm_sha256 === null) return executable.type === 'contractExecutableStellarAsset' ? null : 'not a Stellar Asset Contract';
    const h = await chain.wasmHash(c.id);
    return h === c.wasm_sha256 ? null : `network runs ${h}, record says ${c.wasm_sha256}`;
  }));
  await inParallel(Object.entries({ main: rec.contracts, ...(rec.sandbox && { sandbox: rec.sandbox.contracts }) }), async ([where, set]) => {
    const id = (n: string) => set[n].id;
    await attempt(`${where}: the pool was deployed by the recorded factory`, async () => ((await chain.view(rec.contracts.pool_factory.id, 'is_pool', { pool_address: id('pool') })) ? null : 'is_pool is false'));
    await attempt(`${where}: the pool admin is the guardian`, async () => {
      const admin = await chain.view(id('pool'), 'get_admin');
      return admin === id('guardian') ? null : `admin is ${admin}`;
    });
    await attempt(`${where}: the policy lane is ready`, async () => ((await chain.view(id('guardian'), 'is_ready', { pool: id('pool'), engine: id('policy_engine') })) ? null : 'is_ready is false'));
  });
  if (rec.status_admin) {
    const { contracts: set, multisig } = rec.status_admin;
    const sa = set.status_admin;
    await attempt('status_admin: runs the same code as the status-admin of Fixed v2.1 on mainnet', async () => {
      const h = await busy(() => new Chain('https://mainnet.sorobanrpc.com', 'Public Global Stellar Network ; September 2015').wasmHash(FIXED_V2.status_admin));
      return h === sa.wasm_sha256 ? null : `mainnet runs ${h}, record says ${sa.wasm_sha256}`;
    });
    await attempt('status_admin: the pool was deployed by the recorded factory', async () => ((await chain.view(rec.contracts.pool_factory.id, 'is_pool', { pool_address: set.pool.id })) ? null : 'is_pool is false'));
    await attempt('status_admin: the pool admin is the status-admin', async () => {
      const admin = await chain.view(set.pool.id, 'get_admin');
      return admin === sa.id ? null : `admin is ${admin}`;
    });
    for (const [what, contract, view, want] of [
      ['the multisig has the status-admin back', sa, 'get_owner', multisig.account], ['the multisig has the rehearsal contract back', set.rehearsal, 'get_owner', multisig.account],
      ['the DAO of the guardian is the multisig', set.guardian, 'dao', multisig.account], ['the DAO of the engine is the multisig', set.policy_engine, 'dao', multisig.account],
      ['the engine points at the guardian', set.policy_engine, 'guardian', set.guardian.id],
    ] as const) await attempt(`status_admin: ${what}`, async () => {
      const got = await chain.view(contract.id, view);
      return got === want ? null : `${view} is ${got}`;
    });
    await attempt('status_admin: the owner needs 4 of 7 signatures', async () => {
      const a = await (await busy(() => fetch(`${TESTNET_HORIZON}/accounts/${multisig.account}`))).json() as { thresholds: Record<string, number>; signers: { key: string; weight: number }[] };
      const able = a.signers.filter((s) => s.weight > 0);
      const { low_threshold: low, med_threshold: med, high_threshold: high } = a.thresholds;
      const same = able.length === 7 && able.every((s) => s.weight === 1 && multisig.signers.includes(s.key));
      return same && low === 4 && med === 4 && high === 4 ? null : `thresholds ${low}/${med}/${high}, signers ${able.map((s) => s.weight)}`;
    });
  }
  await inParallel(txs, ([name, t]) => attempt(`tx ${t.hash} ${name}`, async () => {
    let r = await busy(() => fetch(`${TESTNET_HORIZON}/transactions/${t.hash}`));
    for (let i = 0; i < 6 && (r.status === 429 || r.status >= 500); i++) {
      await sleep(Math.min(60, Number(r.headers.get('retry-after')) || 2 ** i) * 1000);
      r = await busy(() => fetch(`${TESTNET_HORIZON}/transactions/${t.hash}`));
    }
    if (!r.ok) return `horizon ${r.status}`;
    const b = (await r.json()) as { successful: boolean; ledger: number };
    return b.successful === t.ok && b.ledger === t.ledger ? null : `network has ledger ${b.ledger}, successful=${b.successful}`;
  }));
}
console.log(`\n${good} ok, ${bad} failed${offline ? ' (offline: files and envelopes only, the network was not asked)' : ''}`);
process.exitCode = bad ? 1 : 0;
