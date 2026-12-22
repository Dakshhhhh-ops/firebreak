// Run through scripts/scenario-testnet.sh, after deploy-testnet.sh. Each step checks its own result and aborts on a surprise.
// Phases: bot (response time of the real bot), story (main pool, ends frozen), sandbox (a visitor's walkthrough),
// recover (at least 30 minutes, finishes the story), price (publishes one normal price). No argument: the first four.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import {
  Chain, Mode, Outcome, POLICY_ERROR, POOL_STATUS, RequestType, SorobanDataBuilder, TransactionBuilder, readHoldId, readIncident, readOpenIncident,
  readAssets, sleep, stellarAsset, xdr, type Args, type Sent,
} from '../packages/sdk/src/index.ts';
import { chainTime, fund, keep, loadKeys, loadRecord, policyFor, saveRecord, type BotSample, type Role, type ScenarioStep, type TxEntry } from './lib.ts';

const UNIT = 10_000_000n;
const NORMAL = 1_057n * 10n ** 11n; // 1.057, the last trade before the February incident
const BAD = 10_674n * 10n ** 12n; // 106.74, the February print
const NOT_TRIPPED = `contract #${POLICY_ERROR.NotTripped}`;
const INVALID_POOL_STATUS = 'contract #1206'; // Blend PoolError
const ROUND_SECONDS = 300n; // the feed's resolution

const chain = new Chain();
await chain.assertTestnet();
const keys = loadKeys();
const rec = loadRecord()!;
if (!rec?.contracts.policy_engine) throw new Error('nothing deployed; run scripts/deploy-testnet.sh first');
const id = (n: string) => rec.contracts[n].id;
const pub = (r: Role) => keys[r].publicKey();
const [pool, engine, guardian, feed, asset] = [id('pool'), id('policy_engine'), id('guardian'), id('test_feed'), id('token_ustry')];
const target = { pool, asset };
const policy = policyFor(feed, asset);

const statusOf = async (p: string) => (await chain.view<{ status: number }>(p, 'get_config')).status;
const status = () => statusOf(pool);
const incidents = () => chain.view<number>(engine, 'incident_count');
const openIncident = () => readOpenIncident(chain, engine, target);
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}

/** Reads the file again before each write, so `sandbox` can run while `recover` waits. */
function update(change: () => void): void {
  Object.assign(rec, loadRecord());
  change();
  saveRecord(rec);
}

async function note(steps: () => ScenarioStep[], p: string, step: string, expected: string, observed: string, sent: Sent, error?: string): Promise<void> {
  const s = await statusOf(p);
  const tx = keep(sent);
  check(tx.ok === !error && (!error || (tx.error ?? '').startsWith(error)), `${step}: ${tx.hash} ${tx.ok ? 'succeeded' : `failed with ${tx.error}`}`);
  update(() => steps().push({ step, expected, observed, pool_status: `${s} ${POOL_STATUS[s]}`, tx }));
  console.log(`${step}\n  ${observed} | pool ${POOL_STATUS[s]} | ${tx.ok ? 'success' : `FAILED (${tx.error})`} ${tx.hash}`);
}
const record = (step: string, expected: string, observed: string, sent: Sent, error?: string) => note(() => rec.scenario!.steps, pool, step, expected, observed, sent, error);
/** A transaction the story needs but that is not a step of it. Its hash is kept too. */
function setup(sent: Sent, why: string): TxEntry {
  const tx = keep(sent, why);
  update(() => rec.scenario!.setup.push(tx));
  return tx;
}

async function setPrice(price: bigint, ts?: bigint): Promise<Sent> {
  const last = await chain.view<bigint>(feed, 'last_timestamp');
  const now = BigInt(await chainTime(chain));
  return chain.invoke(keys.deployer, feed, 'set_price', { asset: stellarAsset(asset), price, timestamp: ts ?? (now > last ? now : last + 1n) });
}
const submitArgs = (role: Role, token: string, amount: bigint, request_type: number): Args =>
  ({ from: pub(role), spender: pub(role), to: pub(role), requests: [{ address: token, amount, request_type }] });

