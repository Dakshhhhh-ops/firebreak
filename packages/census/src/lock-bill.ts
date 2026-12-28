// What the lock costs a pool like Fixed v2.1 (three assets, an admin that can only set the status, 4 of 7 signatures), and what it costs a borrower.
//   node src/lock-bill.ts            offline, from the testnet record deployments/testnet-switch.json and the stored dry runs in eval/lock-costs.json. Writes eval/lock-bill.md
//   node src/lock-bill.ts --dry-run  asks the networks again and stores that. Sends nothing
import { writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { xdr } from '@stellar/stellar-sdk';
import { Chain, MAINNET_RPC_BACKUP } from './chain.ts';
import { CUSHION, YEAR, asking, codeCost, group, json, root, storedBy, type Costs, type Group } from './bill.ts';
import { KNOWN_V2_POOLS, SECONDS_PER_LEDGER, poolRow } from './pool.ts';

const COSTS = 'eval/lock-costs.json', RECORD = 'deployments/testnet-switch.json', PAGE = 'eval/lock-bill.md';
const CONTRACTS = ['engine', 'switch', 'door'];
interface Tx { hash: string; call: string }
interface SwitchRecord { contracts: Record<string, { id: string }>; transactions: Record<string, Tx>; story: { steps: { by: string; via?: string; answer: string; usd?: number; tx?: Tx }[] } }
export interface LockCosts extends Pick<Costs, 'read_at' | 'mainnet_ledger' | 'code' | 'xlm_usd' | 'first_lifetime_ledgers'> {
  method: string;
  data: { entries: number; storage_per_year: number };
  same_prices: boolean; // computing, reading, writing, events and size cost the same on both networks
}

/** What each recorded call was for. */
export function lockCalls() {
  const r = json(RECORD) as SwitchRecord, named = (re: RegExp) => Object.entries(r.transactions).filter(([k]) => re.test(k)).map(([, v]) => v.hash);
  const owners = (call: string) => r.story.steps.find((s) => s.by === 'owners' && s.tx?.call === call)!.tx!.hash;
  const loan = (via: string) => r.story.steps.find((s) => s.by === 'user' && s.via === via && s.answer === 'Done' && s.tx?.call === 'submit' && s.usd === 10)!.tx!.hash;
  const create = named(/^deploy_(engine|switch|door)$/), settings = named(/^(policy|rule)_/), hand = [owners('hand_over'), owners('install')];
  if (create.length !== 3 || settings.length !== 6) throw new Error('the record has other steps than this bill expects');
  return { record: r, hashes: [...create, ...settings, ...hand], create: group(create), settings: group(settings), hand_over: group(hand), leave: group([owners('give_back')]), plain: loan('pool'), locked: loan('door') };
}

/** The fee and the work of one recorded transaction. */
export function work(hash: string) {
  const f = json(`deployments/evidence/${hash}.json`), env: any = xdr.TransactionEnvelope.fromXDR(f.envelopeXdr, 'base64'), res = env.v1.tx.ext.sorobanData.resources;
  return { xlm: group([hash]).xlm, instructions: Number(res.instructions), entries: res.footprint.readOnly.length + res.footprint.readWrite.length };
}

export function lockBill(c = json(COSTS) as LockCosts) {
  const r = lockCalls(), sum = (f: 'upload' | 'storage_per_year') => c.code.reduce((n, x) => n + x[f], 0) / CUSHION, data = c.data.storage_per_year / CUSHION;
  const later = sum('storage_per_year') + data; // the upload already pays for the code's first months
  const first = sum('upload') + sum('storage_per_year') * (1 - c.first_lifetime_ledgers / YEAR) + data + r.create.xlm + r.settings.xlm + r.hand_over.xlm;
  const plain = work(r.plain), locked = work(r.locked);
  return {
    upload: sum('upload'), storage: sum('storage_per_year'), data, first, later, a_year: Math.max(first, later), calls: r,
    in: { calls: r.settings.calls + r.hand_over.calls, signatures: r.settings.signatures + r.hand_over.signatures } as Omit<Group, 'xlm'>,
    loan: { plain, locked, extra_xlm: locked.xlm - plain.xlm, extra_usd: (locked.xlm - plain.xlm) * c.xlm_usd },
  };
}

export function lockBillTable(c = json(COSTS) as LockCosts): string {
  const b = lockBill(c), r = b.calls, day = c.read_at.slice(0, 10), record = 'testnet record', dry = `dry run, ${day}`;
  const row = (...cells: string[]) => `| ${cells.join(' | ')} |`, xlm = (n: number) => (n < 1 ? n.toFixed(4) : n.toFixed(1)), signed = (g: Omit<Group, 'xlm'>) => `${g.calls} ${g.calls === 1 ? 'transaction' : 'transactions'}, ${g.signatures} signatures`;
  const money = (n: number) => `about ${Math.round(n)} XLM ($${Math.round(n * c.xlm_usd)})`, million = (n: number) => `${(n / 1e6).toFixed(1)} million`;
  return [
    row('What', 'How often', 'XLM', 'What the owners sign', 'Where the number is from'), row(...Array(5).fill('---')),
    row('Put the code of the three contracts on mainnet', 'once, for all pools together', xlm(b.upload), 'nothing, anyone can', dry),
    row('Create the three contracts', 'once', xlm(r.create.xlm), 'nothing', record),
    row('A policy and a rule for each of three assets', 'once', xlm(r.settings.xlm), signed(r.settings), record),
    row('Hand over', 'once', xlm(r.hand_over.xlm), signed(r.hand_over), record),
    row('Storage for the code', 'every year, for all pools together', xlm(b.storage), 'nothing, anyone can pay', dry),
    row('Storage for the settings', 'every year', xlm(b.data), 'nothing, anyone can pay', dry),
    row('Leave', 'once', xlm(r.leave.xlm), signed(r.leave), record), '',
    `**In all: ${money(b.a_year)} a year and ${signed(b.in)} to put it in.** The first year is ${b.first.toFixed(0)} XLM and a later one ${b.later.toFixed(0)}. The rows add up to more, because putting the code on mainnet already pays for its first ${Math.round((c.first_lifetime_ledgers * SECONDS_PER_LEDGER) / 86_400)} days of storage: in the first year only ${(b.storage * (1 - c.first_lifetime_ledgers / YEAR)).toFixed(1)} of the ${b.storage.toFixed(1)} XLM for the code come on top. No bot is needed. One XLM was $${c.xlm_usd.toFixed(4)} on ${day}.`, '',
    `**For a borrower,** the same loan of 10 test dollars cost ${b.loan.plain.xlm.toFixed(4)} XLM straight at the pool and ${b.loan.locked.xlm.toFixed(4)} XLM through the lock: ${b.loan.extra_xlm.toFixed(4)} XLM more, which is ${(b.loan.extra_usd * 100).toFixed(2)} US cents. ` +
    `It did ${million(b.loan.locked.instructions)} instructions instead of ${million(b.loan.plain.instructions)}, and mainnet allows 400 million. Both are one transaction with one signature, so the loan takes no longer.` +
    (c.same_prices ? ' Mainnet charges the same prices as the test network for computing, reading and writing.' : ''),
  ].join('\n');
}

export const lockBillPage = () => `# What the lock costs a pool like Fixed v2.1, and a borrower

Written by \`npm run lock-bill\` in \`packages/census\`: three assets, an admin that can only set the pool's status, 4 of 7 signatures. Nothing was sent to the main network. Not in it: an outside audit, somebody who watches the price sources, and the changes in the apps. A new pool needs two contracts and not three, so it [costs less](../docs/NEW-POOL.md#what-it-costs).

${lockBillTable()}
`;

async function dryRun(): Promise<LockCosts> {
  const ask = asking(), r = lockCalls(), code: Costs['code'] = [];
  for (const contract of ['firebreak_policy', 'firebreak_switch', 'firebreak_door']) code.push(await codeCost(ask, contract));
  const live = await storedBy(ask, CONTRACTS.map((k) => r.record.contracts[k].id), r.hashes, () => false);
  // Of setting 2 only the prices count here. The size at which storage gets dearer differs, and storage is priced apart.
  const prices = async (net: 'mainnet' | 'testnet') => JSON.stringify(await Promise.all([1, 2, 3, 4, 5, 15].map(async (id) => {
    const s = await ask.setting(id, net), v = s.contractLedgerCost ?? s;
    return id === 2 ? [v.feeDiskReadLedgerEntry, v.feeWriteLedgerEntry, v.feeDiskRead1Kb] : v;
  })), (_, v) => (typeof v === 'bigint' ? String(v) : v));
  const [a, b] = await Promise.all([prices('mainnet'), prices('testnet')]);
  const c = new Chain(ask.t, MAINNET_RPC_BACKUP), pool = await poolRow(c, 'FixedV2.1', KNOWN_V2_POOLS['FixedV2.1'], []);
  return {
    read_at: new Date().toISOString(), mainnet_ledger: c.latestLedger,
    method: 'Dry runs, nothing was sent. Uploads are priced on mainnet. Storage is priced on testnet, where the contracts are, as the difference between paying ahead by 2.5 and by 3 million ledgers. All prices are what a dry run asks for, 15% more than the network keeps.',
    code, data: { entries: live.length, storage_per_year: await ask.perYear('testnet', live) }, same_prices: a === b,
    first_lifetime_ledgers: Number((await ask.setting(10)).stateArchivalSettings.minPersistentTtl),
    xlm_usd: pool.reserves.find((x) => x.symbol === 'XLM' || x.symbol === 'native')!.price!,
  };
}

if (import.meta.filename === resolve(process.argv[1] ?? '')) {
  if (process.argv.includes('--dry-run')) writeFileSync(join(root, COSTS), JSON.stringify(await dryRun(), null, 2) + '\n');
  writeFileSync(join(root, PAGE), lockBillPage());
  console.log(lockBillTable());
}
