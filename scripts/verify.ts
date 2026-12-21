// Run through scripts/verify.sh. Compares deployments/testnet.json with the network and with the saved evidence.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chain, TESTNET_HORIZON, envelopeMatches, sha256, sleep } from '../packages/sdk/src/index.ts';
import { EVIDENCE, RECORD, ROOT, type Record_, type TxEntry } from './lib.ts';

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

const txs: [string, TxEntry][] = [
  ...Object.entries(rec.transactions),
  ...(rec.scenario?.steps ?? []).map((s): [string, TxEntry] => [`scenario: ${s.step}`, s.tx]),
  ...(rec.scenario?.setup ?? []).map((t): [string, TxEntry] => [`scenario setup: ${t.note}`, t]),
];
const known = new Set(txs.map(([, t]) => t.hash));

// ---- files in this repo
const REPO_WASM: Record<string, string> = {
  comet: 'deployments/wasm/comet.wasm', emitter: 'deployments/wasm/emitter.wasm', test_feed: 'deployments/wasm/thin_market_oracle.wasm',
  guardian: 'deployments/wasm/firebreak_guardian.wasm', policy_engine: 'deployments/wasm/firebreak_policy.wasm',
  pool: 'vendor/blend-v2/pool.wasm', pool_factory: 'vendor/blend-v2/pool_factory.wasm', backstop: 'vendor/blend-v2/backstop.wasm',
};
for (const [name, path] of Object.entries(REPO_WASM))
  await attempt(`${path} is the ${name} WASM on record`, async () => {
    const h = sha256(readFileSync(join(ROOT, path)));
    return h === rec.contracts[name]?.wasm_sha256 ? null : `file is ${h}, record says ${rec.contracts[name]?.wasm_sha256}`;
  });
for (const [name, c] of Object.entries(rec.contracts))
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
  for (const [name, c] of Object.entries(rec.contracts))
    await attempt(`contract ${name} ${c.id}`, async () => {
      const { executable } = await chain.server.getContractInstance(c.id);
      if (c.wasm_sha256 === null) return executable.type === 'contractExecutableStellarAsset' ? null : 'not a Stellar Asset Contract';
      const h = await chain.wasmHash(c.id);
      return h === c.wasm_sha256 ? null : `network runs ${h}, record says ${c.wasm_sha256}`;
    });
  const id = (n: string) => rec.contracts[n].id;
  await attempt('the pool was deployed by the recorded factory', async () => ((await chain.view(id('pool_factory'), 'is_pool', { pool_address: id('pool') })) ? null : 'is_pool is false'));
  await attempt('the pool admin is the guardian', async () => {
    const admin = await chain.view(id('pool'), 'get_admin');
    return admin === id('guardian') ? null : `admin is ${admin}`;
  });
  await attempt('the policy lane is ready', async () => ((await chain.view(id('guardian'), 'is_ready', { pool: id('pool'), engine: id('policy_engine') })) ? null : 'is_ready is false'));
  for (const [name, t] of txs)
    await attempt(`tx ${t.hash} ${name}`, async () => {
      let r = await fetch(`${TESTNET_HORIZON}/transactions/${t.hash}`);
      for (let i = 0; i < 5 && (r.status === 429 || r.status >= 500); i++) {
        await sleep(3_000);
        r = await fetch(`${TESTNET_HORIZON}/transactions/${t.hash}`);
      }
      if (!r.ok) return `horizon ${r.status}`;
      const b = (await r.json()) as { successful: boolean; ledger: number };
      return b.successful === t.ok && b.ledger === t.ledger ? null : `network has ledger ${b.ledger}, successful=${b.successful}`;
    });
}
console.log(`\n${good} ok, ${bad} failed${offline ? ' (offline: files and envelopes only, the network was not asked)' : ''}`);
process.exitCode = bad ? 1 : 0;
