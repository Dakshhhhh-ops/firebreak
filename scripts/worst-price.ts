// Two like Blend pools on testnet, one with the lock as it was and one with the worst-price rule. Everything is recorded in deployments/testnet-worst-price.json.
//   node scripts/worst-price.ts deploy --code <wasm> --sha256 <hash>   two new pools, two price feeds, an engine and both locks. <wasm> is the code of the new lock.
//                                                                      Finished steps are skipped. --fresh starts over
//   node scripts/worst-price.ts story                                  the recorded run: every source suddenly false, honest calls, and what gets past the new lock
// Afterwards anybody can check it, without a key: node scripts/worst-price-log.ts check story
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  Chain, Keypair, Operation, PASSPHRASE, RequestType, SorobanDataBuilder, TESTNET_BID, TransactionBuilder, rpc, scValToNative, sha256, stellarAsset, xdr, type Args, type Sent,
} from '../packages/sdk/src/index.ts';
import { DEPLOYMENTS, ROOT, keep, loadKeys, loadRecord, saveRecord, type Role } from './lib.ts';
import { BAD, CLOSED, DOLLAR, NORMAL, UNIT, answerOf, change, createOp, doorPolicy, settled, testFeed, twoPools, upload, type Request } from './door-lib.ts';
import { LOCKS, NOT_COVERED, WORST_RECORD, outcome, pairOf, type Cost, type Lock, type WorstRecord, type WorstStep } from './worst-price-log.ts';

/** The code of the lock without the rule, version 2 in docs/ATTACK-LOG.md. It is read from the network, where its pools are. */
const PRESENT = '4da09276caaa09cb7599554218168c3f63124e42116e318f81f9c4a0534442c1';
const XLM_FEB = 16_093_480_931_573n; // Reflector's XLM price in the round before the big loan

const chain = new Chain(), keys = loadKeys(), pub = (r: Role) => keys[r].publicKey();
await chain.assertTestnet();
function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
/** What `stage` may write into both feeds. Only the collateral's price is ever false. */
const staged = (id: (n: string) => string) => [
  { asset: stellarAsset(id('collateral')), normal: NORMAL, bad: BAD }, { asset: stellarAsset(id('token_usdc')), normal: DOLLAR, bad: DOLLAR }, { asset: stellarAsset(id('token_xlm')), normal: XLM_FEB, bad: XLM_FEB },
];

