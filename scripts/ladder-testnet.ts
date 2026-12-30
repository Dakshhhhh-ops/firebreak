// The ladder of the page "Try to steal", live: a new pair of the same lock v3 code and a real Blend pool, on the test network, whose two price
// sources are test feeds (contracts/fixtures/ladder-feed). One call of a third copy, the harness, writes a rung's prices and then asks the lock for the loans,
// so a dry run of that one call shows what the lock answers to those prices, now. The page asks it without a key.
//   node scripts/ladder-testnet.ts <ladder_feed.wasm>   about 6 minutes. Run by .github/workflows/ladder-testnet.yml with new wallets that
//                                                      the faucet pays. Nobody keeps their keys. Writes deployments/testnet-ladder.json
// Everything else mirrors scripts/new-pool.ts (Blend's own code, our copy of its factory and insurance fund) and worst-price.ts (the pool, the policy, the rules).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Address, Asset, Operation, PASSPHRASE, RequestType, SorobanDataBuilder, TESTNET_BID, TransactionBuilder, rpc, scValToNative, sha256, xdr, type Args } from '../packages/sdk/src/index.ts';
import { DEPLOYMENTS, ROOT, saveRecord } from './lib.ts';
import { BAD, CLOSED, DOLLAR, NORMAL, UNIT, WHY, doorPolicy, patiently, settled } from './door-lib.ts';
import { BLEND_CODE, CODE, blend, chain, create, invoke, putCode, step, transactions, wallet, type Wallet } from './new-pool.ts';

const FILE = join(DEPLOYMENTS, 'testnet-ladder.json');
/** Lock v3, the code of deployments/testnet-lock-v3.json. Not built again here: the same file. */
const V3 = { file: 'deployments/wasm/firebreak_door_v3.wasm', sha256: '5b65c0b38cb6a8053bf00974edab5f1e328bf99f46bbb6b398cb31006fa39142' };
const XLM_FEB = 16_093_480_931_573n; // Reflector's XLM price in the round before the big loan, as in worst-price.ts
const ROUNDS = 20;
/** The ceiling of the story in testnet-lock-v3.json: one big loan fits, two don't. */
const CEILING = 1_000n * UNIT;

function check(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`unexpected: ${what}`);
}
const code = (path: string) => readFileSync(join(ROOT, path));
const [harnessFile] = process.argv.slice(2);
check(!!harnessFile, 'usage: node scripts/ladder-testnet.ts <ladder_feed.wasm, from the top folder>');
check(sha256(code(V3.file)) === V3.sha256, `${V3.file} is not lock v3`);
const v3 = JSON.parse(readFileSync(join(DEPLOYMENTS, 'testnet-lock-v3.json'), 'utf8')) as { collateral: string; small_loan: string; loans: { amount: string }[] };
const pledge = BigInt(v3.collateral), big = BigInt(v3.loans[0].amount), small = BigInt(v3.small_loan);
check(big <= CEILING && 2n * big > CEILING, 'one big loan has to fit under the ceiling, and two must not');

await chain.assertTestnet();
const made_at = new Date().toISOString();
console.log('Wallets, all new, from the faucet');
const [owner, helper, borrower, second, lenderA, lenderB] = await Promise.all(['owner', 'helper', 'borrower', 'second', 'lender A', 'lender B'].map(wallet));

console.log("\nBlend's code, our copy of its factory and insurance fund, the collateral");
for (const path of [...BLEND_CODE, CODE.engine, V3.file]) await putCode(helper, `upload ${path.split('/').at(-1)}`, path);
await putCode(helper, 'upload ladder_feed.wasm', harnessFile);
const { pool_factory, insurance_fund } = await blend(helper);
const sUSTRY = new Asset('sUSTRY', helper.address), collateral = sUSTRY.contractId(PASSPHRASE), xlm = Asset.native().contractId(PASSPHRASE);
await step(helper, 'issue the collateral sUSTRY', () => chain.send(helper.key, Operation.createStellarAssetContract({ asset: sUSTRY }), 'sUSTRY'));
const classic = (by: Wallet, what: string, op: xdr.Operation) => step(by, what, () => chain.deliver(async () => {
  const tx = await chain.build(by.address, op);
  tx.sign(by.key);
  return tx;
}, what));
for (const b of [borrower, second]) {
  await classic(b, 'get ready to hold sUSTRY', Operation.changeTrust({ asset: sUSTRY }));
  await classic(helper, `5 sUSTRY for the ${b.name}`, Operation.payment({ destination: b.address, asset: sUSTRY, amount: '5' }));
}

