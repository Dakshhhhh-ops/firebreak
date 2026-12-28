// What Firebreak costs the owners of a pool, line by line: the table in docs/INSTALL.md.
//   node src/bill.ts            offline, from the recorded testnet hand-over and the stored dry runs in eval/install-costs.json
//   node src/bill.ts --dry-run  asks the networks again what an upload and a year of storage would cost, and stores that. Sends nothing
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { Account, Networks, Operation, SorobanDataBuilder, StrKey, TransactionBuilder, xdr } from '@stellar/stellar-sdk';
import { loadEvidence } from '../../../scripts/evidence.ts';
import { Chain, MAINNET_RPC_BACKUP } from './chain.ts';
import { KNOWN_V2_POOLS, SECONDS_PER_LEDGER, poolRow } from './pool.ts';
import { liveTransport } from './transport.ts';

export const root = join(import.meta.dirname, '..', '..', '..');
export const json = (path: string) => JSON.parse(readFileSync(join(root, path), 'utf8'));
export const evidence = loadEvidence(join(root, 'deployments/evidence'));
const COSTS = 'eval/install-costs.json';
export const YEAR = (365 * 86_400) / SECONDS_PER_LEDGER; // ledgers
/** A dry run asks for 15% more than the network then keeps. The recorded transactions show it, see the test. */
export const CUSHION = 1.15;

/** Prices in XLM, as the dry runs asked for them. */
export interface Costs {
  read_at: string; mainnet_ledger: number; method: string;
  code: { contract: string; wasm_sha256: string; bytes: number; upload: number; storage_per_year: number }[];
  data_one_asset: { entries: number; storage_per_year: number };
  same_code_per_year: { mainnet: number; testnet: number }; // the one contract that both networks have, to compare their prices
  first_lifetime_ledgers: number; longest_lifetime_ledgers: number; // on mainnet: what an upload pays for, and the furthest anyone can pay ahead
  mainnet_contract_data: { bytes: number; target_bytes: number }; // storage gets dearer as the first nears the second
  xlm_usd: number;
}
interface Step { step: string; tx: { hash: string; closed_at: string } }
interface Record_ { status_admin: { steps: Step[]; contracts: Record<string, { id: string; tx: string; wasm_sha256: string }> } }

export interface Group { calls: number; signatures: number; xlm: number }
/** The calls, signatures and fees of recorded testnet transactions. */
export const group = (hashes: string[]): Group => {
  const files = hashes.map((h) => evidence.get(h)!);
  return {
    calls: files.length,
    signatures: files.reduce((n, f) => n + TransactionBuilder.fromXDR(f.envelopeXdr, Networks.TESTNET).signatures.length, 0),
    xlm: files.reduce((n, f) => n + Number(Buffer.from(f.resultXdr, 'base64').readBigInt64BE(0)) / 1e7, 0), // the fee is the first field of a result
  };
};
/** The recorded calls of the testnet hand-over, with the fee the network charged and the signatures on each. */
export function recorded() {
  const { steps, contracts } = (json('deployments/testnet.json') as Record_).status_admin;
  const named = (count: number, ...starts: string[]) => {
    const hits = steps.filter((s) => starts.some((x) => s.step.startsWith(x)));
    if (hits.length !== count) throw new Error(`testnet.json has ${hits.length} steps like "${starts[0]}", not ${count}`);
    return hits;
  };
  const of = (count: number, ...starts: string[]) => group(named(count, ...starts).map((s) => s.tx.hash));
  const seconds = (from: string, to: string) => (Date.parse(named(1, to)[0].tx.closed_at) - Date.parse(named(1, from)[0].tx.closed_at)) / 1000;
  return {
    create: group([contracts.guardian.tx, contracts.policy_engine.tx, contracts.rehearsal.tx]),
    rehearse: of(4, 'Rehearsal:'),
    hand_over: of(5, 'Multisig names the policy engine', 'Multisig tells the guardian to set', 'Multisig opens the policy lane for the pool', 'Multisig offers the status-admin to the guardian', 'Multisig makes the guardian accept it'),
    policy: of(2, 'Multisig writes the policy', 'Multisig promotes the policy'),
    trigger: of(3, 'Trigger in Active mode', 'Second bad price', 'An outsider freezes the pool again'),
    recover: of(1, 'Recovery, sent by an outsider'),
    overrule: of(3, 'Multisig closes the policy lane first', 'Multisig lifts the freeze with the lane closed', 'Multisig opens the lane again'),
    leave: of(3, 'Multisig switches the policy engine off', 'Multisig makes the guardian offer the status-admin back', 'Multisig accepts it'),
    seconds_in: seconds('Multisig names the policy engine', 'Multisig promotes the policy'),
    seconds_out: seconds('Multisig switches the policy engine off', 'Multisig accepts it'),
  };
}