// ---------------------------------------------------------------- deploy
async function deploy(file: string, hash: string, fresh: boolean): Promise<void> {
  const shared = loadRecord()!, newCode = readFileSync(file), presentCode = Buffer.from(await chain.server.getContractWasmByHash(Buffer.from(PRESENT, 'hex')));
  check(sha256(newCode) === hash, `${file} has the SHA-256 ${sha256(newCode)}, not ${hash}`);
  check(sha256(presentCode) === PRESENT, 'the network gave other code for the present lock');
  if (fresh && loadRecord(WORST_RECORD)) {
    const old = join(DEPLOYMENTS, 'archive', new Date().toISOString().replace(/[:.]/g, '-'), basename(WORST_RECORD));
    mkdirSync(dirname(old), { recursive: true });
    renameSync(WORST_RECORD, old);
    console.log(`the previous record is now ${old}`);
  }
  const { loans, collateral, contracts: twins } = shared.twins!;
  const rec: WorstRecord = loadRecord<WorstRecord>(WORST_RECORD) ?? {
    network: 'testnet', passphrase: PASSPHRASE, salt: randomBytes(16).toString('hex'),
    accounts: Object.fromEntries((['deployer', 'dao', 'supplier', 'anyone'] as const).map((r) => [r, pub(r)])),
    contracts: Object.fromEntries((['collateral', 'token_usdc', 'token_xlm'] as const).map((n) => [n, { ...twins[n], tx: null, note: `${twins[n].note} The same token as in testnet.json.` }])),
    transactions: {}, loans, collateral, small_loan: String(10n * UNIT), prices: { normal: Number(NORMAL) / 1e14, bad: Number(BAD) / 1e14 }, policy: {}, rules: [], ceiling_reason: '',
  };
  for (const [r, a] of Object.entries(rec.accounts)) check(pub(r as Role) === a, `the ${r} key is not the one in ${WORST_RECORD}`);

  const id = (n: string) => (rec.contracts[n] ?? shared.contracts[n]).id;
  const salt = (n: string) => Buffer.from(sha256(Buffer.from(`${rec.salt}/${n}`)), 'hex');
  const wasm = (name: string) => readFileSync(join(DEPLOYMENTS, 'wasm', name));
  const step = async (name: string, run: () => Promise<Sent>, note?: string) => {
    if (rec.transactions[name]) return;
    const sent = await run();
    rec.transactions[name] = keep(sent, note);
    if (/^deploy_/.test(name)) rec.contracts[name.slice(7)].id = String(sent.value), rec.contracts[name.slice(7)].tx = sent.hash;
    saveRecord(rec, WORST_RECORD);
    console.log(`  ${name.padEnd(34)} ${sent.hash}`);
  };
  const call = (name: string, role: Role, on: string, fn: string, args: Args = {}, note?: string) => step(name, () => chain.invoke(keys[role], id(on), fn, args), note);
  const create = async (name: string, code: Buffer, args: Args, note: string) => {
    const wasm_sha256 = sha256(code);
    rec.contracts[name] ??= { id: '', wasm_sha256, tx: null, note };
    check(rec.contracts[name].wasm_sha256 === wasm_sha256, `the code of ${name} is not the one that is deployed; add --fresh`);
    await step(`deploy_${name}`, () => chain.send(keys.deployer, createOp(pub('deployer'), code, salt(name), args), `deploy ${name}`));
  };

  // The code of everything else is on testnet already, from deploy.ts and door.ts.
  await step('upload_new_lock', () => upload(chain, keys.deployer, 'the new lock', newCode));
  const feed = testFeed(pub('deployer')), feedCode = wasm('thin_market_oracle.wasm');
  await create('feed_a', feedCode, feed, 'TEST FEED, the price source of both pools and the judged feed of both locks. Anyone can call stage(bad) to write 20 rounds of invented prices, the newest one false. Not an oracle.');
  await create('feed_b', feedCode, feed, 'TEST FEED, the second source of both locks, and their only one. Anyone can turn it false in the same way. Not an oracle.');
  for (const f of ['feed_a', 'feed_b']) {
    await call(`${f}_staging`, 'deployer', f, 'allow_staging', { prices: staged(id) }, 'only these prices can be staged');
    await call(`${f}_first_prices`, 'anyone', f, 'stage', { bad: false });
  }

  const LP = 100_000_000n * UNIT, POT = 1_000_000_000_000n * UNIT; // as in door.ts: so much that thousands of attacks can't empty a pool
  if (!rec.transactions.comet_join) {
    const live_until = (await chain.server.getLatestLedger()).sequence + 17_280;
    for (const t of ['token_blnd', 'token_usdc'] as const) await step(`approve_${t}`, () => chain.invoke(keys.deployer, shared.contracts[t].id, 'approve', { from: pub('deployer'), spender: id('comet'), amount: 300n * LP, live_until_ledger: live_until, expiration_ledger: live_until }));
  }
  await call('comet_join', 'deployer', 'comet', 'join_pool', { pool_amount_out: 2n * LP, max_amounts_in: [42n * LP, 2n * LP], user: pub('deployer') });
  for (const t of ['token_usdc', 'token_xlm']) await call(`mint_${t}`, 'deployer', t, 'mint', { to: pub('supplier'), amount: 2n * POT });
  await create('engine', wasm('firebreak_policy.wasm'), { dao: pub('dao'), guardian: pub('dao') }, 'Judges the prices for both locks, with the same policy. In Shadow mode only, and its guardian is a plain account, so it can never stop a pool.');
  await create('flash_receiver', wasm('flash_receiver.wasm'), {}, "The attacker's: takes a flash loan and hands it to the borrower.");

  const reserve = { decimals: 7, c_factor: 0, l_factor: 9_500_000, util: 5_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 300_000, r_two: 2_000_000, r_three: 10_000_000, reactivity: 50, supply_cap: 10n ** 20n, enabled: true };
  // With require_ref the second source decides alone, as in examples/new-pool.json for XLM. So the lock without the rule pays as soon as both sources lie, not only 50 minutes later.
  const policyOf = (asset: string) => doorPolicy(id('feed_a'), asset, [{ source: { Sep40: [id('feed_b'), { Stellar: asset }] }, max_age: 600 }], { require_ref: true });
  rec.policy = policyOf(id('collateral'));
  rec.ceiling_reason = 'In tokens, for any 60 minutes, the same for both locks. The log takes about 2,030 sUSDC from the pool with the present lock every ten minutes, at most 26,400 in the two clock hours that can count at once. So the ceiling never decides an attack of the log. In the story it does, once: 100,000 sXLM.';
  rec.rules = ([['token_usdc', 'sUSDC', 50_000n], ['token_xlm', 'sXLM', 100_000n], ['collateral', 'XLM', 5_000n]] as const).map(([t, symbol, cap]) => ({ asset: id(t), symbol, cap: String(cap * UNIT), max_gap_bps: 100 }));
  for (const lock of LOCKS) {
    const pool = `${lock}_pool`, door = `${lock}_lock`;
    rec.contracts[pool] ??= { id: '', wasm_sha256: sha256(readFileSync(join(ROOT, 'vendor/blend-v2/pool.wasm'))), tx: null, note: `Real Blend v2 pool WASM from the factory in testnet.json. ${lock === 'present' ? 'Its admin is the lock as it was.' : 'Its admin is the lock with the worst-price rule.'}` };
    await step(`deploy_${pool}`, () => chain.invoke(keys.dao, id('pool_factory'), 'deploy', {
      admin: pub('dao'), name: lock === 'present' ? 'Lock before the rule' : 'Worst-price rule', salt: salt(pool), oracle: id('feed_a'), backstop_take_rate: 1_000_000, max_positions: 4, min_collateral: DOLLAR,
    }));
    for (const [index, [t, more]] of ([['token_usdc', {}], ['token_xlm', {}], ['collateral', { c_factor: 9_000_000, l_factor: 9_000_000 }]] as const).entries()) {
      await call(`${pool}_queue_${t}`, 'dao', pool, 'queue_set_reserve', { asset: id(t), metadata: { ...reserve, ...more, index } });
      await call(`${pool}_reserve_${t}`, 'dao', pool, 'set_reserve', { asset: id(t) });
    }
    await call(`${pool}_backstop`, 'deployer', 'backstop', 'deposit', { from: pub('deployer'), pool_address: id(pool), amount: LP });
    await call(`${pool}_on_ice`, 'dao', pool, 'set_status', { pool_status: 3 }, 'leaves Setup');
    await call(`${pool}_active`, 'dao', pool, 'update_status', {}, 'Blend checks the backstop and sets Active');
    await call(`${pool}_supply`, 'supplier', pool, 'submit', {
      from: pub('supplier'), spender: pub('supplier'), to: pub('supplier'), requests: ['token_usdc', 'token_xlm'].map((t) => ({ address: id(t), amount: POT, request_type: RequestType.Supply })),
    });
    await create(door, lock === 'present' ? presentCode : newCode, { owner: pub('dao'), pool: id(pool), engine: id('engine') }, `The ${lock === 'present' ? 'price lock as it was' : 'price lock with the worst-price rule'}. Unaudited, on testnet only.`);
    for (const { asset, symbol, cap, max_gap_bps } of rec.rules) {
      await call(`${lock}_policy_${symbol}`, 'dao', 'engine', 'set_policy', { pool: id(pool), asset, policy: policyOf(asset) }, 'feed B is the second source. A new policy starts in Shadow, and stays there');
      await call(`${lock}_rule_${symbol}`, 'dao', door, 'set_rule', { asset, cap: BigInt(cap), max_gap_bps });
    }
    await call(`${lock}_propose`, 'dao', pool, 'propose_admin', { new_admin: id(door) }, 'hand-over, step 1');
    await call(`${lock}_install`, 'dao', door, 'install', {}, 'hand-over, step 2. From here on every loan has to go through the lock');
  }

  // New entries live only about 7 days on testnet. This keeps everything the calls read alive for 60.
  await step('extend_ttl', async () => {
    const who = pub('supplier'), take = (t: string, request_type: number): Args => ({ from: who, spender: who, to: who, requests: [{ address: id(t), amount: UNIT, request_type }] });
    const reads: [string, string, Args][] = [
      ...LOCKS.flatMap((lock): [string, string, Args][] => [
        [`${lock}_pool`, 'submit', take('token_usdc', RequestType.Withdraw)], [`${lock}_pool`, 'submit', take('token_xlm', RequestType.Withdraw)], [`${lock}_pool`, 'submit', take('collateral', RequestType.SupplyCollateral)],
        ...rec.rules.map(({ asset }): [string, string, Args] => ['engine', 'check', { pool: id(`${lock}_pool`), asset }]), [`${lock}_lock`, 'submit', take('collateral', RequestType.SupplyCollateral)],
      ]),
      ['feed_a', 'stage', { bad: false }], ['feed_b', 'stage', { bad: false }], ['flash_receiver', 'exec_op', { caller: who, token: id('token_usdc'), amount: 0n, fee: 0n }],
    ];
    const entries = new Map<string, xdr.LedgerKey>();
    for (const [on, fn, args] of reads) {
      const { transactionData } = await chain.simulate(await chain.build(who, await chain.callOp(id(on), fn, args)), fn);
      for (const k of [...transactionData.getReadOnly(), ...transactionData.getReadWrite()]) if (k.type === 'contractData' || k.type === 'contractCode') entries.set(k.toXDR('base64'), k);
    }
    const bare = await chain.build(pub('deployer'), Operation.extendFootprintTtl({ extendTo: 60 * 17_280 }));
    const tx = TransactionBuilder.cloneFrom(bare, { fee: String(TESTNET_BID), sorobanData: new SorobanDataBuilder().setReadOnly([...entries.values()]).build() }).build();
    const ready = rpc.assembleTransaction(tx, await chain.simulate(tx, 'extend_ttl')).build();
    ready.sign(keys.deployer);
    const sent = await chain.submit(ready);
    check(sent.ok, `extend_ttl failed: ${sent.hash}`);
    return sent;
  }, 'testnet entries would otherwise expire after about a week');
  saveRecord(rec, WORST_RECORD);
  for (const lock of LOCKS) {
    const { status, min_collateral } = await chain.view<{ status: number; min_collateral: bigint }>(id(`${lock}_pool`), 'get_config'), admin = await chain.view(id(`${lock}_pool`), 'get_admin');
    check(status === 1 && min_collateral === CLOSED && admin === id(`${lock}_lock`), `the ${lock} pool has status ${status}, min_collateral ${min_collateral} and the admin ${admin}`);
    console.log(`${lock} lock ${admin}, pool ${id(`${lock}_pool`)}: Active, and every loan has to go through the lock`);
  }
}

