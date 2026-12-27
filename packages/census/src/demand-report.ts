import { COVER_SCRIPT, level, statusChanges, statusText, totals, type DemandPool, type DemandSnapshot, type StatusChange } from './demand.ts';
import { LEDGER_ARCHIVE } from './history.ts';

// The same code as the status admin that the guardian accepts, built another time. See test/demand.test.ts.
const BLNT_STATUS_ADMIN = '74d5899a70b7184ea9ed6b9f2de5d7483cb141c7c78977cdd3956594dd2570d1';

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

/** Whether Firebreak could go in as it is today. Only Blend's own pool code was ever tested with it. */
export function fit({ group, now }: Pick<DemandPool, 'group' | 'now'>): string {
  const idle = level(now.status!) ? ' Borrowing is off, so today there is nothing to stop.' : '';
  if (now.admin_code === BLNT_STATUS_ADMIN) return `**Not today.** Our guardian accepts one exact build of the admin contract, and this pool has another build of the same code. We also never ran Firebreak on this pool's own code.${idle}`;
  if (group !== 'Blend v2') return `**Not tested.** We never ran Firebreak on this pool's code${now.admin_type === 'contract' ? ', and its admin is a contract we have not studied' : ''}.${idle}`;
  switch (now.install_route) {
    case 'status-admin-ownership': return `**Yes,** if the owners of its admin contract sign.${idle}`;
    case 'admin-key': return `**Yes,** if its admin account signs.${idle}`;
    case 'governor-vote': return `**Yes,** by a vote of its governor.${idle}`;
    case 'none': return `**No.** Nobody can sign for its admin any more.${idle}`;
    default: return `**Unclear.** Its admin is a contract we have not studied.${idle}`;
  }
}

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
  const changes = sorted(counted), t = totals(s), open = counted.filter((p) => level(p.now.status!) === 0);
  const stops = (p: DemandPool) => statusChanges(p).filter((c) => c.kind === 'stop').length;
  return [
    `# Every use of the stop we found on ${t.pools} opened Blend-type pools`, '',
    `Written by \`npm run demand\` on ${minute(s.generated_at)} UTC, at mainnet ledger ${s.latest_ledger}. \`npm run demand -- --replay <this file's .json>\` computes it again without a network.`, '',
    `**${t.changes} status changes on ${t.pools} pools, from ${t.first.slice(0, 10)} to ${t.last.slice(0, 10)}.** ${t.opened} of them only opened a new pool.`, '',
    `- **Borrowing was switched off ${t.stops} times, on ${t.pools_stopped} pools:** ${t.stops_admin} times by the pool's admin, ${t.stops_rule} times by Blend's backstop rule. ${t.stops_undone} of these stops were undone, after ${duration(t.shortest_stop)} to ${duration(t.longest_stop)}.`,
    `- **Borrowing is on today in ${open.length} of the ${t.pools}:** ${open.map((p) => p.name).join(' and ')}.`,
    '- **We don\'t know why anyone changed a status.** The ledger doesn\'t say, and we don\'t guess.', '',
    '"Admin" is the account or contract in charge of the pool. "Backstop rule" is Blend\'s `update_status`: anyone may call it, and the pool then sets its own status from the state of its backstop, which is its insurance fund.', '',
    '## The pools today', '',
    row(['Pool', 'Code', 'Status', 'Supplied', 'Borrowed', 'Admin', 'Times stopped', 'Could Firebreak go in today?']), row(Array(8).fill('---')),
    ...counted.map((p) => row([pool(p), p.group, statusText(p.now.status), usd(p.now.supplied_usd), usd(p.now.borrowed_usd), p.now.admin_type, stops(p), fit(p)])), '',
    'Status 0 and 1 allow everything. 2 and 3 stop new loans. 4 and 5 stop new loans and deposits. People can withdraw and repay in all of them. Dollar values use each pool\'s own price source.',
    ...counted.filter((p) => p.now.not_priced.length).map((p) => `${p.name} leaves out ${p.now.not_priced.join(', ')}, which had no usable price.`), '',
    'No owner of any of these pools has agreed to Firebreak, and we don\'t claim that any of them wants it.', '',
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
    '- **The list of pools may be incomplete.** Blend\'s factories have no list function. Pools of Blend v1, and pools that never left setup, are not in it.',
    '',
  ].join('\n');
}