/** One asset and one stop a year, with the rehearsal. In XLM that the network keeps. */
export function yearly(c: Costs, r = recorded()) {
  const sum = (xs: Costs['code'], f: 'upload' | 'storage_per_year') => xs.reduce((n, x) => n + x[f], 0) / CUSHION;
  const data = c.data_one_asset.storage_per_year / CUSHION, stop = r.trigger.xlm / r.trigger.calls + r.recover.xlm;
  // The upload already pays for the code's first months.
  const years = (xs: Costs['code'], once: number, each: number) => ({
    first: sum(xs, 'upload') + sum(xs, 'storage_per_year') * (1 - c.first_lifetime_ledgers / YEAR) + data + once + each, later: sum(xs, 'storage_per_year') + data + each,
  });
  return {
    upload: sum(c.code, 'upload'), code: sum(c.code, 'storage_per_year'), data, ...years(c.code, r.create.xlm + r.rehearse.xlm + r.hand_over.xlm + r.policy.xlm, stop),
    shadow: years(c.code.filter((x) => x.contract === 'firebreak_policy'), r.create.xlm + r.policy.xlm, 0),
    transactions: r.rehearse.calls + r.hand_over.calls + r.policy.calls, signatures: r.rehearse.signatures + r.hand_over.signatures + r.policy.signatures,
  };
}

export function billTable(c = json(COSTS) as Costs, r = recorded()): string {
  const y = yearly(c, r), xlm = (n: number) => (n < 1 ? n.toFixed(4) : n.toFixed(2)), signed = (g: Group) => `${g.calls} transactions, ${g.signatures} signatures`;
  const row = (...cells: string[]) => `| ${cells.join(' | ')} |`, money = (x: { first: number; later: number }) => `about ${Math.round(Math.max(x.first, x.later))} XLM a year ($${Math.round(Math.max(x.first, x.later) * c.xlm_usd)})`;
  const day = c.read_at.slice(0, 10), record = 'testnet record', dry = `dry run, ${day}`;
  return [
    row('What', 'How often', 'XLM', 'What the owners sign', 'Where the number is from'), row(...Array(5).fill('---')),
    row('Put the code of both contracts on mainnet', 'once', xlm(y.upload), 'nothing, anyone can', dry),
    row('Create both contracts, and a spare one for the rehearsal', 'once', xlm(r.create.xlm), 'nothing, if they [check how it was done](handoff/contracts.md#planted-storage)', record),
    row('Rehearse, there and back', 'once', xlm(r.rehearse.xlm), signed(r.rehearse), record),
    row('Hand over', 'once', xlm(r.hand_over.xlm), signed(r.hand_over), record),
    row('Write a policy and switch it on', 'once per asset', xlm(r.policy.xlm), signed(r.policy), record),
    row('Storage for the code', 'every year', xlm(y.code), 'nothing, anyone can pay', dry),
    row('Storage for the settings of one asset', 'every year', xlm(y.data), 'nothing, anyone can pay', dry),
    row('A stop (`trigger`)', 'each time', xlm(r.trigger.xlm / r.trigger.calls), 'nothing, a bot sends it', `${record}, average of ${r.trigger.calls}. In [the races](RACE.md#what-more-triggers-buy): 0.0435`),
    row('Reopening (`recover`)', 'each time', xlm(r.recover.xlm), 'nothing, a bot sends it', record),
    row('Overruling Firebreak', 'each time', xlm(r.overrule.xlm), signed(r.overrule), record),
    row('Leaving', 'once', xlm(r.leave.xlm), signed(r.leave), record),
    row('A computer for the bot', 'every year', '**unknown**', 'nothing', 'we have not rented one'), '',
    `**Total: ${money(y)} for one asset and one stop, plus the computer.** ` +
    `The first year is ${y.first.toFixed(1)} XLM and a later one ${y.later.toFixed(1)}: the upload also pays for the first ${(c.first_lifetime_ledgers * SECONDS_PER_LEDGER) / 86_400} days of storage. ` +
    `The owners sign ${y.transactions} transactions in the first year, ${y.signatures} signatures if each needs four. ` +
    `Shadow only needs one of the two contracts and one transaction for each asset: ${money(y.shadow)}. One XLM was $${c.xlm_usd.toFixed(4)} on ${day}.`,
  ].join('\n');
}