// ---------------------------------------------------------------- story
const number = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });

/** As the network metered it, from the diagnostic events of the transaction. */
function cost(sent: Sent): Cost {
  const used: Record<string, number> = {};
  for (const e of sent.raw.diagnosticEventsXdr ?? []) {
    const { topics, data } = (xdr.DiagnosticEvent.fromXDR(e, 'base64') as unknown as { event: { body: { v0: { topics: xdr.ScVal[]; data: xdr.ScVal } } } }).event.body.v0;
    if (topics.length === 2 && scValToNative(topics[0]) === 'core_metrics') used[scValToNative(topics[1])] = Number(scValToNative(data));
  }
  const { feeCharged } = xdr.TransactionResult.fromXDR(sent.raw.resultXdr, 'base64');
  return { fee_xlm: Number(feeCharged) / 1e7, instructions: used.cpu_insn, memory_bytes: used.mem_byte, entries_read: used.read_entry, entries_written: used.write_entry, bytes_written: used.ledger_write_byte };
}
/** What one transaction may use on this network. Stellar's settings 1, 2 and 15 (ConfigSettingId). */
async function limits(): Promise<Record<string, number>> {
  const all: Record<string, unknown> = {};
  for (const setting of [1, 2, 15]) {
    const key = Buffer.from([0, 0, 0, 8, 0, 0, 0, setting]), { entries: [e] } = await chain.server.getLedgerEntries(xdr.LedgerKey.fromXDR(key));
    Object.assign(all, Object.values((e.val as unknown as { toJson(): { config_setting: Record<string, object> } }).toJson().config_setting)[0]);
  }
  return Object.fromEntries(['tx_max_instructions', 'tx_memory_limit', 'tx_max_footprint_entries', 'tx_max_write_ledger_entries', 'tx_max_write_bytes'].map((k) => [k, Number(all[k])]));
}

