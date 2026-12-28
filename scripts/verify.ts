// Run through scripts/verify.sh. Compares deployments/testnet.json with the network and with the saved evidence.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  Address, Chain, Keypair, Mode, RequestType, TESTNET_HORIZON, busy, envelopeMatches, evidenceHash, onChainError, readIncident, scValToNative, sha256, sleep, xdr, type EvidenceInput, type Incident, type Sent,
} from '../packages/sdk/src/index.ts';
import { DEPLOYMENTS, EVIDENCE, FIXED_V2, RECORD, ROOT, callOf, creationOf, loadRecord, type ContractEntry, type Record_, type TxEntry } from './lib.ts';
import { loadEvidence } from './evidence.ts';
import { HEADLINE, LOCKS, NOT_COVERED, WORST_RECORD, gotOf, type WorstRecord } from './worst-price-log.ts';
import { BLEND_REFUSES, CLOSED, DOOR_RECORD, LOG_RECORD, WHY, answerOf, cents, paidOut, type DoorRecord } from './door-lib.ts';
import type { SwitchRecord } from './switch.ts'; // only the type, because switch.ts runs when it is loaded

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
/** Nothing on the chain or in the evidence shows it, so it is no `ok`. */
let unchecked = 0;
function recorded(what: string): void {
  unchecked++;
  console.log(`     recorded, not checked: ${what}`);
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
for (const s of rec.status_admin?.steps ?? []) txs.push([`status-admin: ${s.step}`, s.tx]);
for (const t of rec.status_admin?.setup ?? []) txs.push([`status-admin setup: ${t.note}`, t]);
for (const w of rec.sandbox?.walkthrough ?? []) txs.push([`sandbox: ${w.step}`, w.tx]);
for (const s of rec.twins?.steps ?? []) txs.push([`twins ${s.pool}: ${s.step}`, s.tx]);
for (const t of rec.twins?.setup ?? []) txs.push([`twins setup: ${t.note}`, t]);
for (const [i, r] of (rec.twins?.race?.rounds ?? []).entries()) txs.push([`race ${i + 1}: bad price`, r.price], [`race ${i + 1}: attack`, r.borrow], [`race ${i + 1}: trigger`, r.trigger]);
const inside = (where: string, set: Record<string, ContractEntry> = {}) => Object.entries(set).map(([n, c]): [string, ContractEntry] => [`${where}.${n}`, c]);
const contracts = [...Object.entries(rec.contracts), ...inside('sandbox', rec.sandbox?.contracts), ...inside('status_admin', rec.status_admin?.contracts), ...inside('twins', rec.twins?.contracts)];
/** The pools with the price door have records of their own: one pair for the story and for visitors, one for the attack log. */
const pairs = Object.entries({ door: DOOR_RECORD, attack: LOG_RECORD }).flatMap(([where, path]) => { const r = loadRecord<DoorRecord>(path); return r ? [{ where, r }] : []; });
for (const { where, r } of pairs) {
  contracts.push(...inside(where, r.contracts));
  for (const [n, t] of Object.entries(r.transactions)) txs.push([`${where}: ${n}`, t]);
  for (const s of r.story?.steps ?? []) txs.push([`${where} story, ${s.pool}: ${s.step}`, s.tx]);
  for (const t of r.story?.setup ?? []) txs.push([`${where} story setup: ${t.note}`, t]);
  if (r.pair) for (const k of ['price', 'open', 'straight', 'door'] as const) txs.push([`${where} pair, ${k}`, r.pair[k]]);
}
/** The door at a pool whose admin can only set the status: on Blend v2's code, and on a copy of BLNT V3's. One pool each, so they aren't pairs. */
const switches = [['switch', 'testnet-switch.json'], ['switch blnt', 'testnet-switch-blnt.json']].flatMap(([where, file]) => {
  const sw = loadRecord<SwitchRecord>(join(DEPLOYMENTS, file));
  return sw ? [{ where, sw, blnt: 'price_contract' in sw.contracts }] : [];
});
for (const { where, sw } of switches) {
  contracts.push(...inside(where, sw.contracts));
  for (const [n, t] of Object.entries(sw.transactions)) txs.push([`${where}: ${n}`, t]);
  for (const s of sw.story?.steps ?? []) txs.push([`${where} story: ${s.step}`, s.tx]);
  for (const t of sw.story?.setup ?? []) txs.push([`${where} story setup: ${t.note}`, t]);
}
/** The lock with the worst-price rule: the attack of the story in testnet-worst-price.json, the same request to the lock before and to the new one. */
const worst = loadRecord<WorstRecord>(WORST_RECORD), attack = LOCKS.flatMap((lock) => worst?.story?.steps.find((s) => s.attack && s.pool === lock) ?? []);
if (worst) for (const lock of LOCKS.map((l) => `${l}_lock`)) {
  contracts.push([`worst.${lock}`, worst.contracts[lock]]);
  txs.push([`worst: deploy_${lock}`, worst.transactions[`deploy_${lock}`]]);
}
for (const s of attack) txs.push([`worst story, ${s.pool} lock: ${s.step}`, s.tx]);
const headline = worst?.headline, raised = Object.entries(worst?.transactions ?? {}).filter(([n]) => n.endsWith('_min_history_18'));
if (headline) txs.push(...HEADLINE.map((k): [string, TxEntry] => [`worst headline, ${k}`, headline[k]]), ...raised.map(([n, t]): [string, TxEntry] => [`worst: ${n}`, t]));
/** The two sample vaults of the page #/app, and their test feeds. */
const app = loadRecord<{ contracts: Record<string, ContractEntry>; transactions: Record<string, TxEntry> }>(join(DEPLOYMENTS, 'testnet-any-app.json'));
if (app) {
  contracts.push(...inside('app', app.contracts));
  for (const [n, t] of Object.entries(app.transactions)) txs.push([`app: ${n}`, t]);
}
const known = new Set(txs.map(([, t]) => t.hash));

const files = loadEvidence(EVIDENCE);
function saved(hash: string | null): any {
  const e = files.get(hash ?? '');
  if (!e) throw new Error(`no saved copy of ${hash}`);
  return e;
}
/** What a transaction returned, and its events. Its result holds a hash of both, so neither can be edited alone. */
function outcomeOf(hash: string | null): { value: unknown; events: xdr.ContractEvent[] } {
  const { resultXdr, resultMetaXdr } = saved(hash);
  const { operations, sorobanMeta } = (xdr.TransactionMeta.fromXDR(resultMetaXdr, 'base64') as unknown as { v4: { operations: { events: xdr.ContractEvent[] }[]; sorobanMeta: { returnValue: xdr.ScVal } } }).v4;
  const { returnValue } = sorobanMeta;
  const events = operations.flatMap((o) => o.events), image = new xdr.InvokeHostFunctionSuccessPreImage({ returnValue, events });
  const result = xdr.TransactionResult.fromXDR(resultXdr, 'base64').toJson() as { result: { tx_success?: { op_inner: { invoke_host_function: { success: string } } }[] } };
  if (result.result.tx_success?.[0].op_inner.invoke_host_function.success !== sha256(image.toXDR())) throw new Error(`the saved return value of ${hash} doesn't match its result`);
  return { value: scValToNative(returnValue), events };
}
const returned = (hash: string | null) => outcomeOf(hash).value;
const seconds = (from: TxEntry, to: TxEntry) => Number(saved(to.hash).createdAt) - Number(saved(from.hash).createdAt);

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
const PAIR_WASM = {
  feed_a: 'thin_market_oracle.wasm', feed_b: 'thin_market_oracle.wasm', token_usdc: 'token.wasm', token_xlm: 'token.wasm', open_pool: 'vendor/blend-v2/pool.wasm', door_pool: 'vendor/blend-v2/pool.wasm',
  engine: 'firebreak_policy.wasm', door: 'firebreak_door.wasm', flash_receiver: 'flash_receiver.wasm',
};
for (const { where } of pairs) for (const [n, f] of Object.entries(PAIR_WASM)) REPO_WASM[`${where}.${n}`] = f;
const SWITCH_WASM = { ...PAIR_WASM, pool: 'vendor/blend-v2/pool.wasm', status_admin: 'vendor/pool-status-admin/pool_status_admin.wasm', switch: 'firebreak_switch.wasm' };
const BLNT_WASM = { ...SWITCH_WASM, ...Object.fromEntries(Object.entries({
  pool: 'pool', status_admin: 'pool_status_admin', pool_factory: 'pool_factory', backstop: 'backstop', price_contract: 'oracle_aggregator', exchange_insurance_usdc: 'comet', exchange_token_xlm: 'comet',
}).map(([n, f]) => [n, `vendor/blnt-v3/${f}.wasm`])) };
for (const { where, blnt } of switches) for (const [n, f] of Object.entries(blnt ? BLNT_WASM : SWITCH_WASM)) REPO_WASM[`${where}.${n}`] = f;
for (const [n, f] of Object.entries({ feed_a: 'thin_market_oracle.wasm', feed_b: 'thin_market_oracle.wasm', plain: 'sample_vault.wasm', checked: 'sample_vault.wasm', engine: 'firebreak_policy.wasm' })) REPO_WASM[`app.${n}`] = f;
if (app) await attempt('app: both vaults got the same settings, but only one asks our check', async () => {
  const [plain, checked] = ['plain', 'checked'].map((n) => creationOf(saved(app.contracts[n].tx).envelopeXdr)!.args);
  return JSON.stringify([...plain.slice(0, 4), false, true]) === JSON.stringify([...checked.slice(0, 4), plain[4], checked[4]]) ? null : JSON.stringify([plain, checked]);
});
for (const [name, c] of contracts)
  if (REPO_WASM[name])
    await attempt(`${name} is deployed from ${REPO_WASM[name]}`, async () => {
      const f = REPO_WASM[name];
      const h = sha256(readFileSync(f.startsWith('vendor/') ? join(ROOT, f) : join(DEPLOYMENTS, 'wasm', f)));
      return h === c.wasm_sha256 ? null : `file is ${h}, record says ${c.wasm_sha256}`;
    });
for (const [name, c] of contracts)
  if (c.tx !== null) await attempt(`${name} was made by its recorded transaction`, async () => {
    const made = known.has(c.tx!) ? returned(c.tx) : 'not in the record';
    return made === c.id ? null : `${c.tx} made ${made}`;
  });
let unnamed = 0;
// A contract made from other code first and upgraded later could carry planted storage, and its code hash would still be right.
const DAO_OF: Record<string, string> = { status_admin: rec.status_admin?.multisig.account ?? '' };
for (const [name, c] of contracts) {
  const [where, inner] = name.includes('.') ? name.split('.') : ['', name];
  const role = /^(?:protected_)?(guardian|policy_engine)$/.exec(inner)?.[1] ?? (inner === 'foreign_guardian' ? 'foreign' : null);
  if (!role) continue;
  await attempt(`${name} was created from this code, with the right owner`, async () => {
    const made = creationOf(saved(c.tx).envelopeXdr);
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
    if (!files.has(t.hash)) return 'no saved copy';
    const e = saved(t.hash);
    if (!envelopeMatches(e.envelopeXdr, t.hash)) return 'the saved envelope has a different hash';
    if (e.ledger !== t.ledger || (e.status === 'SUCCESS') !== t.ok) return 'saved ledger or status differs from the record';
    if (Date.parse(t.closed_at) !== Number(e.createdAt) * 1000) return `it closed at ${new Date(Number(e.createdAt) * 1000).toISOString()}, the record says ${t.closed_at}`;
    // The hash covers the envelope, so what it calls is proven. Records from before 24 Dec 2026 don't name the call.
    const { call, on } = callOf(e.envelopeXdr);
    if (!t.call) unnamed++;
    else if (call !== t.call || on !== t.on) return `it calls ${call} on ${on}, the record says ${t.call} on ${t.on}`;
    const error = t.ok ? null : onChainError(e.diagnosticEventsXdr);
    return error === (t.error ?? null) ? null : `the saved events say ${error}, the record says ${t.error}`;
  });
if (unnamed) console.log(`     ${unnamed} transactions don't say in the record what they call`);

/** Every recorded call that worked, read from its signed envelope, newest first. */
const calls = [...new Map(txs.filter(([, t]) => t.ok && files.has(t.hash)).map(([, t]) => [t.hash, t])).values()].map((t) => ({ t, ...callOf(saved(t.hash).envelopeXdr) })).sort((a, b) => b.t.ledger - a.t.ledger);

// ---- what the triggers did, from their own return values
const triggers = [...(rec.scenario?.steps ?? []), ...(rec.sandbox?.walkthrough ?? []), ...(rec.status_admin?.steps ?? []), ...(rec.twins?.steps ?? [])].filter((s) => s.tx.ok && s.tx.call === 'trigger');
if (triggers.length)
  await attempt('each trigger left the pool in the status that the record gives', async () => {
    for (const s of triggers) {
      const i = returned(s.tx.hash) as Incident;
      const status = i.mode === Mode.Active ? i.new_status : i.prev_status; // in Shadow, new_status is what it would have set
      if (!s.pool_status.startsWith(`${status} `)) return `${s.tx.hash} left status ${status}, the record says ${s.pool_status}`;
    }
    return null;
  });
for (const [i, b] of (rec.scenario?.bot ?? []).entries())
  await attempt(`bot run ${i + 1}: the trigger froze the pool on this bad price, ${b.response_seconds} s after it`, async () => {
    const [price, trigger] = [b.price, b.trigger].map((t) => callOf(saved(t.hash).envelopeXdr));
    const incident = returned(b.trigger.hash) as Incident;
    if (price.on !== rec.contracts.test_feed.id || price.call !== 'set_price' || trigger.on !== rec.contracts.policy_engine.id || incident.mode !== Mode.Active || incident.price !== price.args![1]) return 'the two transactions are not a bad price and its freeze';
    const took = seconds(b.price, b.trigger);
    return took === b.response_seconds ? null : `the ledgers closed ${took} s apart`;
  });

// ---- the numbers behind the main pool's freeze, from the signed price transactions alone
let evidence: { id: number; hash: string } | null = null;
const frozen = rec.scenario?.steps.find((s) => s.tx.ok && /^Trigger in Active mode/.test(s.step))?.tx;
if (frozen) {
  const incident = returned(frozen.hash) as Incident;
  if (!incident.evidence_hash) console.log('     this engine is from before 24 Dec 2026 and stores no evidence hash');
  else await attempt('the evidence hash of the main freeze follows from the recorded prices and policy', async () => {
    const before = calls.filter((c) => c.t.ledger <= frozen.ledger);
    const asset = rec.contracts.token_ustry.id;
    const rounds = before.filter((c) => c.on === rec.contracts.test_feed.id && c.call === 'set_price' && (c.args![0] as string[])[1] === asset)
      .map((c) => ({ price: c.args![1] as bigint, timestamp: c.args![2] as bigint })).sort((a, b) => Number(b.timestamp - a.timestamp));
    const written = before.find((c) => c.on === rec.contracts.policy_engine.id && c.call === 'set_policy')!;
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
    const { level } = callOf(saved(written.hash).envelopeXdr).args![2] as { level: number };
    const freezes = steps4.filter((s) => s.tx.ok && s.tx.call === 'trigger').map((s) => returned(s.tx.hash) as Incident).filter((i) => i.mode === Mode.Active && i.pool === rec.status_admin!.contracts.pool.id);
    return level === 4 && freezes.length === 3 && freezes.every((i) => i.new_status === 4) ? null : `level ${level}, freezes to ${freezes.map((i) => i.new_status)}`;
  });

// ---- what was read before the multisig gave anything away, worked out again from the signed transactions
for (const c of rec.status_admin?.checks ?? []) {
  const what = `status-admin check ${c.when}: ${c.read}`;
  const set = rec.status_admin!.contracts;
  const born = (n: string) => creationOf(saved(set[n].tx).envelopeXdr);
  const last = (n: string, call: string) => calls.find((o) => o.t.ledger <= c.ledger && o.on === set[n].id && o.call === call)?.args;
  // The code of guardian and engine can't replace itself or its DAO, so what they were created with still holds.
  const want: Record<string, () => unknown> = {
    'guardian.dao()': () => born('guardian')?.args[0], 'guardian code hash': () => born('guardian')?.wasm, 'guardian code at creation': () => born('guardian')?.wasm,
    'engine.dao()': () => born('policy_engine')?.args[0], 'engine code hash': () => born('policy_engine')?.wasm, 'engine code at creation': () => born('policy_engine')?.wasm,
    'engine.guardian()': () => born('policy_engine')?.args[1], 'guardian.policy_engine()': () => last('guardian', 'set_policy_engine')?.[0], 'guardian.status_admin(pool)': () => last('guardian', 'set_status_admin')?.[1],
    'pool.get_admin()': () => last('status_admin', 'accept_admin')?.[0] === set.pool.id && set.status_admin.id,
    'status-admin code hash': () => born('status_admin')?.wasm, 'rehearsal code hash': () => born('rehearsal')?.wasm,
    'rehearsal.get_owner()': () => last('rehearsal', 'accept_ownership') && last('guardian', 'return_status_admin')?.[1],
    'status_admin.get_owner()': () => last('guardian', 'accept_status_admin')?.[0] === set.status_admin.id && set.guardian.id,
  };
  if (!want[c.read]) recorded(`${what} = ${c.value}`);
  else await attempt(what, async () => {
    const value = want[c.read]();
    return c.ok && value === c.value ? null : `the transactions say ${value}, the record says ${c.value}`;
  });
}

// ---- the twins table, from the signed transactions alone
if (rec.twins?.summary) {
  const { summary, loans, steps = [], contracts: set, race } = rec.twins;
  type Ask = { address: string; amount: bigint; request_type: number };
  const asks = (t: TxEntry, type: number = RequestType.Borrow) => {
    const { call, on, args = [] } = callOf(saved(t.hash).envelopeXdr);
    return call === 'submit' ? { on, asks: (args[3] as Ask[]).filter((r) => r.request_type === type) } : { on, asks: [] };
  };
  const same = (a: Ask, i: number) => a.address === set[loans[i].token].id && String(a.amount) === loans[i].amount;
  const usd = (is: number[]) => Math.round(is.reduce((n, i) => n + loans[i].usd, 0) * 100) / 100;
  await attempt("twins: collateral and loans are February's divided by 1,000, with the dollar value they had then", async () => {
    const fixture = (f: string) => readFileSync(join(ROOT, 'fixtures', f), 'utf8');
    const all: { ts: number; kind: string; asset: string; amount: string; tx: string }[] = JSON.parse(fixture('yieldblox-2026-02/requests.json'));
    const february = all.filter((r) => r.kind === 'borrow').slice(-3); // the one before them was a small test two days earlier
    const pledged = all.filter((r) => r.kind === 'supply_collateral' && r.ts > february[0].ts).reduce((n, r) => n + BigInt(r.amount), 0n);
    if (rec.twins!.collateral !== String(pledged / 1000n)) return `the collateral was ${pledged}, the record says ${rec.twins!.collateral} for a thousandth`;
    // Reflector's last XLM price before the XLM loan. USDC counts as one dollar, as in eval/replay-yieldblox.json.
    const xlm = fixture('recorded-ledgers/yieldblox-2026-02-22.jsonl').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.kind === 'price' && l.symbol === 'XLM' && l.closed_at < february[2].ts).at(-1).price;
    const want = february.map(({ asset, amount, tx }) => {
      const small = BigInt(amount) / 1000n;
      return { symbol: `s${asset}`, token: `token_${asset.toLowerCase()}`, amount: String(small), usd: Math.round((Number(small) / 10) * (asset === 'XLM' ? xlm : 1)) / 1e6, february_amount: String(Number(amount) / 1e7), february_tx: tx };
    });
    const at = want.findIndex((w, i) => Object.entries(w).some(([k, v]) => loans[i]?.[k as keyof typeof w] !== v));
    return at < 0 && loans.length === want.length ? null : `loan ${at + 1} should be ${JSON.stringify(want[at])}`;
  });
  for (const p of ['control', 'protected'] as const)
    await attempt(`twins: the ${p} pool got the collateral and was asked for February's loans in order, and its row in the table adds up`, async () => {
      const pledge = steps.find((s) => s.part === 'attack' && s.pool === p)!.tx;
      const put = asks(pledge, RequestType.SupplyCollateral);
      if (!pledge.ok || put.on !== set[`${p}_pool`].id || put.asks.length !== 1 || put.asks[0].address !== set.collateral.id || String(put.asks[0].amount) !== rec.twins!.collateral) return `${pledge.hash} is not the collateral`;
      const mine = steps.filter((s) => s.part === 'attack' && s.pool === p && s.loan !== undefined).sort((a, b) => a.tx.ledger - b.tx.ledger);
      if (mine.length !== loans.length) return `${mine.length} loans recorded`;
      for (const [i, s] of mine.entries()) {
        const a = asks(s.tx);
        if (s.loan !== i || a.on !== set[`${p}_pool`].id || a.asks.length !== 1 || !same(a.asks[0], i)) return `${s.tx.hash} is not loan ${i + 1} on this pool`;
        if (s.tx.ok !== (p === 'control') || (!s.tx.ok && s.tx.error !== 'contract #1206')) return `${s.tx.hash} ended differently`;
      }
      const [lent, refused] = [true, false].map((ok) => mine.filter((s) => s.tx.ok === ok));
      const hashes = (of: typeof mine) => of.map((s) => s.tx.hash);
      const row = { lent_usd: usd(lent.map((s) => s.loan!)), refused_usd: usd(refused.map((s) => s.loan!)), lent: hashes(lent), refused: hashes(refused) };
      return JSON.stringify(row) === JSON.stringify(summary[p]) ? null : `the row should be ${JSON.stringify(row)}`;
    });
  if (race) await attempt('twins: every race asked for all three loans, and the winners, the seconds and the amount add up', async () => {
    for (const r of race.rounds) {
      const a = asks(r.borrow);
      if (a.on !== set.protected_pool.id || a.asks.length !== loans.length || !a.asks.every(same)) return `${r.borrow.hash} is not the attack`;
      if ((r.winner === 'attacker') !== r.borrow.ok || r.price.ledger > Math.min(r.borrow.ledger, r.trigger.ledger)) return `${r.borrow.hash} has the wrong winner or order`;
      const [bad, stop] = [r.price, r.trigger].map((t) => callOf(saved(t.hash).envelopeXdr));
      if (bad.on !== set.feed.id || bad.call !== 'stage' || bad.args![0] !== true || stop.on !== set.protected_policy_engine.id || stop.call !== 'trigger') return `${r.price.hash} and ${r.trigger.hash} are not a bad price and a trigger`;
      const [borrowed, triggered] = [seconds(r.price, r.borrow), seconds(r.price, r.trigger)];
      if (borrowed !== r.borrow_seconds || triggered !== r.trigger_seconds) return `the loans came after ${borrowed} s and the trigger after ${triggered} s, the record says ${r.borrow_seconds} and ${r.trigger_seconds}`;
      if (r.lent_usd !== (r.borrow.ok ? usd([0, 1, 2]) : 0)) return `${r.borrow.hash} did not lend ${r.lent_usd}`;
    }
    const won = race.rounds.filter((r) => r.borrow.ok).length;
    const lent = Math.round(won * usd([0, 1, 2]) * 100) / 100;
    return won === race.attacker_won && race.rounds.length - won === race.firebreak_won && lent === race.lent_usd ? null : `the attacker won ${won} and got ${lent}`;
  });
}

// ---- the price door, from the signed transactions and their results alone
if (pairs.length === 2) report(pairs[0].r.contracts.door.wasm_sha256 === pairs[1].r.contracts.door.wasm_sha256, 'both pairs of pools have the same door code');
for (const { where, r } of pairs) {
  const id = (n: string) => r.contracts[n].id, { dao, deployer } = r.accounts, feed = [deployer, ['Other', 'USD'], 14, 300];
  for (const [name, want] of Object.entries({ feed_a: feed, feed_b: feed, engine: [dao, dao], door: [dao, id('door_pool'), id('engine')] }))
    await attempt(`${where}.${name} was created from this code, with the right owner`, async () => {
      const made = creationOf(saved(r.contracts[name].tx).envelopeXdr);
      return made?.id === id(name) && made.wasm === r.contracts[name].wasm_sha256 && JSON.stringify(made.args) === JSON.stringify(want) ? null : `it was made as ${JSON.stringify(made)}`;
    });
  if (r.pair) await attempt(`${where} pair: after one false price the same request for 150 XLM was paid at the pool without the door, and refused straight at the other pool and by the door`, async () => {
    const { price, open, straight, door } = r.pair!, set = callOf(saved(price.hash).envelopeXdr);
    if (set.on !== id('feed_a') || set.call !== 'stage' || set.args![0] !== true) return `${price.hash} is no false price`;
    for (const [t, on, answer, usd] of [[open, 'open_pool', 'Done', cents(150 * r.prices.normal)], [straight, 'door_pool', BLEND_REFUSES, 0], [door, 'door', 'Refused: Abnormal', 0]] as const) {
      const c = callOf(saved(t.hash).envelopeXdr), [ask, ...more] = c.args![3] as { address: string; amount: bigint; request_type: number }[], value = t.ok ? returned(t.hash) : undefined;
      if (c.on !== id(on) || c.call !== 'submit' || more.length || ask.address !== id('collateral') || ask.amount !== 1_500_000_000n || ask.request_type !== RequestType.WithdrawCollateral || t.ledger < price.ledger) return `${t.hash} is not that request at ${on}`;
      const got = answerOf({ ok: t.ok, value, raw: saved(t.hash) } as Sent), out = t.ok ? paidOut(r, saved(t.hash).resultMetaXdr, c.args![0] as string) : 0;
      if (got !== answer || out !== usd) return `${t.hash} came to ${got} and paid ${out}`;
    }
    return null;
  });
  if (!r.story) continue;
  const { steps, setup } = r.story, bad = steps.findIndex((s) => /^One bad price/.test(s.step));
  await attempt(`${where} story: no bot, no trigger and no freeze`, async () => {
    const stops = [...steps.map((s) => s.tx), ...setup].filter((t) => ['trigger', 'set_status', 'update_status'].includes(callOf(saved(t.hash).envelopeXdr).call));
    return stops.length || steps.some((s) => s.pool_status !== '1 Active') ? `${stops.map((t) => t.hash)} or a status that is not Active` : null;
  });
  await attempt(`${where} story: every answer and every dollar paid out follows from the results`, async () => {
    for (const s of steps) {
      const value = s.tx.ok ? returned(s.tx.hash) : undefined, answer = answerOf({ ok: s.tx.ok, value, raw: saved(s.tx.hash) } as Sent);
      if (answer !== s.answer) return `${s.tx.hash} came to ${answer}, the record says ${s.answer}`;
      if (s.refused && (s.refused.asset !== (value as string[])[1] || s.refused.why !== WHY[(value as number[])[2]])) return `${s.tx.hash} was refused for ${value}`;
      if (s.usd === undefined) continue;
      const usd = s.tx.ok ? paidOut(r, saved(s.tx.hash).resultMetaXdr, callOf(saved(s.tx.hash).envelopeXdr).args![0] as string) : 0; // `returned` has checked the transfers too
      if (usd !== s.usd) return `${s.tx.hash} paid out ${usd}, the record says ${s.usd}`;
    }
    return null;
  });
  await attempt(`${where} story: after one bad price, February's loans were asked for in order in three places, and only the pool without the door paid`, async () => {
    const mine = steps.filter((s) => s.loan !== undefined);
    const places = [['open_pool', 'Done'], ['door_pool', BLEND_REFUSES], ['door', 'Refused: Abnormal']];
    if (bad < 0 || callOf(saved(steps[bad].tx.hash).envelopeXdr).args![0] !== true || mine.length !== 9) return `${mine.length} loans, bad price at step ${bad + 1}`;
    for (const [i, s] of mine.entries()) {
      const [on, answer] = places[Math.floor(i / 3)], l = r.loans[i % 3], c = callOf(saved(s.tx.hash).envelopeXdr), [ask, ...more] = c.args![3] as { address: string; amount: bigint; request_type: number }[];
      const right = s.loan === i % 3 && steps.indexOf(s) > bad && c.call === 'submit' && c.on === id(on) && !more.length && ask.address === id(l.token) && String(ask.amount) === l.amount && ask.request_type === RequestType.Borrow;
      if (!right || s.answer !== answer) return `${s.tx.hash} is not loan ${(i % 3) + 1} at ${on} with the answer ${answer}`;
    }
    return null;
  });
  await attempt(`${where} story: it shows the limit, a loan that got past the door and the ceiling that stopped the next one`, async () => {
    const at = steps.findIndex((s) => s.step.startsWith('A LOSS'));
    if (at < 0) return 'it is not in the record';
    const [loss, next] = steps.slice(at, at + 2).map((s) => ({ ...callOf(saved(s.tx.hash).envelopeXdr), s }));
    const same = JSON.stringify([loss, next].map((c) => String((c.args![3] as { amount: bigint }[])[0].amount)));
    return loss.on === id('door') && next.on === id('door') && loss.s.answer === 'Done' && loss.s.usd! > 9_000 && next.s.answer === 'contract #2' && same === JSON.stringify(Array(2).fill(r.loans[2].amount)) ? null : 'the two steps are missing or came out differently';
  });
  await attempt(`${where} story: at a price that was too low, a borrower ended a liquidation through the door, and the door still refused a loan`, async () => {
    const at = steps.findIndex((s) => s.tx.call === 'new_auction');
    if (at < 1) return 'it is not in the record';
    const [price, start, end, ask] = steps.slice(at - 1, at + 3).map((s) => ({ ...callOf(saved(s.tx.hash).envelopeXdr), s, ledger: s.tx.ledger }));
    const staging = calls.find((c) => c.on === id('feed_a') && c.call === 'allow_staging' && c.t.ledger <= price.ledger)!.args![0] as { normal: bigint; bad: bigint }[], restored = calls.findLast((c) => c.on === id('feed_a') && c.call === 'stage' && c.t.ledger > price.ledger)!;
    const user = start.args![1], types = (c: typeof end) => (c.args![3] as { request_type: number }[]).map((q) => q.request_type).join();
    if (price.on !== id('feed_a') || price.call !== 'stage' || price.args![0] !== true || staging[0].bad >= staging[0].normal) return `${price.s.tx.hash} is not a price that is too low`;
    if (start.on !== id('door_pool') || !start.s.tx.ok || start.args![0] !== 0) return `${start.s.tx.hash} started no liquidation`;
    if ([end, ask].some((c) => c.on !== id('door') || c.call !== 'submit' || c.args![0] !== user) || restored.t.ledger < ask.ledger) return 'the two requests are not from this borrower through the door at the same price';
    const ended = outcomeOf(end.s.tx.hash).events.some((e) => Address.contract(Buffer.from(e.contractId!.value)).toString() === id('door_pool') && (e.body as unknown as { v0: { topics: xdr.ScVal[] } }).v0.topics.map((t) => scValToNative(t)).join() === `delete_auction,0,${user}`);
    return types(end) === '2,9' && end.s.answer === 'Done' && ended && types(ask) === '4' && ask.s.answer === 'Refused: Abnormal' ? null : `${end.s.tx.hash} did not end the liquidation, or ${ask.s.tx.hash} was not refused`;
  });
}

// ---- the lock with the worst-price rule, from two signed requests and their results alone
if (worst) for (const [where, pair] of [['story', attack.map((s) => s.tx)], ...(headline ? [['headline', [headline.paid, headline.refused]] as const] : [])] as const) {
  await attempt(`worst ${where}: in one ledger, with every price source false, the same request for ${Number(worst.loans[0].amount) / 1e7} XLM was paid by the lock before and failed at the new one with error 8, NotCovered`, async () => {
    const [paid, failed] = pair.map((tx) => ({ tx, raw: saved(tx.hash), ...callOf(saved(tx.hash).envelopeXdr) })), id = (n: string) => worst.contracts[n].id, wallet = String(paid.args![0]);
    const wanted = JSON.stringify([id('token_xlm'), worst.loans[0].amount, RequestType.Borrow]), asks = (c: typeof paid) => JSON.stringify((c.args![3] as { address: string; amount: bigint; request_type: number }[]).map((r) => [r.address, String(r.amount), r.request_type]));
    if ([paid, failed].some((c) => c.call !== 'submit' || asks(c) !== `[${wanted}]`)) return `the requests are ${asks(paid)} and ${asks(failed)}`;
    if (paid.on !== id('present_lock') || failed.on !== id('new_lock') || paid.tx.ledger !== failed.tx.ledger) return 'not the two locks in one ledger';
    const got = gotOf(worst, { ok: paid.tx.ok, raw: paid.raw } as Sent, wallet).xlm, error = onChainError(failed.raw.diagnosticEventsXdr);
    returned(paid.tx.hash); // its result holds a hash of the transfers
    return String(got) === worst.loans[0].amount && !failed.tx.ok && error === NOT_COVERED ? null : `it paid ${got}, the other one came to ${error}`;
  });
  if (where === 'headline') await attempt('worst headline: both locks had been set to 18 earlier prices, both feeds had turned false, and the refused wallet then got its covered loan', async () => {
    const id = (n: string) => worst.contracts[n].id, h = headline!, asked = (t: TxEntry) => callOf(saved(t.hash).envelopeXdr), honest = asked(h.honest), wallet = String(honest.args![0]);
    if (raised.length !== 4 || raised.some(([, t]) => !JSON.stringify(asked(t).args, (_k, v) => (typeof v === 'bigint' ? String(v) : v)).includes('"min_history":18') || t.ledger >= h.feed_a.ledger)) return 'the four settings were not 18 before this round';
    for (const f of ['feed_a', 'feed_b'] as const) { const c = asked(h[f]); if (c.on !== id(f) || c.call !== 'stage' || c.args![0] !== true || h[f].ledger >= h.paid.ledger) return `${f} did not turn false before the two requests`; }
    const got = gotOf(worst, { ok: h.honest.ok, raw: saved(h.honest.hash) } as Sent, wallet).xlm;
    returned(h.honest.hash);
    return honest.on === id('new_lock') && wallet === String(asked(h.refused).args![0]) && h.honest.ledger > h.refused.ledger && String(got) === worst.small_loan ? null : `the honest loan brought ${got}`;
  });
  console.log('     the 8 is read from our saved copy of what the network answered (deployments/evidence), because the network forgets it after 7 days. That the transaction failed stays on the ledger');
}

// ---- the door at a pool whose admin can only set the status, from the signed transactions and their results alone
for (const { where, sw, blnt } of switches) {
  const id = (n: string) => sw.contracts[n].id, owner = sw.owners.account, feed = [sw.accounts.deployer, ['Other', 'USD'], 14, 300];
  for (const { r } of pairs.slice(0, 1)) report(r.contracts.door.wasm_sha256 === sw.contracts.door.wasm_sha256, `${where}: the door has the same code as at the pairs of pools`);
  for (const [name, want] of Object.entries({ feed_a: feed, feed_b: feed, status_admin: [owner], engine: [owner, owner], switch: [owner, id('pool'), sw.closed_status], door: [owner, id('switch'), id('engine')] }))
    await attempt(`${where}.${name} was created from this code, with the right owner`, async () => {
      const made = creationOf(saved(sw.contracts[name].tx).envelopeXdr);
      return made?.id === id(name) && made.wasm === sw.contracts[name].wasm_sha256 && JSON.stringify(made.args) === JSON.stringify(want) ? null : `it was made as ${JSON.stringify(made)}`;
    });
  type Ask = { address: string; amount: bigint; request_type: number };
  const steps = (sw.story?.steps ?? []).map((s) => ({ s, ...callOf(saved(s.tx.hash).envelopeXdr) })), asks = (args: unknown[] = []) => args[3] as Ask[];
  await attempt(`${where} story: every answer and every dollar paid out follows from the results`, async () => {
    const pools = { ...sw, story: undefined, contracts: { ...sw.contracts, open_pool: sw.contracts.pool, door_pool: sw.contracts.pool } };
    for (const { s, args } of steps) {
      const value = s.tx.ok ? returned(s.tx.hash) : undefined, answer = answerOf({ ok: s.tx.ok, value, raw: saved(s.tx.hash) } as Sent);
      if (answer !== s.answer) return `${s.tx.hash} came to ${answer}, the record says ${s.answer}`;
      if (s.refused && (s.refused.asset !== (value as string[])[1] || s.refused.why !== WHY[(value as number[])[2]])) return `${s.tx.hash} was refused for ${value}`;
      const usd = s.usd === undefined ? undefined : s.tx.ok ? paidOut(pools, saved(s.tx.hash).resultMetaXdr, args![0] as string) : 0;
      if (usd !== s.usd) return `${s.tx.hash} paid out ${usd}, the record says ${s.usd}`;
    }
    return null;
  });
  await attempt(`${where} story: at one bad price February's loans were asked for in order in three places, and paid only before the door came`, async () => {
    // BLNT V3's price contract holds a jump back for one round, so there one loan comes too early and fails.
    const loans = steps.filter(({ s }) => s.loan !== undefined), mine = blnt ? loans.slice(1) : loans, places = [['pool', 'Done'], ['pool', 'contract #1206'], ['door', 'Refused: Abnormal']];
    const came = steps.findIndex((c) => c.call === 'install');
    if (mine.length !== 9 || (blnt && (loans[0].s.tx.ok || loans[0].on !== id('pool')))) return `${loans.length} loans`;
    for (const [i, c] of mine.entries()) {
      const [on, answer] = places[Math.floor(i / 3)], l = sw.loans[i % 3], [ask, ...more] = asks(c.args), at = steps.indexOf(c);
      const staged = steps.slice(0, at).findLast((p) => p.on === id('feed_a') && p.call === 'stage')?.args?.[0];
      const right = c.s.loan === i % 3 && c.on === id(on) && c.call === 'submit' && !more.length && ask.address === id(l.token) && String(ask.amount) === l.amount && ask.request_type === RequestType.Borrow;
      if (!right || c.s.answer !== answer || staged !== true || at > came !== i > 2) return `${c.s.tx.hash} is not loan ${(i % 3) + 1} at the ${on} with the answer ${answer}`;
    }
    return null;
  });
  await attempt(`${where} story: it shows what the switch leaves open, and the loss follows from the signed amounts`, async () => {
    const debt = steps.flatMap(({ s }) => (s.lost_usd === undefined ? [] : [s])), out = steps.filter(({ s }) => s.lost_usd !== undefined);
    let left = BigInt(sw.collateral);
    for (const c of out) {
      left -= asks(c.args)[0].amount;
      if (c.s.lost_usd !== Math.round((100 - (Number(left) / 1e7) * sw.prices.normal) * 100) / 100 || asks(c.args)[0].request_type !== RequestType.WithdrawCollateral) return `${c.s.tx.hash} did not cost ${c.s.lost_usd}`;
    }
    return debt.length === 2 && out[0].on === id('pool') && out[1].on === id('door') ? null : 'the two steps are missing';
  });
  await attempt(`${where} story: two calls in and one call out, each with 4 signatures of the owners`, async () => {
    const moves = steps.filter((c) => ['hand_over', 'install', 'give_back'].includes(c.call));
    for (const { s } of moves) {
      const { v1 } = xdr.TransactionEnvelope.fromXDR(saved(s.tx.hash).envelopeXdr, 'base64') as unknown as { v1: { signatures: unknown[] } };
      if (v1.signatures.length !== sw.owners.threshold) return `${s.tx.hash} has ${v1.signatures.length} signatures`;
    }
    return moves.map((c) => c.call).join() === 'hand_over,install,give_back,hand_over,install' ? null : moves.map((c) => c.call).join();
  });
}

// ---- network
const places = new Map((rec.twins?.race?.rounds ?? []).flatMap((r) => [[r.borrow.hash, r.borrow_order], [r.trigger.hash, r.trigger_order]]));
if (offline) for (const [hash, place] of places) recorded(`race: ${hash} was number ${place} in its ledger`);
else {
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
      // From the ledger itself, by the RPC server: Horizon's page for accounts answered 500 for hours on 28 December 2026.
      const a = await busy(() => chain.server.getAccountEntry(multisig.account)), [own, low, med, high] = a.thresholds.value;
      const raw = (key: Uint8Array) => Buffer.from(key).toString('hex'), known = new Set(multisig.signers.map((k: string) => raw(Keypair.fromPublicKey(k).rawPublicKey())));
      const able = a.signers.filter((s) => s.weight > 0);
      const same = own === 0 && able.length === 7 && able.every((s) => s.weight === 1 && s.key.type === 'signerKeyTypeEd25519' && known.has(raw(s.key.ed25519.value)));
      return same && low === 4 && med === 4 && high === 4 ? null : `thresholds ${low}/${med}/${high}, own key ${own}, signers ${able.map((s) => s.weight)}`;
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
  for (const { where, r } of pairs) {
    const id = (n: string) => r.contracts[n].id, pools = ['open_pool', 'door_pool'].map(id);
    const plain = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));
    await attempt(`${where}: both pools have the same factory, feed, limits and reserves, and are Active`, async () => {
      const [a, b] = await Promise.all(pools.map(async (p) => {
        if (!(await chain.view(rec.contracts.pool_factory.id, 'is_pool', { pool_address: p }))) return 'not from the recorded factory';
        const { min_collateral: _, ...config } = await chain.view<Record<string, unknown>>(p, 'get_config');
        const assets = await chain.view<string[]>(p, 'get_reserve_list');
        const reserves = await Promise.all(assets.map(async (asset) => (await chain.view<{ config: unknown }>(p, 'get_reserve', { asset })).config));
        return plain({ config, assets, reserves });
      }));
      return a === b && a.includes(id('feed_a')) && a.includes('"status":1') ? null : `${a} and ${b}`;
    });
    await attempt(`${where}: only one pool has the door, and it is closed`, async () => {
      const [a, b] = await Promise.all(pools.map((p) => chain.view(p, 'get_admin')));
      const least = (await chain.view<{ min_collateral: bigint }>(pools[1], 'get_config')).min_collateral;
      return a === r.accounts.dao && b === id('door') && least === CLOSED && (await chain.view(id('door'), 'installed')) ? null : `admins ${a} and ${b}, min_collateral ${least}`;
    });
    await attempt(`${where}: the door has the recorded rules, and its engine asks feed B as well as feed A`, async () => {
      for (const { asset, symbol, cap, max_gap_bps } of r.rules) {
        const rule = await chain.view<{ cap: bigint; max_gap_bps: number }>(id('door'), 'rule', { asset }), policy = await chain.view<{ feed: string; refs: { source: [string, string] }[] }>(id('engine'), 'policy', { pool: pools[1], asset });
        if (String(rule.cap) !== cap || rule.max_gap_bps !== max_gap_bps || policy.feed !== id('feed_a') || policy.refs.length !== 1 || !plain(policy.refs[0].source).includes(id('feed_b'))) return `${symbol}: ${plain({ rule, policy })}`;
      }
      return null;
    });
  }
  for (const { where, sw } of switches) {
    const id = (n: string) => sw.contracts[n].id;
    await attempt(`${where}: the pool obeys the status admin, that one the switch, and the switch the door, which has it frozen`, async () => {
      const [admin, owner, inCharge, { status }, installed] = await Promise.all([chain.view(id('pool'), 'get_admin'), chain.view(id('status_admin'), 'get_owner'), chain.view(id('switch'), 'get_admin'), chain.view<{ status: number }>(id('pool'), 'get_config'), chain.view(id('door'), 'installed')]);
      return admin === id('status_admin') && owner === id('switch') && inCharge === id('door') && status === sw.closed_status && installed ? null : `${admin}, ${owner}, ${inCharge}, status ${status}, installed ${installed}`;
    });
    await attempt(`${where}: the pool was deployed by the recorded factory`, async () => ((await chain.view((sw.contracts.pool_factory ?? rec.contracts.pool_factory).id, 'is_pool', { pool_address: id('pool') })) ? null : 'is_pool is false'));
    await attempt(`${where}: the door has the recorded rules, and its engine asks feed B as well as feed A`, async () => {
      const plain = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? String(x) : x));
      for (const { asset, symbol, cap, max_gap_bps } of sw.rules) {
        const rule = await chain.view<{ cap: bigint; max_gap_bps: number }>(id('door'), 'rule', { asset }), policy = await chain.view<{ feed: string; refs: { source: [string, string] }[] }>(id('engine'), 'policy', { pool: id('switch'), asset });
        if (String(rule.cap) !== cap || rule.max_gap_bps !== max_gap_bps || policy.feed !== id('feed_a') || policy.refs.length !== 1 || !plain(policy.refs[0].source).includes(id('feed_b'))) return `${symbol}: ${plain({ rule, policy })}`;
      }
      return null;
    });
  }
  // Horizon doesn't keep the contract's error, and the RPC only for about a week.
  const failed = txs.filter(([, t]) => !t.ok);
  let forgotten = 0;
  await inParallel(failed, async ([name, t]) => {
    const r = await chain.server._getTransaction(t.hash).catch((e) => String(e));
    if (typeof r !== 'string' && r.status === 'NOT_FOUND') { forgotten++; return; }
    const error = typeof r === 'string' ? r : onChainError(r.diagnosticEventsXdr ?? []);
    report(error === t.error, `error ${t.hash} ${name}`, `the network says ${error}, the record says ${t.error}`);
  });
  if (forgotten) console.log(`     ${forgotten} of ${failed.length} errors could only be compared with the saved evidence, because the RPC no longer has them. They are not in the count`);
  await inParallel(txs, ([name, t]) => attempt(`tx ${t.hash} ${name}`, async () => {
    let r = await busy(() => fetch(`${TESTNET_HORIZON}/transactions/${t.hash}`));
    for (let i = 0; i < 6 && (r.status === 429 || r.status >= 500); i++) {
      await sleep(Math.min(60, Number(r.headers.get('retry-after')) || 2 ** i) * 1000);
      r = await busy(() => fetch(`${TESTNET_HORIZON}/transactions/${t.hash}`));
    }
    if (!r.ok) return `horizon ${r.status}`;
    const b = (await r.json()) as { successful: boolean; ledger: number; created_at: string; result_xdr: string; paging_token: string };
    if (b.successful !== t.ok || b.ledger !== t.ledger) return `network has ledger ${b.ledger}, successful=${b.successful}`;
    if (Date.parse(b.created_at) !== Date.parse(t.closed_at)) return `it closed at ${b.created_at}, the record says ${t.closed_at}`;
    if (b.result_xdr !== saved(t.hash).resultXdr) return 'the saved result differs from the network';
    const place = Number((BigInt(b.paging_token) >> 12n) & 0xfffffn); // Horizon packs ledger, place and operation into one number
    return (places.get(t.hash) ?? place) === place ? null : `it was number ${place} in its ledger, the record says ${places.get(t.hash)}`;
  }));
}
console.log(`\n${good} ok, ${bad} failed${unchecked ? `, ${unchecked} recorded but not checked` : ''}${offline ? ' (offline: files and envelopes only, the network was not asked)' : ''}`);
process.exitCode = bad ? 1 : 0;