/** What the networks ask for an upload, a call or a year of storage. Dry runs only, nothing is sent. */
export function asking() {
  const t = liveTransport(), nets = { mainnet: [MAINNET_RPC_BACKUP, Networks.PUBLIC], testnet: ['https://soroban-testnet.stellar.org', Networks.TESTNET] } as const;
  type Net = keyof typeof nets;
  const rpc = (net: Net, method: string, params: unknown) => t.rpc(nets[net][0], method, params) as Promise<any>;
  const fee = async (net: Net, op: xdr.Operation, data?: xdr.SorobanTransactionData) => {
    const b = new TransactionBuilder(new Account('GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', '0'), { fee: '100', networkPassphrase: nets[net][1] }).addOperation(op).setTimeout(0);
    if (data) b.setSorobanData(data);
    const r = await rpc(net, 'simulateTransaction', { transaction: b.build().toXDR() });
    if (!r.minResourceFee) throw new Error(`${net}: ${r.error}`);
    return Number(r.minResourceFee) / 1e7;
  };
  // Paying entries ahead to two different dates: the difference is the price of the time between.
  const perYear = async (net: Net, keys: xdr.LedgerKey[]) => {
    const to = (extendTo: number) => fee(net, Operation.extendFootprintTtl({ extendTo }), new SorobanDataBuilder().setReadOnly(keys).setResources(0, 0, 0).build());
    return (((await to(3_000_000)) - (await to(2_500_000))) / 500_000) * YEAR;
  };
  const setting = async (id: number, net: Net = 'mainnet'): Promise<any> =>
    (xdr.LedgerEntryData.fromXDR((await rpc(net, 'getLedgerEntries', { keys: [Buffer.from([0, 0, 0, 8, 0, 0, 0, id]).toString('base64')] })).entries[0].xdr, 'base64') as any).configSetting;
  return { t, rpc, fee, perYear, setting };
}
const codeKey = (hash: string) => xdr.LedgerKey.fromXDR(Buffer.concat([Buffer.from([0, 0, 0, 7]), Buffer.from(hash, 'hex')]));
/** The price of one of our contracts: its upload on mainnet, and a year of its storage on testnet, where it is. */
export async function codeCost(ask: ReturnType<typeof asking>, contract: string): Promise<Costs['code'][number]> {
  const wasm = readFileSync(join(root, 'deployments', 'wasm', `${contract}.wasm`)), wasm_sha256 = createHash('sha256').update(wasm).digest('hex');
  return { contract, wasm_sha256, bytes: wasm.length, upload: await ask.fee('mainnet', Operation.uploadContractWasm({ wasm })), storage_per_year: await ask.perYear('testnet', [codeKey(wasm_sha256)]) };
}
/** The storage entries of these contracts that the recorded transactions made and that still exist, except the ones `skip` names. */
export async function storedBy(ask: ReturnType<typeof asking>, contracts: string[], hashes: string[], skip: (key: string) => boolean): Promise<xdr.LedgerKey[]> {
  const ours = contracts.map((id) => Buffer.from(StrKey.decodeContract(id)).toString('hex')), keys = new Map<string, xdr.LedgerKey>();
  for (const hash of hashes) {
    const meta: any = xdr.TransactionMeta.fromXDR(evidence.get(hash)!.resultMetaXdr, 'base64');
    for (const { created } of (meta.v4 ?? meta.v3).operations.flatMap((o: any) => o.changes)) {
      const d = created?.data?.contractData;
      if (d?.durability.name !== 'persistent' || !ours.includes(Buffer.from(d.contract.contractId?.value ?? []).toString('hex')) || skip(JSON.stringify(d.key))) continue;
      const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({ contract: d.contract, key: d.key, durability: d.durability }));
      keys.set(key.toXDR('hex'), key);
    }
  }
  return (await ask.rpc('testnet', 'getLedgerEntries', { keys: [...keys.values()].map((k) => k.toXDR('base64')) })).entries.map((e: { key: string }) => xdr.LedgerKey.fromXDR(e.key, 'base64'));
}