/** Main pool Active, no open incident, and enough normal prices in the window. The DAO clears what an earlier run left. */
async function clean(): Promise<void> {
  if (await openIncident()) setup(await chain.invoke(keys.dao, engine, 'resolve', target), 'DAO closes the open incident by hand');
  if ((await status()) > 1) {
    setup(await chain.invoke(keys.dao, guardian, 'set_status', { pool, pool_status: 3 }), 'DAO lifts the freeze by hand');
    setup(await chain.invoke(keys.anyone, pool, 'update_status'), 'Blend sets the pool Active');
  }
  check((await status()) <= 1, 'the pool is not active at the start');
  const now = BigInt(await chainTime(chain));
  const last = await chain.view<bigint>(feed, 'last_timestamp');
  // the window reaches back records + 1 resolutions; leave room for the prices and bot runs that follow
  const window = 14n * ROUND_SECONDS;
  const rounds = (await chain.view<{ price: bigint; timestamp: bigint }[] | undefined>(feed, 'prices', { asset: stellarAsset(asset), records: 20 })) ?? [];
  if (rounds.filter((r) => r.price === NORMAL && r.timestamp >= now - window).length >= 10) return;
  const from = last + 1n > now - window ? last + 1n : now - window;
  for (let i = 0n; i < 19n; i++) setup(await setPrice(NORMAL, from + ((now - from) * i) / 18n), 'normal price');
}

// ---------------------------------------------------------------- bot
/** Starts the real bot and publishes a bad price at a moment it can't know. The bot only polls the chain. */
async function bot(samples = 5): Promise<void> {
  await clean();
  setup(await chain.invoke(keys.dao, engine, 'set_policy', { ...target, policy }), 'DAO writes the tested policy');
  setup(await setPrice(NORMAL), 'normal price, because going Active needs a fresh one');
  setup(await chain.invoke(keys.dao, engine, 'set_mode', { ...target, mode: 1 }), 'Active for the bot runs');
  const exe = process.env.FIREBREAK_BOT;
  const args = ['run', '--policy', engine, '--watch', `${pool}:${asset}`];
  const env = { ...process.env, FIREBREAK_BOT_SECRET: keys.bot.secret() };
  const child = exe ? spawn(exe, args, { env }) : spawn('cargo', ['run', '--release', '-q', '-p', 'firebreak-watcher', '--', ...args], { env });
  let exited: string | null = null;
  child.on('error', (e) => { exited = String(e); });
  child.on('exit', (c) => { exited ??= `exit ${c}`; });
  child.stderr.on('data', (d) => process.stderr.write(`bot: ${d}`));
  type Line = { event: string; tx?: string; status?: string; response_seconds?: number };
  const lines: Line[] = [];
  createInterface({ input: child.stdout }).on('line', (l) => { console.log(`bot: ${l}`); lines.push(JSON.parse(l)); });
  update(() => { rec.scenario!.bot = []; });
  try {
    for (let i = 0; i < samples; i++) {
      setup(await setPrice(NORMAL), 'normal price before a bot run');
      const wait = 10_000 + Math.random() * 20_000;
      await sleep(wait);
      const from = lines.length;
      const price = keep(await setPrice(BAD), 'bad price for a bot run');
      let hit: Line | undefined;
      for (let t = 0; t < 120 && !hit; t++) {
        if (exited) throw new Error(`the bot stopped: ${exited}`);
        await sleep(1_000);
        hit = lines.slice(from).find((l) => l.event === 'trigger' && l.tx);
      }
      check(!!hit, 'the bot did not trigger within 120 s');
      const trigger = keep(await chain.lookup(hit.tx!), 'sent by the bot');
      check(trigger.ok && (await status()) === 2, `the bot's trigger ${trigger.hash} did not freeze the pool`);
      const sample: BotSample = {
        price, trigger, response_seconds: (Date.parse(trigger.closed_at) - Date.parse(price.closed_at)) / 1000, bot_reported_seconds: hit.response_seconds ?? null,
      };
      update(() => rec.scenario!.bot!.push(sample));
      console.log(`bot run ${i + 1}: ${sample.response_seconds} s, ${trigger.ledger - price.ledger} ledger(s) after the bad price`);
      // normal price first, or the bot would freeze the pool again
      setup(await setPrice(NORMAL), 'normal price after a bot run');
      await clean();
    }
  } finally {
    child.kill();
  }
}

