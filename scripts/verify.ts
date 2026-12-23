// Run through scripts/verify.sh. Compares deployments/testnet.json with the network and with the saved evidence.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Chain, RequestType, TESTNET_HORIZON, busy, envelopeMatches, evidenceHash, onChainError, readIncident, scValToNative, sha256, sleep, xdr, type EvidenceInput, type Incident,
} from '../packages/sdk/src/index.ts';
import { DEPLOYMENTS, EVIDENCE, FIXED_V2, RECORD, ROOT, callOf, creationOf, type ContractEntry, type Record_, type TxEntry } from './lib.ts';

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
for (const s of rec.twins?.steps ?? []) txs.push([`twins ${s.pool}: ${s.step}`, s.tx]);
for (const t of rec.twins?.setup ?? []) txs.push([`twins setup: ${t.note}`, t]);
for (const [i, r] of (rec.twins?.race?.rounds ?? []).entries()) txs.push([`race ${i + 1}: bad price`, r.price], [`race ${i + 1}: attack`, r.borrow], [`race ${i + 1}: trigger`, r.trigger]);
const inside = (where: string, set: Record<string, ContractEntry> = {}) => Object.entries(set).map(([n, c]): [string, ContractEntry] => [`${where}.${n}`, c]);
const contracts = [...Object.entries(rec.contracts), ...inside('sandbox', rec.sandbox?.contracts), ...inside('status_admin', rec.status_admin?.contracts), ...inside('twins', rec.twins?.contracts)];
const known = new Set(txs.map(([, t]) => t.hash));