console.log('\nThe two price sources and the harness, TEST FEEDS that anyone may rewrite');
const feed_a = await create(helper, 'create feed A', harnessFile), feed_b = await create(helper, 'create feed B', harnessFile);
// A third copy makes the calls. Feed A can't: Soroban lets no contract be called again while it is still running, and the lock asks both feeds.
const harness = await create(helper, 'create the harness', harnessFile);
const normal = (asset: string) => Array<bigint>(ROUNDS).fill(asset === xlm ? XLM_FEB : NORMAL);
for (const feed of [feed_a, feed_b]) for (const asset of [xlm, collateral]) await invoke(helper, `normal prices of ${asset === xlm ? 'XLM' : 'sUSTRY'} in feed ${feed === feed_a ? 'A' : 'B'}`, feed, 'write', { asset, prices: normal(asset) });

console.log('\nThe pool, real Blend code, on feed A');
const pool = String((await invoke(owner, "create the pool on Blend's factory", pool_factory, 'deploy', { admin: owner.address, name: 'Ladder', salt: Buffer.from(sha256(Buffer.from(`ladder/${made_at}`)), 'hex'), oracle: feed_a, backstop_take_rate: 1_000_000, max_positions: 4, min_collateral: DOLLAR })).value);
// The same settings as the pools of worst-price.ts.
const reserve = { decimals: 7, c_factor: 0, l_factor: 9_500_000, util: 5_000_000, max_util: 9_500_000, r_base: 5_000, r_one: 300_000, r_two: 2_000_000, r_three: 10_000_000, reactivity: 50, supply_cap: 10n ** 20n, enabled: true };
for (const [index, [symbol, asset, more]] of ([['XLM', xlm, {}], ['sUSTRY', collateral, { c_factor: 9_000_000, l_factor: 9_000_000 }]] as const).entries()) {
  await invoke(owner, `announce ${symbol}`, pool, 'queue_set_reserve', { asset, metadata: { ...reserve, ...more, index } });
  await invoke(helper, `add ${symbol}`, pool, 'set_reserve', { asset });
}
await invoke(helper, 'insurance for the pool', insurance_fund, 'deposit', { from: helper.address, pool_address: pool, amount: 100n * UNIT });
await invoke(owner, 'end Setup', pool, 'set_status', { pool_status: 3 });
await invoke(helper, 'Blend looks at the insurance and opens the pool', pool, 'update_status', {});
for (const l of [lenderA, lenderB]) await invoke(l, 'lend 9,900 XLM', pool, 'submit', { from: l.address, spender: l.address, to: l.address, requests: [{ address: xlm, amount: 9_900n * UNIT, request_type: RequestType.Supply }] });

console.log('\nThe policy engine and lock v3 in charge');
const engine = await create(owner, 'create the policy engine', CODE.engine, { dao: owner.address, guardian: owner.address });
const lock = await create(owner, 'create lock v3', V3.file, { owner: owner.address, pool, engine });
check((await patiently(() => chain.wasmHash(lock))) === V3.sha256, `the network has other code than lock v3 for ${lock}`);
// As in worst-price.ts: feed B is the second source and decides alone, and with more than one of the 19 rounds missing the lock lends nothing.
const policyOf = (asset: string) => ({ ...doorPolicy(feed_a, asset, [{ source: { Sep40: [feed_b, { Stellar: asset }] }, max_age: 600 }], { require_ref: true }), min_history: 18 });
const rules = [{ asset: xlm, symbol: 'XLM', cap: CEILING }, { asset: collateral, symbol: 'sUSTRY', cap: 5_000n * UNIT }];
for (const { asset, symbol, cap } of rules) {
  await invoke(owner, `the policy for ${symbol}`, engine, 'set_policy', { pool, asset, policy: policyOf(asset) });
  await invoke(owner, `the rule for ${symbol}`, lock, 'set_rule', { asset, cap, max_gap_bps: 100 });
}
await invoke(owner, 'offer the pool to the lock', pool, 'propose_admin', { new_admin: lock });
await settled(chain, (await invoke(owner, 'install the lock', lock, 'install', {})).ledger);
const { status, min_collateral } = await chain.view<{ status: number; min_collateral: bigint }>(pool, 'get_config'), admin = await chain.view<string>(pool, 'get_admin');
check(status === 1 && min_collateral === CLOSED && admin === lock, `the pool has status ${status}, min_collateral ${min_collateral} and the admin ${admin}`);

