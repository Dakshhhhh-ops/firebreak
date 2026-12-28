// Two sample vaults on the test network, for the page #/app: one asks contracts/firebreak-check before it pays, the other
// reads the newest price. Everything is recorded in deployments/testnet-any-app.json.
//   node scripts/any-app.ts            creates two test feeds and the vaults, from code in deployments/wasm. Refuses if there is a record already
// Its two keys are made here and forgotten at the end. The vaults have no owner. The feeds' admin could write other prices, so nobody can now.
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Chain, Keypair, PASSPHRASE, sha256, stellarAsset, type Args, type Sent } from '../packages/sdk/src/index.ts';
import { createOp, testFeed, upload } from './door-lib.ts';
import { DEPLOYMENTS, fund, keep, loadRecord, saveRecord, type ContractEntry, type TxEntry } from './lib.ts';

const FILE = join(DEPLOYMENTS, 'testnet-any-app.json');
if (loadRecord(FILE)) throw new Error(`${FILE} is there already`);
const wasm = (name: string) => readFileSync(join(DEPLOYMENTS, 'wasm', name));
const chain = new Chain(), [maker, second] = [Keypair.random(), Keypair.random()], me = maker.publicKey();
await chain.assertTestnet();
for (const k of [maker, second]) await fund(chain, k.publicKey());

const { contracts: shared, asset } = loadRecord<{ contracts: Record<string, ContractEntry>; asset: { code: string; issuer: string } }>(join(DEPLOYMENTS, 'testnet-worst-visitors.json'))!;
const { collateral, token_xlm } = shared;
const rec = {
  network: 'testnet', passphrase: PASSPHRASE, salt: randomBytes(16).toString('hex'), accounts: { maker: me, second: second.publicKey() }, asset,
  // One sUSTRY costs 1 test XLM on the network's own exchange, so that is its true price here.
  prices: { normal: 1, bad: 100 }, collateral: 10, loan: 500, small_loan: 5,
  contracts: { collateral, token_xlm } as Record<string, ContractEntry>, transactions: {} as Record<string, TxEntry>,
};
const step = async (name: string, run: Promise<Sent>, note?: string) => {
  const sent = await run;
  rec.transactions[name] = keep(sent, note);
  saveRecord(rec, FILE);
  console.log(`  ${name.padEnd(20)} ${sent.hash}`);
  return sent;
};
const create = async (name: string, code: Buffer, args: Args, note: string) => {
  const salt = createHash('sha256').update(`${rec.salt}/${name}`).digest();
  const sent = await step(`deploy_${name}`, chain.send(maker, createOp(me, code, salt, args), `deploy ${name}`));
  rec.contracts[name] = { id: String(sent.value), wasm_sha256: sha256(code), tx: sent.hash, note };
  saveRecord(rec, FILE);
};

const feed = { ...testFeed(me), base: { tag: 'Other', values: ['XLM'] } }, price = (n: number) => BigInt(n) * 10n ** 14n;
for (const f of ['feed_a', 'feed_b']) {
  await create(f, wasm('thin_market_oracle.wasm'), feed, 'TEST FEED. Anyone can call stage(bad) to write 20 rounds of invented prices, the newest one false. Not an oracle.');
  await step(`${f}_staging`, chain.invoke(maker, rec.contracts[f].id, 'allow_staging', { prices: [{ asset: stellarAsset(collateral.id), normal: price(rec.prices.normal), bad: price(rec.prices.bad) }] }), 'only these prices can be staged');
  await step(`${f}_first_prices`, chain.invoke(second, rec.contracts[f].id, 'stage', { bad: false }));
}
const vault = wasm('sample_vault.wasm');
await step('upload_vault', upload(chain, maker, 'the sample vault', vault));
for (const checked of [false, true]) {
  const name = checked ? 'checked' : 'plain';
  await create(name, vault, { collateral: collateral.id, money: token_xlm.id, feed: rec.contracts.feed_a.id, second: rec.contracts.feed_b.id, checked },
    checked ? 'SAMPLE VAULT. Asks firebreak_check::price before it pays, with an engine of its own. No owner. Unaudited, used by nobody.' : 'SAMPLE VAULT. The same code, but reads the newest price of feed_a. No owner. Unaudited, used by nobody.');
  await step(`fill_${name}`, chain.invoke(second, token_xlm.id, 'transfer', { from: second.publicKey(), to: rec.contracts[name].id, amount: 4_500n * 10n ** 7n }), 'XLM to lend');
}
const { engine } = await chain.view<{ engine: string }>(rec.contracts.checked.id, 'setup');
rec.contracts.engine = { id: engine, wasm_sha256: await chain.wasmHash(engine), tx: rec.contracts.checked.tx, note: 'Our price check, unchanged. The checked vault made it and is its owner.' };
saveRecord(rec, FILE);
console.log(JSON.stringify(rec.contracts, null, 2));