// ---------------------------------------------------------------- story
async function story(): Promise<void> {
  await clean();
  setup(await chain.invoke(keys.dao, engine, 'set_policy', { ...target, policy }), 'DAO writes the tested policy, which starts in Shadow');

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
    const inc = await openIncident();
    check(inc?.mode === Mode.Shadow && inc.hold === 0 && (await status()) <= 1, 'Shadow mode touched the pool');
    await record('Trigger in Shadow mode, sent by an outsider', 'incident recorded, pool untouched', `Shadow incident ${inc.id} recorded`, sent);
  }

  // ---- 3. the DAO promotes the policy
  await record('DAO promotes the policy to Active', 'accepted', 'mode is Active', await chain.invoke(keys.dao, engine, 'set_mode', { ...target, mode: 1 }));

  // ---- 4. a borrow that only works at the bad price, signed before the freeze
  setup(await setPrice(BAD), 'bad price again');
  const loot = submitArgs('borrower', id('token_usdc'), 50_000n * UNIT, RequestType.Borrow);
  const borrow = await chain.prepare(keys.borrower, await chain.callOp(pool, 'submit', loot), 'borrow at the bad price');
  {
    const sent = await chain.invoke(keys.anyone, engine, 'trigger', target);
    const inc = await openIncident();
    check(inc?.mode === Mode.Active && (await status()) === 2, 'the pool was not frozen');
    check(inc.hold !== 0 && inc.hold === (await readHoldId(chain, guardian, pool)), 'the freeze is not the hold of this incident');
    await record('Trigger in Active mode, sent by an outsider', 'pool goes to Admin_On_Ice', `Active incident ${inc.id} opened`, sent);
  }
  await record('Borrow of 50,000 tUSDC, which simulated successfully before the freeze', 'fails', 'Blend InvalidPoolStatus', await chain.submit(borrow), INVALID_POOL_STATUS);

  // ---- 5. exits stay open
  await record('Supplier withdraws 1,000 tUSDC while frozen', 'works', 'withdrawn',
    await chain.invoke(keys.supplier, pool, 'submit', submitArgs('supplier', id('token_usdc'), 1_000n * UNIT, RequestType.Withdraw)));
  await record('Borrower repays 1 tUSDC while frozen', 'works', 'repaid',
    await chain.invoke(keys.borrower, pool, 'submit', submitArgs('borrower', id('token_usdc'), UNIT, RequestType.Repay)));

  // ---- 6. an outsider tries the DAO lane
  {
    const op = await chain.callOp(guardian, 'set_status', { pool, pool_status: 0 });
    // The simulation asks for the DAO's signature; the outsider sends it without one.
    const sent = await chain.submit(await chain.prepare(keys.anyone, op, 'outsider set_status'));
    check(!sent.ok && (await status()) === 2, 'an outsider changed the pool status');
    await record('Outsider calls the guardian to unfreeze the pool', 'fails, no DAO signature', 'rejected', sent, 'auth');
  }
}

// ---------------------------------------------------------------- recover
/** The tested policy wants 6 normal rounds and a hold of 360 ledgers. Rounds are published in real time, one per 300 s. */
async function recover(): Promise<void> {
  const inc = await openIncident();
  check(inc?.mode === Mode.Active, 'no Active incident to recover from; run the story phase first');
  // Either would only show after the 30-minute wait.
  check(!inc.dao_only, 'only the DAO may close this incident');
  check(inc.hold === (await readHoldId(chain, guardian, pool)), 'the DAO has moved the pool since the freeze; run the story phase again');
  // A stale or tripping neighbour blocks recovery, and this phase only publishes prices for one asset.
  const watched = await readAssets(chain, engine, pool);
  check(watched.length === 1 && watched[0] === asset, `the pool has other policies: ${watched}`);
  // counted from the feed, so an interrupted run picks up where it stopped
  const normalRounds = async () => {
    const rounds = await chain.view<{ price: bigint; timestamp: bigint }[]>(feed, 'prices', { asset: stellarAsset(asset), records: 20 });
    const bad = rounds.findIndex((r) => r.price !== NORMAL);
    return { count: bad < 0 ? rounds.length : bad, last: rounds[0].timestamp };
  };
  for (;;) {
    const { count, last } = await normalRounds();
    const ledger = (await chain.server.getLatestLedger()).sequence;
    const held = ledger > inc.opened_ledger + policy.min_hold_ledgers;
    const now = BigInt(await chainTime(chain));
    if (count >= policy.normal_rounds && held && now - last < 400n) break;
    if (now - last >= ROUND_SECONDS || count === 0) {
      setup(await setPrice(NORMAL), 'back to the normal price');
      console.log(`normal round ${count + 1}; ${Math.max(0, inc.opened_ledger + policy.min_hold_ledgers - ledger)} ledgers of the hold left`);
    }
    await sleep(10_000);
  }
  const sent = await chain.invoke(keys.anyone, engine, 'recover', target);
  const closed = await readIncident(chain, engine, inc.id);
  check(closed?.outcome === Outcome.Recovered && (await status()) === 1, 'the pool did not recover');
  await record(`Recovery after ${policy.normal_rounds} normal rounds and a hold of ${policy.min_hold_ledgers} ledgers, sent by an outsider`, 'pool is Active again', `incident ${inc.id} closed as Recovered`, sent);
  await record('Borrow of 10 tUSDC after recovery', 'works', 'borrowed',
    await chain.invoke(keys.borrower, pool, 'submit', submitArgs('borrower', id('token_usdc'), 10n * UNIT, RequestType.Borrow)));
  update(() => { rec.scenario!.finished_at = new Date().toISOString(); });
}

