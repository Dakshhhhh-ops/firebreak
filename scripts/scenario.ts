// Run through scripts/scenario-testnet.sh, after deploy-testnet.sh. Each step checks its own result and aborts on a surprise.
import {
  Chain, POOL_STATUS, RequestType, SorobanDataBuilder, TransactionBuilder, sleep, stellarAsset, xdr, type Args, type Sent,
} from '../packages/sdk/src/index.ts';
import { chainTime, keep, loadKeys, loadRecord, saveRecord, type Role } from './lib.ts';

const UNIT = 10_000_000n;
const NORMAL = 1_057n * 10n ** 11n; // 1.057, the last trade before the February incident
const BAD = 10_674n * 10n ** 12n; // 106.74, the February print
const NOT_TRIPPED = 'contract #3'; // firebreak-policy Error::NotTripped
const INVALID_POOL_STATUS = 'contract #1206'; // Blend PoolError

const chain = new Chain();
await chain.assertTestnet();
const keys = loadKeys();
const rec = loadRecord();
if (!rec?.contracts.policy_engine) throw new Error('nothing deployed; run scripts/deploy-testnet.sh first');
const id = (n: string) => rec.contracts[n].id;
const pub = (r: Role) => keys[r].publicKey();
const [pool, engine, guardian, feed, asset] = [id('pool'), id('policy_engine'), id('guardian'), id('test_feed'), id('token_ustry')];
const target = { pool, asset };

// Test values, chosen so the demo runs in minutes. Not the calibrated thresholds in eval/.
const policy = {
  feed, feed_asset: stellarAsset(asset), records: 12, min_history: 6, max_dev_bps: 2_000, max_age: 900n, refs: [], ref_max_dev_bps: 1_000,
  require_ref: false, level: 2, min_hold_ledgers: 12, normal_rounds: 3, band_bps: 500,
};

const status = async () => (await chain.view<{ status: number }>(pool, 'get_config')).status;
const incidents = () => chain.view<number>(engine, 'incident_count');
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}

rec.scenario = { started_at: new Date().toISOString(), steps: [], setup: [] };
async function record(step: string, expected: string, observed: string, sent: Sent, error?: string): Promise<void> {
  const s = await status();
  const tx = keep(sent);
  check(tx.ok === !error && (!error || (tx.error ?? '').startsWith(error)), `${step}: ${tx.hash} ${tx.ok ? 'succeeded' : `failed with ${tx.error}`}`);
  rec!.scenario!.steps.push({ step, expected, observed, pool_status: `${s} ${POOL_STATUS[s]}`, tx });
  saveRecord(rec!);
  console.log(`${step}\n  ${observed} | pool ${POOL_STATUS[s]} | ${tx.ok ? 'success' : `FAILED (${tx.error})`} ${tx.hash}`);
}

/** A transaction the story needs but that is not a step of it. Its hash is kept too. */
function setup(sent: Sent, note: string): void {
  rec!.scenario!.setup.push(keep(sent, note));
  saveRecord(rec!);
}

let lastTs = (await chain.view<bigint>(feed, 'last_timestamp'));
async function setPrice(price: bigint, ts?: bigint): Promise<Sent> {
  const now = BigInt(await chainTime(chain));
  lastTs = ts ?? (now > lastTs ? now : lastTs + 1n);
  return chain.invoke(keys.deployer, feed, 'set_price', { asset: stellarAsset(asset), price, timestamp: lastTs });
}
const submitArgs = (role: Role, token: string, amount: bigint, request_type: number): Args =>
  ({ from: pub(role), spender: pub(role), to: pub(role), requests: [{ address: id(token), amount, request_type }] });

// ---- clean start, so the scenario can run again
setup(await chain.invoke(keys.dao, engine, 'set_policy', { ...target, policy }), 'DAO writes the policy, which starts in Shadow');
if (await chain.view(engine, 'open_incident', target)) {
  setup(await chain.invoke(keys.dao, engine, 'resolve', target), 'DAO closes an incident left by an earlier run');
}
if ((await status()) > 1) {
  setup(await chain.invoke(keys.dao, guardian, 'set_status', { pool, pool_status: 3 }), 'DAO lifts a freeze left by an earlier run');
  setup(await chain.invoke(keys.anyone, pool, 'update_status'), 'Blend sets the pool Active');
}
check((await status()) <= 1, 'the pool is not active at the start');
{
  const now = BigInt(await chainTime(chain));
  const rounds = (await chain.view<{ price: bigint; timestamp: bigint }[] | undefined>(feed, 'prices', { asset: stellarAsset(asset), records: 13 })) ?? [];
  const usable = rounds.filter((r) => r.price === NORMAL && r.timestamp >= now - 3_300n).length;
  if (usable < 9) {
    const from = lastTs + 1n > now - 2_400n ? lastTs + 1n : now - 2_400n;
    for (let i = 0n; i < 13n; i++) setup(await setPrice(NORMAL, from + ((now - from) * i) / 12n), 'normal price');
  }
}