// ---- files in this repo
const REPO_WASM: Record<string, string> = {
  comet: 'comet.wasm', emitter: 'emitter.wasm', test_feed: 'thin_market_oracle.wasm', guardian: 'firebreak_guardian.wasm', policy_engine: 'firebreak_policy.wasm',
  'sandbox.feed': 'thin_market_oracle.wasm', 'sandbox.guardian': 'firebreak_guardian.wasm', 'sandbox.policy_engine': 'firebreak_policy.wasm', 'sandbox.token_usd': 'token.wasm',
  'status_admin.feed': 'thin_market_oracle.wasm', 'status_admin.guardian': 'firebreak_guardian.wasm', 'status_admin.policy_engine': 'firebreak_policy.wasm',
  'status_admin.foreign_guardian': 'firebreak_guardian.wasm',
  'status_admin.status_admin': 'vendor/pool-status-admin/pool_status_admin.wasm', 'status_admin.rehearsal': 'vendor/pool-status-admin/pool_status_admin.wasm', 'status_admin.pool': 'vendor/blend-v2/pool.wasm',
  'twins.feed': 'thin_market_oracle.wasm', 'twins.token_usdc': 'token.wasm', 'twins.token_xlm': 'token.wasm', 'twins.control_pool': 'vendor/blend-v2/pool.wasm',
  'twins.protected_pool': 'vendor/blend-v2/pool.wasm', 'twins.protected_guardian': 'firebreak_guardian.wasm', 'twins.protected_policy_engine': 'firebreak_policy.wasm',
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
let unnamed = 0;
// A contract made from other code first and upgraded later could carry planted storage, and its code hash would still be right.
const DAO_OF: Record<string, string> = { status_admin: rec.status_admin?.multisig.account ?? '' };
for (const [name, c] of contracts) {
  const [where, inner] = name.includes('.') ? name.split('.') : ['', name];
  const role = /^(?:protected_)?(guardian|policy_engine)$/.exec(inner)?.[1] ?? (inner === 'foreign_guardian' ? 'foreign' : null);
  if (!role) continue;
  await attempt(`${name} was created from this code, with the right owner`, async () => {
    const made = creationOf(JSON.parse(readFileSync(join(EVIDENCE, `${c.tx}.json`), 'utf8')).envelopeXdr);
    if (!made || made.id !== c.id) return `${c.tx} did not create it`;
    if (made.wasm !== c.wasm_sha256) return `it started as ${made.wasm}`;
    const dao = role === 'foreign' ? rec.accounts.dao : DAO_OF[where] || rec.accounts.dao;
    const guardian = contracts.find(([n]) => n === name.replace('policy_engine', 'guardian'))?.[1].id;
    const want = role === 'policy_engine' ? [dao, guardian] : [dao, null];
    return JSON.stringify(made.args.map((a) => a ?? null)) === JSON.stringify(want) ? null : `its constructor got ${JSON.stringify(made.args)}`;
  });
}
for (const [name, t] of txs)
  await attempt(`evidence ${name}`, async () => {
    const f = join(EVIDENCE, `${t.hash}.json`);
    if (!existsSync(f)) return 'file missing';
    const e = JSON.parse(readFileSync(f, 'utf8'));
    if (!envelopeMatches(e.envelopeXdr, t.hash)) return 'the saved envelope has a different hash';
    if (e.ledger !== t.ledger || (e.status === 'SUCCESS') !== t.ok) return 'saved ledger or status differs from the record';
    // The hash covers the envelope, so what it calls is proven. Records from before 24 Dec 2026 don't name the call.
    const { call, on } = callOf(e.envelopeXdr);
    if (!t.call) unnamed++;
    else if (call !== t.call || on !== t.on) return `it calls ${call} on ${on}, the record says ${t.call} on ${t.on}`;
    const error = t.ok ? null : onChainError(e.diagnosticEventsXdr);
    return error === (t.error ?? null) ? null : `the saved events say ${error}, the record says ${t.error}`;
  });
if (unnamed) console.log(`     ${unnamed} transactions don't say in the record what they call`);

// ---- the numbers behind the main pool's freeze, from the signed price transactions alone
let evidence: { id: number; hash: string } | null = null;
const frozen = rec.scenario?.steps.find((s) => s.tx.ok && /^Trigger in Active mode/.test(s.step))?.tx;
if (frozen) {
  const saved = (t: TxEntry) => JSON.parse(readFileSync(join(EVIDENCE, `${t.hash}.json`), 'utf8'));
  const meta = xdr.TransactionMeta.fromXDR(saved(frozen).resultMetaXdr, 'base64') as unknown as { v4: { sorobanMeta: { returnValue: xdr.ScVal } } };
  const incident = scValToNative(meta.v4.sorobanMeta.returnValue) as Incident;
  if (!incident.evidence_hash) console.log('     this engine is from before 24 Dec 2026 and stores no evidence hash');
  else await attempt('the evidence hash of the main freeze follows from the recorded prices and policy', async () => {
    const calls = txs.map(([, t]) => t).filter((t, i, all) => t.ok && t.ledger <= frozen.ledger && all.findIndex((o) => o.hash === t.hash) === i).map((t) => ({ t, ...callOf(saved(t).envelopeXdr) }));
    const asset = rec.contracts.token_ustry.id;
    const rounds = calls.filter((c) => c.on === rec.contracts.test_feed.id && c.call === 'set_price' && (c.args![0] as string[])[1] === asset)
      .map((c) => ({ price: c.args![1] as bigint, timestamp: c.args![2] as bigint })).sort((a, b) => Number(b.timestamp - a.timestamp));
    const written = calls.filter((c) => c.on === rec.contracts.policy_engine.id && c.call === 'set_policy').sort((a, b) => b.t.ledger - a.t.ledger)[0];
    const policy = written.args![2] as EvidenceInput['policy'];
    const hash = evidenceHash({ opened_ts: incident.opened_ts, resolution: 300n, policy, rounds: rounds.slice(0, Math.max(policy.normal_rounds, policy.records + 1)) });
    evidence = { id: incident.id, hash };
    const stored = Buffer.from(incident.evidence_hash!).toString('hex');
    return hash === stored ? null : `recomputed ${hash}, the engine stored ${stored}`;
  });
}

// ---- the pool that copies Fixed v2.1 runs at level 4
const steps4 = rec.status_admin?.steps ?? [];
if (steps4.some((s) => /at level 4/.test(s.step)))
  await attempt('status_admin: the policy asks for level 4, each freeze reached it, and Firebreak alone set it', async () => {
    const written = steps4.find((s) => s.tx.call === 'set_policy')!.tx;
    const { level } = callOf(JSON.parse(readFileSync(join(EVIDENCE, `${written.hash}.json`), 'utf8')).envelopeXdr).args![2] as { level: number };
    const freezes = steps4.filter((s) => s.tx.call === 'trigger' && /^Active incident/.test(s.observed));
    return level === 4 && freezes.length === 3 && freezes.every((s) => s.tx.ok && s.pool_status.startsWith('4 ')) ? null : `level ${level}, freezes ${freezes.map((s) => s.pool_status)}`;
  });

// ---- the twins table, from the signed transactions alone
if (rec.twins?.summary) {
  const { summary, loans, steps = [], contracts: set, race } = rec.twins;
  type Ask = { address: string; amount: bigint; request_type: number };
  const asks = (t: TxEntry) => {
    const { call, on, args = [] } = callOf(JSON.parse(readFileSync(join(EVIDENCE, `${t.hash}.json`), 'utf8')).envelopeXdr);
    return call === 'submit' ? { on, asks: (args[3] as Ask[]).filter((r) => r.request_type === RequestType.Borrow) } : { on, asks: [] };
  };
  const same = (a: Ask, i: number) => a.address === set[loans[i].token].id && String(a.amount) === loans[i].amount;
  const usd = (is: number[]) => Math.round(is.reduce((n, i) => n + loans[i].usd, 0) * 100) / 100;
  for (const p of ['control', 'protected'] as const)
    await attempt(`twins: the ${p} pool was asked for February's loans in order, and its row in the table adds up`, async () => {
      const mine = steps.filter((s) => s.part === 'attack' && s.pool === p && s.loan !== undefined).sort((a, b) => a.tx.ledger - b.tx.ledger);
      if (mine.length !== loans.length) return `${mine.length} loans recorded`;
      for (const [i, s] of mine.entries()) {
        const a = asks(s.tx);
        if (s.loan !== i || a.on !== set[`${p}_pool`].id || a.asks.length !== 1 || !same(a.asks[0], i)) return `${s.tx.hash} is not loan ${i + 1} on this pool`;
        if (s.tx.ok !== (p === 'control') || (!s.tx.ok && s.tx.error !== 'contract #1206')) return `${s.tx.hash} ended differently`;
      }
      const [lent, refused] = [true, false].map((ok) => usd(mine.filter((s) => s.tx.ok === ok).map((s) => s.loan!)));
      return lent === summary[p].lent_usd && refused === summary[p].refused_usd ? null : `lent ${lent}, refused ${refused}`;
    });
  if (race) await attempt('twins: every race asked for all three loans, and the winners and the amount add up', async () => {
    for (const r of race.rounds) {
      const a = asks(r.borrow);
      if (a.on !== set.protected_pool.id || a.asks.length !== loans.length || !a.asks.every(same)) return `${r.borrow.hash} is not the attack`;
      if ((r.winner === 'attacker') !== r.borrow.ok || r.price.ledger > Math.min(r.borrow.ledger, r.trigger.ledger)) return `${r.borrow.hash} has the wrong winner or order`;
    }
    const won = race.rounds.filter((r) => r.borrow.ok).length;
    const lent = Math.round(won * usd([0, 1, 2]) * 100) / 100;
    return won === race.attacker_won && race.rounds.length - won === race.firebreak_won && lent === race.lent_usd ? null : `the attacker won ${won} and got ${lent}`;
  });
}

// ---- network
if (!offline) {
  const chain = new Chain();
  await chain.assertTestnet();
  if (evidence) {
    const { id, hash } = evidence as { id: number; hash: string };
    await attempt('the engine still holds the same evidence hash', async () => {
      const h = (await readIncident(chain, rec.contracts.policy_engine.id, id))?.evidence_hash;
      return h && Buffer.from(h).toString('hex') === hash ? null : `it holds ${h && Buffer.from(h).toString('hex')}`;
    });
  }
  await inParallel(contracts, ([name, c]) => attempt(`contract ${name} ${c.id}`, async () => {
    if (c.wasm_sha256 === null) {
      const { executable } = await chain.server.getContractInstance(c.id);
      return executable.type === 'contractExecutableStellarAsset' ? null : 'not a Stellar Asset Contract';
    }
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
  if (rec.twins) {
    const id = (n: string) => rec.twins!.contracts[n].id;
    const pools = ['control_pool', 'protected_pool'].map(id);
    await attempt('twins: both pools have the same factory, feed, limits and reserves', async () => {
      const read = async (p: string) => {
        if (!(await chain.view(rec.contracts.pool_factory.id, 'is_pool', { pool_address: p }))) return 'not from the recorded factory';
        const { status: _, ...config } = await chain.view<Record<string, unknown>>(p, 'get_config');
        const assets = await chain.view<string[]>(p, 'get_reserve_list');
        const reserves = await Promise.all(assets.map(async (asset) => (await chain.view<{ config: unknown }>(p, 'get_reserve', { asset })).config));
        return JSON.stringify({ config, assets, reserves }, (_k, v) => (typeof v === 'bigint' ? String(v) : v));
      };
      const [a, b] = await Promise.all(pools.map(read));
      return a === b && a.includes(id('feed')) ? null : `${a} and ${b}`;
    });
    await attempt('twins: only the protected pool has a guardian, and it is ready', async () => {
      const [a, b] = await Promise.all(pools.map((p) => chain.view(p, 'get_admin')));
      if (a !== rec.accounts.dao || b !== id('protected_guardian')) return `admins are ${a} and ${b}`;
      return (await chain.view(id('protected_guardian'), 'is_ready', { pool: pools[1], engine: id('protected_policy_engine') })) ? null : 'is_ready is false';
    });
  }
  // Horizon doesn't keep the contract's error, and the RPC only for about a week.
  const failed = txs.filter(([, t]) => !t.ok);
  let forgotten = 0;
  await inParallel(failed, ([name, t]) => attempt(`error ${t.hash} ${name}`, async () => {
    const r = await chain.server._getTransaction(t.hash);
    if (r.status === 'NOT_FOUND') { forgotten++; return null; }
    const error = onChainError(r.diagnosticEventsXdr ?? []);
    return error === t.error ? null : `the network says ${error}, the record says ${t.error}`;
  }));
  if (forgotten) console.log(`     ${forgotten} of ${failed.length} errors could only be compared with the saved evidence, because the RPC no longer has them`);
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
