import { COVER_SCRIPT, fitTable, level, statusChanges, statusText, totals, type DemandPool, type DemandSnapshot, type StatusChange } from './demand.ts';
import type { Fit } from './fit.ts';
import { LEDGER_ARCHIVE } from './history.ts';

const EXPLORER = 'https://stellar.expert/explorer/public';
const tx = (hash: string) => `[${hash.slice(0, 8)}](${EXPLORER}/tx/${hash})`;
const pool = (p: DemandPool) => `[${p.name}](${EXPLORER}/contract/${p.id})`;
const usd = (n: number | null) => (n === null ? '-' : `$${Math.round(n).toLocaleString('en-US')}`);
const minute = (iso: string) => iso.slice(0, 16).replace('T', ' ');
const row = (cells: (string | number)[]) => `| ${cells.join(' | ')} |`;
const by = (c: Pick<StatusChange, 'by'>) => (c.by === 'admin' ? 'admin' : 'backstop rule');
const signed = (n: number | null) => n ?? 'not listed';

export function duration(seconds: number): string {
  const m = Math.round(seconds / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d ? `${d} d ${h % 24} h` : h ? `${h} h ${m % 60} min` : `${m} min`;
}

const LOCK: Record<Fit['lock'], string> = { door: 'The lock alone', 'door+switch': 'The lock with a small contract in between', none: 'None', unknown: 'Not known' };
const checked = (f: Fit, collateral: boolean) => (f.lock === 'none' || f.lock === 'unknown' ? '-' : !collateral || f.lock === 'door' ? 'yes' : '**no**');

const changeTable = (changes: StatusChange[]) => [
  row(['When (UTC)', 'Pool', 'From', 'To', 'Set by', 'Signatures', 'Undone after', 'Undone by', 'Transaction']), row(Array(9).fill('---')),
  ...changes.map((c) => row([
    minute(c.time), c.pool, statusText(c.before), statusText(c.after), by(c), signed(c.signatures),
    c.undone ? `${c.undone.ledgers.toLocaleString('en-US')} ledgers (${duration(c.undone.seconds)})` : c.kind === 'first' ? 'opening' : c.kind === 'relabel' ? 'same effect' : 'not yet',
    c.undone ? `${by(c.undone)}, ${tx(c.undone.tx)}` : '-', tx(c.tx),
  ])),
];

export function demandMarkdown(s: DemandSnapshot): string {
  const counted = s.pools.filter((p) => p.group !== 'Scheduled'), scheduled = s.pools.filter((p) => p.group === 'Scheduled');
  const sorted = (pools: DemandPool[]) => pools.flatMap(statusChanges).sort((a, b) => a.ledger - b.ledger);
  const changes = sorted(counted), t = totals(s), f = fitTable(s), open = f.pools.filter((p) => p.lends);
  const stops = (p: DemandPool) => statusChanges(p).filter((c) => c.kind === 'stop').length;
  const names = (pools: { name: string }[]) => pools.map((p) => p.name).join(', ');
  const [full, status, nobody, unknown] = (['full', 'status', 'nobody', 'unknown'] as const).map((role) => f.pools.filter((p) => p.role === role));
  const off = full.filter((p) => !p.lends).length, precept = full.filter((p) => p.code === 'Precept').length;
  const reasons = [...new Set(f.pools.map((p) => p.why))].map((why) => `- ${names(f.pools.filter((p) => p.why === why))}: ${why}`);
  const stoppable = f.pools.filter((p) => p.code === 'Blend v2' && (p.role === 'full' || p.role === 'status'));
  return [
    `# Every use of the stop we found on ${t.pools} opened Blend-type pools`, '',
    `Written by \`npm run demand\` on ${minute(s.generated_at)} UTC, at mainnet ledger ${s.latest_ledger}. \`npm run demand -- --replay <this file's .json>\` computes it again without a network.`, '',
    `**${t.changes} status changes on ${t.pools} pools, from ${t.first.slice(0, 10)} to ${t.last.slice(0, 10)}.** ${t.opened} of them only opened a new pool.`, '',
    `- **Borrowing was switched off ${t.stops} times, on ${t.pools_stopped} pools:** ${t.stops_admin} times by the pool's admin, ${t.stops_rule} times by Blend's backstop rule. ${t.stops_undone} of these stops were undone, after ${duration(t.shortest_stop)} to ${duration(t.longest_stop)}.`,
    `- **Borrowing is on today in ${open.length} of the ${t.pools}:** ${open.map((p) => p.name).join(' and ')}.`,
    '- **We don\'t know why anyone changed a status.** The ledger doesn\'t say, and we don\'t guess.', '',
    '"Admin" is the account or contract in charge of the pool. "Backstop rule" is Blend\'s `update_status`: anyone may call it, and the pool then sets its own status from the state of its backstop, which is its insurance fund.', '',
    '## Which lock fits which pool today', '',
    `**${f.now.pools} of the ${t.pools} lend today, and a lock fits ${f.now.pools === open.length ? (open.length === 2 ? 'both' : 'each of them') : `${f.now.pools} of the ${open.length}`}. They hold ${f.now.supplied_pct}% of the money in all ${t.pools}** (${usd(f.now.supplied_usd)} of ${usd(f.supplied_usd)}) **and ${f.now.borrowed_pct}% of what is borrowed** (${usd(f.now.borrowed_usd)} of ${usd(f.borrowed_usd)}).`, '',
    row(['Pool', 'Code', 'Lends today', 'Supplied', 'Borrowed', 'Lock that fits', 'It checks new loans', 'It checks collateral that people in debt take out', 'Who would sign', 'Times stopped']), row(Array(10).fill('---')),
    ...f.pools.map((p) => { const d = counted.find((x) => x.id === p.id)!; return row([pool(d), d.group, `${p.lends ? '**yes**' : 'no'}, ${statusText(d.now.status)}`, usd(p.supplied_usd), usd(p.borrowed_usd), LOCK[p.lock], checked(p, false), checked(p, true), p.signatures, stops(d)]); }), '',
    ...reasons, '',
    '**What "fits" means here.** The pool runs code on which the lock passed our tests, on copies of our own, and its admin may do what the lock needs. We tried nothing on a real pool. Each asset also needs two price sources worth trusting, and that has to be checked pool by pool. No owner of any of these pools has agreed to Firebreak, and we don\'t claim that any of them wants it. The lock is unaudited and has not run on the main network.', '',
    `**Our other tool, the emergency stop,** was tested on Blend's own pool code alone. By code and admin it could go in at ${stoppable.length}: ${names(stoppable)}. A pool can have the lock or the stop, not both.`, '',
    'Status 0 and 1 allow everything. 2 and 3 stop new loans. 4 and 5 stop new loans and deposits. People can withdraw and repay in all of them. Dollar values use each pool\'s own price source.',
    ...counted.filter((p) => p.now.not_priced.length).map((p) => `${p.name} leaves out ${p.now.not_priced.join(', ')}, which had no usable price.`), '',
    '**What their admins may do.** Read from the function lists of the admin contracts, not tried:', '',
    `- **${full.length} of the ${t.pools} have an admin with the full role:** ${names(full)}. New loans are off in ${off === full.length ? 'all' : `${off} of the`} ${full.length}. The lock alone needs that role. ${precept} of the ${full.length} run Precept's code, where it doesn't fit alone.`,
    `- **${status.length} have a contract that can only set the pool's status:** ${names(status)}.`,
    `- **At ${nobody.length} nobody can sign any more:** ${names(nobody)}.`,
    ...(unknown.length ? [`- **${unknown.length} have a contract we have not studied:** ${names(unknown)}.`] : []), '',
    '## Every change', '',
    ...changeTable(changes), '',
    '- **Undone:** a later change gave back what this one took away, or closed again what this one opened.',
    '- **Signatures:** the different keys that signed, on the transaction or on an authorization inside it. "Not listed" means that we leave the number out for that pool.',
    '- **YieldBloxV2 votes.** Its admin has been a governor contract since 2025, so the two admin changes of 2026 were decided by a vote. Their one signature belongs to whoever carried the vote out.', '',
    ...scheduled.flatMap((p) => [
      `## ${p.name}: opened and closed by the clock`, '',
      `[A public script](${COVER_SCRIPT}) names this small pool and opens and closes it by New York trading hours. The changes match those hours, so all ${statusChanges(p).length} are listed here and not counted above. Status when read: ${statusText(p.now.status)}, ${usd(p.now.supplied_usd)} supplied.`, '',
      ...changeTable(sorted([p])), '',
    ]),
    '## How it was read, and what is missing', '',
    `- **From the first day of each pool.** A pool keeps its status in one ledger entry. Each change of an entry names the ledger of the change before, so we follow them back to the pool's creation. The ledgers come from [a free public copy](${LEDGER_ARCHIVE}/.config.json) that holds all of them. Other free sources stop earlier: public RPC servers keep about 7 days, horizon.stellar.org about a year.`,
    '- **Orbit, Forex and Etherfuse had a break.** Their entries had been archived and were restored, which wipes the link to the change before. We found it in the network\'s own state files, with `src/last-write.ts`.',
    `- **Accepted calls that changed nothing are left out:** ${t.no_change} of them. So are refused calls, which leave no trace in the entry.`,
    '- **The admin contracts.** `stellar contract info interface --wasm-hash <hash> --rpc-url https://rpc.lightsail.network --network-passphrase "Public Global Stellar Network ; September 2015"` lists what a contract can do. The hash of each is `now.admin_code` in this file\'s .json, and the hash of each pool\'s own code is `now.wasm`. The one of Spectra PTs has `invoke`, and the one of four Precept pools has `execute`. Both can make any call.',
    '- **The list of pools may be incomplete.** Blend\'s factories have no list function. Pools of Blend v1, and pools that never left setup, are not in it.',
    '',
  ].join('\n');
}