async function dryRun(): Promise<Costs> {
  const ask = asking(), { t, perYear, setting } = ask, code = [await codeCost(ask, 'firebreak_guardian'), await codeCost(ask, 'firebreak_policy')];

  // What the recorded hand-over stored for one asset, without the records of its stops.
  const { steps, contracts } = (json('deployments/testnet.json') as Record_).status_admin;
  const live = await storedBy(ask, [contracts.guardian.id, contracts.policy_engine.id], [contracts.guardian.tx, contracts.policy_engine.tx, ...steps.map((x) => x.tx?.hash).filter(Boolean)], (key) => key.includes('Incident'));

  const lifetimes = (await setting(10)).stateArchivalSettings, sizes: bigint[] = (await setting(12)).liveSorobanStateSizeWindow;
  const c = new Chain(t, MAINNET_RPC_BACKUP), pool = await poolRow(c, 'FixedV2.1', KNOWN_V2_POOLS['FixedV2.1'], []);
  return {
    read_at: new Date().toISOString(), mainnet_ledger: c.latestLedger,
    method: 'Dry runs, nothing was sent. Uploads are priced on mainnet. Storage is priced on testnet, where the contracts are, as the difference between paying ahead by 2.5 and by 3 million ledgers. All prices are what a dry run asks for, 15% more than the network keeps.',
    code, data_one_asset: { entries: live.length, storage_per_year: await perYear('testnet', live) },
    same_code_per_year: { mainnet: await perYear('mainnet', [codeKey(contracts.status_admin.wasm_sha256)]), testnet: await perYear('testnet', [codeKey(contracts.status_admin.wasm_sha256)]) },
    first_lifetime_ledgers: Number(lifetimes.minPersistentTtl), longest_lifetime_ledgers: Number(lifetimes.maxEntryTtl),
    mainnet_contract_data: { bytes: Number(sizes.reduce((a, b) => a + b, 0n)) / sizes.length, target_bytes: Number((await setting(2)).contractLedgerCost.sorobanStateTargetSizeBytes) },
    xlm_usd: pool.reserves.find((r) => r.symbol === 'XLM' || r.symbol === 'native')!.price!,
  };
}

if (import.meta.filename === resolve(process.argv[1] ?? '')) {
  if (process.argv.includes('--dry-run')) writeFileSync(join(root, COSTS), JSON.stringify(await dryRun(), null, 2) + '\n');
  console.log(billTable());
}