// ---------------------------------------------------------------- the rungs
type Key = 'one' | 'both' | 'held' | 'ceiling' | 'honest';
const said = (p: bigint) => String(Number(p) / Number(DOLLAR)), lie = `${said(BAD)} for sUSTRY after ${said(NORMAL)}`, resolution = await chain.view<number>(feed_a, 'resolution'), minutes = ((ROUNDS - 1) * resolution) / 60;
const RUNGS: { key: Key; step: string; expected: string; false_rounds: { feed_a: number; feed_b: number }; loans: { from: Wallet; amount: bigint }[] }[] = [
  { key: 'one', step: `Feed A, the pool's own price, says ${lie}, feed B still says ${said(NORMAL)}`, expected: 'Refused: Abnormal', false_rounds: { feed_a: 1, feed_b: 0 }, loans: [{ from: borrower, amount: big }] },
  { key: 'both', step: `Both feeds say ${lie}`, expected: 'contract #8', false_rounds: { feed_a: 1, feed_b: 1 }, loans: [{ from: borrower, amount: big }] },
  { key: 'held', step: `Both feeds say ${said(BAD)} for sUSTRY in every one of the ${ROUNDS} rounds the lock looks at, ${minutes} minutes of them`, expected: 'Done', false_rounds: { feed_a: ROUNDS, feed_b: ROUNDS }, loans: [{ from: borrower, amount: big }] },
  { key: 'ceiling', step: 'The same lie, and the same loan once more from a second wallet in the same call', expected: 'contract #2', false_rounds: { feed_a: ROUNDS, feed_b: ROUNDS }, loans: [{ from: borrower, amount: big }, { from: second, amount: big }] },
  { key: 'honest', step: 'True prices in both feeds', expected: 'Done', false_rounds: { feed_a: 0, feed_b: 0 }, loans: [{ from: borrower, amount: small }] },
];
const spec = await chain.spec(harness);
/** Oldest first: the newest `bad` rounds are false. */
const rounds = (bad: number) => Array.from({ length: ROUNDS }, (_, i) => (i >= ROUNDS - bad ? BAD : NORMAL));
const argsOf = (r: (typeof RUNGS)[number]): Args => ({
  writes: (['feed_a', 'feed_b'] as const).flatMap((f) => [{ feed: { feed_a, feed_b }[f], asset: xlm, prices: normal(xlm) }, { feed: { feed_a, feed_b }[f], asset: collateral, prices: rounds(r.false_rounds[f]) }]),
  lock,
  loans: r.loans.map(({ from, amount }) => ({ from: from.address, requests: [{ address: collateral, amount: pledge, request_type: RequestType.SupplyCollateral }, { address: xlm, amount, request_type: RequestType.Borrow }] })),
});
/** The contract whose error the call failed with: the oldest error event with that code, as packages/web/scripts/build-data.mjs reads it. */
const reporter = (events: xdr.DiagnosticEvent[], code: number) => {
  const e = events.map((d) => d.event).find((e) => {
    const [name, value] = e.body.v0.topics;
    return name?.type === 'scvSymbol' && String(name.sym) === 'error' && value?.type === 'scvError' && value.error.type === 'sceContract' && value.error.contractCode === code;
  });
  return e?.contractId ? Address.contract(Buffer.from(e.contractId.value)).toString() : null;
};
const footprint = new Map<string, xdr.LedgerKey>();
const asked = [];
console.log('\nEvery rung as a dry run of one call, as the page asks it');
for (const r of RUNGS) {
  const args = spec.funcArgsToScVals('attack', argsOf(r)), tx = await chain.build(helper.address, Operation.invokeContractFunction({ contract: harness, function: 'attack', args }), '0');
  const sim = await chain.server.simulateTransaction(tx, undefined, 'record_allow_nonroot');
  let answer: string, by: string | null;
  if (rpc.Api.isSimulationError(sim)) {
    const n = Number(/Error\(Contract, #(\d+)\)/.exec(sim.error)?.[1]);
    check(!!n, `${r.key}: ${sim.error.slice(0, 400)}`);
    answer = `contract #${n}`, by = reporter(sim.events, n);
  } else {
    const [outcome, , why] = (scValToNative(sim.result!.retval) as [string, string?, number?][]).at(-1)!;
    answer = outcome === 'Refused' ? `Refused: ${WHY[why!]}` : 'Done', by = lock;
    const { readOnly, readWrite } = sim.transactionData.build().resources.footprint;
    for (const k of [...readOnly, ...readWrite]) if (k.type === 'contractData' || k.type === 'contractCode') footprint.set(k.toXDR('base64'), k);
  }
  console.log(`  ${r.key.padEnd(8)} ${answer.padEnd(18)} from ${by === lock ? 'lock v3' : by}`);
  check(answer === r.expected && by === lock, `${r.key}: lock v3 should answer "${r.expected}"`);
  asked.push({ key: r.key, step: r.step, expected: r.expected, false_rounds: r.false_rounds, loans: r.loans.map(({ from, amount }) => ({ from: from.address, pledge: String(pledge), amount: String(amount) })), args: args.map((a) => a.toXDR('base64')), checked: { answer, by, ledger: sim.latestLedger } });
}

// New entries live only about 7 days on testnet. This keeps everything the calls read alive for 60, as worst-price.ts does.
const found = await chain.server.getLedgerEntries(...footprint.values());
const live = found.entries.map((e) => e.key);
const bare = await chain.build(helper.address, Operation.extendFootprintTtl({ extendTo: 60 * 17_280 }));
const ttl = TransactionBuilder.cloneFrom(bare, { fee: String(TESTNET_BID), sorobanData: new SorobanDataBuilder().setReadOnly(live).build() }).build();
await step(helper, `keep the ${live.length} entries the rungs read for 60 days`, async () => {
  const ready = rpc.assembleTransaction(ttl, await chain.simulate(ttl, 'extend')).build();
  ready.sign(helper.key);
  return chain.submit(ready);
});

const hashOf = (what: string) => transactions.find((t) => t.what === what)?.hash ?? null;
const harnessSha = sha256(code(harnessFile));
saveRecord({
  network: 'testnet', passphrase: PASSPHRASE, made_at, run: process.env.GITHUB_RUN_ID ? `https://github.com/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null,
  note: 'TEST NETWORK ONLY. Feed A, feed B and the harness are the same code: test feeds that anyone may rewrite, not oracles. Every wallet was new and paid by the faucet, and nobody kept a key.',
  accounts: Object.fromEntries([owner, helper, borrower, second].map((w) => [w.name, w.address])),
  asset: { code: sUSTRY.code, issuer: helper.address },
  contracts: {
    harness: { id: harness, wasm_sha256: harnessSha, tx: hashOf('create the harness'), note: 'The attack harness whose `attack` the page asks: it writes a rung\'s prices into feed A and feed B, then asks the lock for the loans, in one call. Anyone may call it. Not an oracle.' },
    feed_a: { id: feed_a, wasm_sha256: harnessSha, tx: hashOf('create feed A'), note: "TEST FEED and attack harness: the pool's own price source and the judged feed of the lock. Anyone may rewrite it. Not an oracle." },
    feed_b: { id: feed_b, wasm_sha256: harnessSha, tx: hashOf('create feed B'), note: 'TEST FEED and attack harness: the second source of the lock. Anyone may rewrite it. Not an oracle.' },
    lock: { id: lock, wasm_sha256: V3.sha256, tx: hashOf('create lock v3'), note: 'Lock v3, the same code as in testnet-lock-v3.json. Unaudited, on testnet only.' },
    pool: { id: pool, wasm_sha256: sha256(code(CODE.pool)), tx: hashOf("create the pool on Blend's factory"), note: "Real Blend v2 pool code from our copy of Blend's factory. Its admin is the lock." },
    engine: { id: engine, wasm_sha256: sha256(code(CODE.engine)), tx: hashOf('create the policy engine'), note: 'Judges the prices for the lock. In Shadow mode only.' },
    pool_factory: { id: pool_factory, wasm_sha256: sha256(code(CODE.factory)), tx: hashOf("create Blend's pool factory"), note: "Our copy of Blend's factory, with Blend's code." },
    insurance_fund: { id: insurance_fund, wasm_sha256: sha256(code(CODE.fund)), tx: hashOf("create Blend's insurance fund"), note: "Our copy of Blend's insurance fund, with Blend's code." },
    collateral: { id: collateral, wasm_sha256: null, tx: hashOf('issue the collateral sUSTRY'), note: 'sUSTRY, worth nothing, issued by the helper.' },
    token_xlm: { id: xlm, wasm_sha256: null, tx: null, note: "The test network's own XLM, the token that the pool lends." },
  },
  prices: { normal: String(NORMAL), bad: String(BAD), xlm: String(XLM_FEB), decimals: 14, rounds: ROUNDS, resolution },
  policy: policyOf(collateral), rules: rules.map(({ asset, symbol, cap }) => ({ asset, symbol, cap: String(cap), max_gap_bps: 100 })),
  rungs: asked, transactions,
}, FILE);
console.log(`\n${transactions.length} transactions. Lock v3 ${lock} in front of the pool ${pool}. The record is ${FILE}.`);