// ---- 1. normal price
{
  setup(await setPrice(NORMAL), 'normal price');
  const before = await incidents();
  // A call that fails in simulation returns no footprint, so borrow it from `check` and `mode`, which read the same entries.
  const entries = new Map<string, xdr.LedgerKey>();
  for (const fn of ['check', 'mode', 'open_incident']) {
    const sim = await chain.simulate(await chain.build(pub('anyone'), await chain.callOp(engine, fn, target)), fn);
    for (const k of [...sim.transactionData.getReadOnly(), ...sim.transactionData.getReadWrite()]) entries.set(k.toXDR('base64'), k);
  }
  const data = new SorobanDataBuilder().setFootprint([...entries.values()], []).setResources(40_000_000, 100_000, 0).setResourceFee('5000000').build();
  const bare = await chain.build(pub('anyone'), await chain.callOp(engine, 'trigger', target));
  const tx = TransactionBuilder.cloneFrom(bare, { fee: '5010000', sorobanData: data }).build();
  tx.sign(keys.anyone);
  const sent = await chain.submit(tx);
  check(!sent.ok && (await incidents()) === before && (await status()) <= 1, 'a trigger at a normal price did something');
  await record('Trigger at a normal price', 'rejected, nothing stored', 'NotTripped', sent, NOT_TRIPPED);
}

// ---- 2. bad price, Shadow
await record('Bad price published (106.74 after 1.057)', 'the feed accepts it', 'price stored', await setPrice(BAD));
{
  const sent = await chain.invoke(keys.anyone, engine, 'trigger', target);
  const inc = await chain.view<{ id: number; mode: number; prev_status: number }>(engine, 'open_incident', target);
  check(inc.mode === 0 && (await status()) <= 1, 'Shadow mode touched the pool');
  await record('Trigger in Shadow mode, sent by an outsider', 'incident recorded, pool untouched', `Shadow incident ${inc.id} recorded`, sent);
}

// ---- 3. the DAO promotes the policy
await record('DAO promotes the policy to Active', 'accepted', 'mode is Active', await chain.invoke(keys.dao, engine, 'set_mode', { ...target, mode: 1 }));

// ---- 4. a borrow that only works at the bad price, signed before the freeze
setup(await setPrice(BAD), 'bad price again');
const loot = submitArgs('borrower', 'token_usdc', 50_000n * UNIT, RequestType.Borrow);
const borrow = await chain.prepare(keys.borrower, await chain.callOp(pool, 'submit', loot), 'borrow at the bad price');
{
  const sent = await chain.invoke(keys.anyone, engine, 'trigger', target);
  const inc = await chain.view<{ id: number; mode: number }>(engine, 'open_incident', target);
  check(inc.mode === 1 && (await status()) === 2, 'the pool was not frozen');
  await record('Trigger in Active mode, sent by an outsider', 'pool goes to Admin_On_Ice', `Active incident ${inc.id} opened`, sent);
}
await record('Borrow of 50,000 tUSDC, which simulated successfully before the freeze', 'fails', 'Blend InvalidPoolStatus', await chain.submit(borrow), INVALID_POOL_STATUS);

// ---- 5. exits stay open
await record('Supplier withdraws 1,000 tUSDC while frozen', 'works', 'withdrawn',
  await chain.invoke(keys.supplier, pool, 'submit', submitArgs('supplier', 'token_usdc', 1_000n * UNIT, RequestType.Withdraw)));
await record('Borrower repays 1 tUSDC while frozen', 'works', 'repaid',
  await chain.invoke(keys.borrower, pool, 'submit', submitArgs('borrower', 'token_usdc', UNIT, RequestType.Repay)));

// ---- 6. an outsider tries the DAO lane
{
  const op = await chain.callOp(guardian, 'set_status', { pool, pool_status: 0 });
  // The simulation asks for the DAO's signature; the outsider sends it without one.
  const sent = await chain.submit(await chain.prepare(keys.anyone, op, 'outsider set_status'));
  check(!sent.ok && (await status()) === 2, 'an outsider changed the pool status');
  await record('Outsider calls the guardian to unfreeze the pool', 'fails, no DAO signature', 'rejected', sent, 'auth');
}

// ---- 7. recovery
for (let i = 0; i < policy.normal_rounds; i++) setup(await setPrice(NORMAL), 'back to the normal price');
{
  const inc = await chain.view<{ id: number; opened_ledger: number }>(engine, 'open_incident', target);
  while ((await chain.server.getLatestLedger()).sequence <= inc.opened_ledger + policy.min_hold_ledgers) await sleep(3_000);
  const sent = await chain.invoke(keys.anyone, engine, 'recover', target);
  const closed = await chain.view<{ outcome: number }>(engine, 'incident', { id: inc.id });
  check(closed.outcome === 1 && (await status()) === 1, 'the pool did not recover');
  await record('Recovery after 3 normal rounds, sent by an outsider', 'pool is Active again', `incident ${inc.id} closed as Recovered`, sent);
}
await record('Borrow of 10 tUSDC after recovery', 'works', 'borrowed',
  await chain.invoke(keys.borrower, pool, 'submit', submitArgs('borrower', 'token_usdc', 10n * UNIT, RequestType.Borrow)));

rec.scenario.finished_at = new Date().toISOString();
saveRecord(rec);