// ---------------------------------------------------------------- sandbox
/** What the dashboard does for a judge, with a wallet that has only friendbot XLM. */
async function sandbox(): Promise<void> {
  const box = rec.sandbox!;
  const c = (n: string) => box.contracts[n].id;
  const t = { pool: c('pool'), asset: c('token_xlm') };
  update(() => { rec.sandbox!.walkthrough = []; });
  const me = keys.visitor;
  const log = (...a: [string, string, string, Sent]) => note(() => rec.sandbox!.walkthrough!, t.pool, ...a);
  const stage = (bad: boolean) => chain.invoke(me, c('feed'), 'stage', { bad });
  const borrow = (amount: string) => submitArgs('visitor', c('token_usd'), BigInt(amount), RequestType.Borrow);
  const refused = async (contractId: string, fn: string, args: Args, code: number, what: string) => {
    const e = await chain.build(pub('visitor'), await chain.callOp(contractId, fn, args)).then((tx) => chain.simulate(tx, fn)).then(() => null, (err) => err);
    check(e?.code === code, `${what}: expected error ${code}, got ${e ? e.message : 'success'}`);
    console.log(`${what}\n  refused with error ${code}`);
  };
  /** Any visitor, whatever the last one left behind. */
  const repair = async () => {
    await log('Visitor stages a normal history', 'works without any key of ours', '20 normal rounds, ending now', await stage(false));
    const open = await readOpenIncident(chain, c('policy_engine'), t);
    if (!open) return;
    while ((await chain.server.getLatestLedger()).sequence <= open.opened_ledger + 3) await sleep(2_000);
    await log('Visitor recovers the pool', 'pool is Active again', 'recovered', await chain.invoke(me, c('policy_engine'), 'recover', t));
  };
  await repair();
  await log('Visitor supplies 100 XLM from friendbot as collateral', 'works', 'supplied',
    await chain.invoke(me, t.pool, 'submit', submitArgs('visitor', t.asset, BigInt(box.attack.collateral), RequestType.SupplyCollateral)));
  await refused(t.pool, 'submit', borrow(box.attack.borrow), 1205, 'Borrow of 5,000 sUSD at the normal price');
  await refused(c('policy_engine'), 'trigger', t, POLICY_ERROR.NotTripped, 'Trigger at the normal price');
  await log('Visitor stages the bad price', 'works without any key of ours', 'newest round is 106.74', await stage(true));
  await chain.simulate(await chain.build(pub('visitor'), await chain.callOp(t.pool, 'submit', borrow(box.attack.borrow))), 'borrow at the bad price');
  console.log('The same borrow at the bad price\n  would go through (simulated, not sent)');
  await log('Visitor triggers', 'pool goes to Admin_On_Ice', 'frozen', await chain.invoke(me, c('policy_engine'), 'trigger', t));
  await refused(t.pool, 'submit', borrow(box.attack.borrow), 1206, 'The same borrow after the freeze');
  await repair();
  await log('Visitor borrows 10 sUSD', 'works', 'borrowed', await chain.invoke(me, t.pool, 'submit', borrow(box.attack.small_borrow)));
  check((await statusOf(t.pool)) === 1, 'the sandbox is not Active at the end');
}

// ---------------------------------------------------------------- run
const phase = process.argv[2] ?? 'all';
await fund(chain, pub('bot'));
await fund(chain, pub('visitor'));
if (phase === 'price') {
  update(() => { rec.scenario ??= { started_at: new Date().toISOString(), steps: [], setup: [] }; });
  setup(await setPrice(NORMAL), 'normal price, to keep the feed fresh');
} else if (phase === 'sandbox') await sandbox();
else if (phase === 'recover') await recover();
else if (phase === 'all' || phase === 'bot' || phase === 'story') {
  const old = rec.scenario;
  const kept = phase === 'story' && old ? { bot: old.bot, setup: old.setup } : {};
  update(() => { rec.scenario = { started_at: new Date().toISOString(), steps: [], setup: [], ...kept }; });
  if (phase !== 'story') await bot();
  if (phase !== 'bot') await story();
  if (phase === 'all') {
    await sandbox();
    await recover();
  }
} else throw new Error(`unknown phase ${phase}`);