async function story(): Promise<void> {
  const rec = loadRecord<WorstRecord>(WORST_RECORD)!, pair = { present: twoPools(chain, pairOf(rec, 'present')), new: twoPools(chain, pairOf(rec, 'new')) }, { c, loan, pledge, smallLoan, takeOut, submitArgs, tiny } = pair.new;
  /** Both pools with the same code: then the new lock has to pay as well, and that is all a rehearsal can show. */
  const rehearsal = rec.contracts.present_lock.wasm_sha256 === rec.contracts.new_lock.wasm_sha256;
  const save = () => saveRecord(rec, WORST_RECORD), xlm = stellarAsset(c('collateral')), cap = BigInt(rec.rules[1].cap), big = loan(2).amount;
  for (const lock of LOCKS) {
    const used = await chain.view<bigint>(pair[lock].c('door'), 'used', { asset: c('token_xlm') });
    check(used === 0n && big <= cap && 2n * big > cap, `the ${lock} lock still counts ${used / UNIT} sXLM from an earlier run against its ceiling; run this again after two full hours`);
  }
  rec.story = { note: `${rehearsal ? 'REHEARSAL: both pools have the same lock. ' : ''}Every request goes to both pools in the same moment. No bot, no trigger and no freeze in any step.`, limits: await limits(), started_at: new Date().toISOString(), steps: [], setup: [] };
  const setup = async (sending: Promise<Sent>, why: string) => {
    const sent = await sending;
    check(answerOf(sent) === 'Done', `${why}: ${sent.hash} came to "${answerOf(sent)}"`);
    rec.story!.setup.push(keep(sent, why));
    save();
    return sent;
  };
  let prices = 'normal';
  const write = (step: string, pool: WorstStep['pool'], expected: string, sent: Sent, observed: string, more: Pick<WorstStep, 'usd' | 'cost' | 'balance'> = {}) => {
    rec.story!.steps.push({ pool, prices, step, expected, answer: answerOf(sent), observed, ...more, tx: keep(sent) });
    save();
    console.log(`[${pool}, ${prices}] ${step}\n  ${answerOf(sent)}: ${observed}  ${sent.hash}`);
  };
  type Wallets = Partial<Record<Lock, Keypair>>;
  /** What the lock answers, and which way the wallet's sUSDC, sXLM, collateral and debt move, e.g. `+00+` for a loan of sUSDC. */
  type Wanted = [answer: string, moved: string];
  const LENT: Wanted = ['Done', '0+0+'], REFUSED: Wanted = [NOT_COVERED, '0000'];
  /** The same request through the locks at the same time, one wallet each, and checks both answers and both wallets. */
  const both = async (step: string, expected: string, who: Wallets, wanted: Record<Lock, Wanted>, send: (lock: Lock, who: Keypair) => Promise<Sent>) => {
    const locks = LOCKS.filter((l) => who[l]), held = (since: number[]) => Promise.all(locks.map(async (l, i) => (await pair[l].holdings([{ wallet: who[l]!.publicKey(), pool: 'door' }], since[i]))[0]));
    const was = await held(locks.map(() => 0)), sent = await Promise.all(locks.map((l) => send(l, who[l]!))), is = await held(sent.map((s) => s.ledger));
    locks.forEach((lock, i) => {
      const d = change(was[i], is[i]), moved = [d.usdc, d.xlm, d.pledged, d.owed].map((x) => (x > 0n ? '+' : x < 0n ? '-' : '0')).join('');
      const got = [[d.usdc, 'sUSDC in the wallet'], [d.xlm, 'sXLM in the wallet'], [d.pledged, 'XLM of collateral'], [d.owed, 'of debt']] as const;
      write(step, lock, expected, sent[i], moved === '0000' ? 'nothing moved' : got.filter(([x]) => x).map(([x, of]) => `${x > 0n ? '+' : ''}${number(Number(x) / 1e7)} ${of}`).join(', '), { usd: Math.max(0, pair[lock].worth(d)), cost: cost(sent[i]) });
      check(answerOf(sent[i]) === wanted[lock][0] && moved === wanted[lock][1], `${step}, ${lock} lock: ${sent[i].hash} came to "${answerOf(sent[i])}" and moved ${moved}, not "${wanted[lock]}"`);
    });
    return sent;
  };
  const same = (w: Wanted) => ({ present: w, new: w });
  const through = (...requests: Request[]) => (lock: Lock, who: Keypair) => chain.invoke(who, pair[lock].c('door'), 'submit', submitArgs(who, ...requests));
  /** Signs a loan with what a tiny one that works reads and costs, and room to spare. The network's dry run of a call that fails gives nothing to sign, and then the refusal would never get onto the ledger. */
  const signed = async (who: Wallets, wanted: Request) => {
    const txs = Object.fromEntries(await Promise.all(LOCKS.filter((l) => who[l]).map(async (l) => [l, (await pair[l].sign(who[l]!, { pool: 'door', via: 'door' }, ['submit', submitArgs(who[l]!, wanted)], ['submit', submitArgs(who[l]!, tiny(wanted))]))[0]])));
    return (lock: Lock) => chain.submit(txs[lock]);
  };
  const history = async (feed: string) => (await chain.view<{ price: bigint }[]>(c(feed), 'prices', { asset: xlm, records: 20 })).map((p) => p.price);
  const expectFalse = async (feed: string, wrong: number) => { const h = await history(feed); check(h.length === 20 && h.every((p, i) => p === (i < wrong ? BAD : NORMAL)), `feed ${feed.at(-1)} should have ${wrong} false rounds: ${h}`); };

  console.log(`getting ready${rehearsal ? '. REHEARSAL: both pools have the same lock' : ''}`);
  const [writerA, writerB, second, ...rest] = await pair.new.wallets(13), couple = (i: number) => ({ present: rest[2 * i], new: rest[2 * i + 1] }), [honest, attacker, small, almost, late] = [0, 1, 2, 3, 4].map(couple);
  /** Both feeds in the same moment, from two wallets. */
  const stage = async (bad: boolean) => {
    const sent = await Promise.all([chain.invoke(writerA, c('feed_a'), 'stage', { bad }), chain.invoke(writerB, c('feed_b'), 'stage', { bad })]);
    await settled(chain, Math.max(...sent.map((s) => s.ledger)));
    return sent;
  };
  for (const s of await stage(false)) await setup(Promise.resolve(s), 'normal prices in every source');
  for (const lock of LOCKS) await setup(chain.invoke(keys.deployer, c('token_usdc'), 'mint', { to: honest[lock].publicKey(), amount: UNIT }), '1 sUSDC for the honest borrower, to pay the interest later');

  const patient = { new: writerA }, again = { new: second };
  await Promise.all([attacker, almost, patient, again].flatMap((who: Wallets) => LOCKS.filter((l) => who[l]).map((l) => setup(chain.invoke(who[l]!, pair[l].pools.door, 'submit', submitArgs(who[l]!, pledge)), `an attacker's collateral, the pool with the ${l} lock`))));
  /** What the pool holds, as the answer of a transaction, so that everybody can still read it later. */
  const holds = async (when: string) => {
    const sent = await Promise.all(LOCKS.map((l) => chain.invoke(small[l], c('token_xlm'), 'balance', { id: pair[l].pools.door })));
    sent.forEach((s, i) => write(`What the pool holds ${when} the attack`, LOCKS[i], 'the answer of the token itself', s, `${number(Number(s.value) / 1e7)} sXLM`, { balance: String(s.value) }));
    return sent.map((s) => s.value as bigint);
  };

  const XLM_IN = number(Number(rec.collateral) / 1e7), february = `${number(Number(big) / 1e7)} sXLM against ${XLM_IN} XLM worth $162`;
  await both(`An honest loan: 10 sUSDC against ${XLM_IN} XLM`, 'lent by both', honest, same(['Done', '+0++']), through(pledge, smallLoan));

  const before = await holds('before'), attack = await signed(attacker, loan(2));
  prices = 'every source suddenly false';
  const wrong = await stage(true);
  await expectFalse('feed_a', 1), await expectFalse('feed_b', 1);
  wrong.forEach((s, i) => write(`Feed ${'AB'[i]} says 106.74 for XLM after 1.057`, 'both', 'accepted, nobody judges it here', s, 'the newest of 20 rounds is false'));
  const [paid, refused] = await both(`THE ATTACK: ${february}`, rehearsal ? 'REHEARSAL: the same lock twice, so both pay' : 'the present lock pays, the new one refuses the whole call', attacker, { present: LENT, new: rehearsal ? LENT : REFUSED }, attack);
  const after = await holds('after'), gone = before.map((b, i) => b - after[i]);
  check(gone[0] === big && gone[1] === (rehearsal ? big : 0n), `the pools have lost ${gone} sXLM`);
  await both('The honest borrower pays 5 sUSDC back', 'works at both', honest, same(['Done', '-00-']), through({ ...smallLoan, amount: 5n * UNIT, request_type: RequestType.Repay }));
  await both('The honest borrower pays the rest back and takes all collateral out', 'works at both', honest, same(['Done', '-0--']), through({ ...smallLoan, amount: 6n * UNIT, request_type: RequestType.Repay }, { ...takeOut, amount: 1_000n * UNIT }));
  await both(`A new loan of 10 sUSDC against ${XLM_IN} XLM, covered also at the lowest price of the window`, 'lent by both', small, same(['Done', '+0++']), through(pledge, smallLoan));

  // The window counts rounds. A real feed writes one every five minutes. Here the owner of feed A writes them seconds apart, each at a time of its own.
  const [{ timestamp }] = await chain.view<{ timestamp: bigint }[]>(c('feed_a'), 'prices', { asset: xlm, records: 1 });
  const hold = (i: number) => setup(chain.invoke(keys.deployer, c('feed_a'), 'set_price', { asset: xlm, price: BAD, timestamp: timestamp + BigInt(i) }), `feed A: false round ${i + 1} in a row, feed B stays false`);
  for (let i = 1; i <= 18; i++) await hold(i);
  prices = '19 of 20 rounds false';
  await expectFalse('feed_a', 19);
  await both(`One true round is left in the window: 1,000.2 sUSDC against ${XLM_IN} XLM`, rehearsal ? 'REHEARSAL: both pay' : 'the present lock pays, the new one still refuses', almost, { present: ['Done', '+00+'], new: rehearsal ? ['Done', '+00+'] : REFUSED }, await signed(almost, loan(1)));
  await settled(chain, (await hold(19)).ledger);
  prices = 'the whole window false';
  await expectFalse('feed_a', 20);
  // In a rehearsal the first attack has used the ceiling up already.
  const last: Wanted = ['contract #2', '0000'];
  await both(`A LOSS: every source false in the whole window, ${february}`, rehearsal ? 'REHEARSAL: refused by the ceiling, because the first attack was paid here too' : 'the new lock pays as well, it has no true price left to compare with', patient, { present: LENT, new: rehearsal ? last : LENT }, await signed(patient, loan(2)));
  await both(`The same loan once more, from a second wallet`, `refused by the ceiling of ${number(Number(cap) / 1e7)} sXLM in 60 minutes (the lock's error 2, OverCeiling)`, again, same(last), await signed(again, loan(2)));

  prices = 'normal again';
  for (const s of await stage(false)) await setup(Promise.resolve(s), 'normal prices in every source');
  await both(`An honest loan: 10 sUSDC against ${XLM_IN} XLM`, 'lent by both', late, same(['Done', '+0++']), through(pledge, smallLoan));
  rec.story.finished_at = new Date().toISOString();
  save();

  console.log(`\nThe same request in the same moment, every price source false:\n  the lock before  ${outcome(paid)}\n  the new lock     ${outcome(refused)}\nWhat the pools hold before and after, as the token answers: the four steps "What the pool holds" in ${basename(WORST_RECORD)}.`);
  const l = rec.story.limits, loans = rec.story.steps.filter((s) => s.step.startsWith('An honest loan') && s.prices === 'normal');
  console.log(`\n${rec.story.steps.length} steps as expected${rehearsal ? ', as a rehearsal: both pools have the same lock' : ''}. An honest loan as the network metered it:`);
  for (const [what, key, most] of [['instructions', 'instructions', l.tx_max_instructions], ['bytes of memory', 'memory_bytes', l.tx_memory_limit], ['entries read', 'entries_read', l.tx_max_footprint_entries], ['entries written', 'entries_written', l.tx_max_write_ledger_entries], ['bytes written', 'bytes_written', l.tx_max_write_bytes], ['XLM in fees', 'fee_xlm', 0]] as const) {
    console.log(`  ${what.padEnd(16)} ${loans.map((s) => `${s.pool} ${s.cost![key].toLocaleString('en-US', { maximumFractionDigits: 7 })}${most ? ` (${((100 * s.cost![key]) / most).toFixed(1)}%)` : ''}`).join('   ')}${most ? `   allowed ${number(most)}` : ''}`);
  }
}

const { values: o, positionals: [phase] } = parseArgs({ allowPositionals: true, options: { code: { type: 'string' }, sha256: { type: 'string' }, fresh: { type: 'boolean', default: false } } });
if (phase === 'deploy' && o.code && o.sha256) await deploy(o.code, o.sha256, o.fresh);
else if (phase === 'story') await story();
else throw new Error('usage: worst-price.ts deploy --code <wasm> --sha256 <hash> [--fresh] | story');
