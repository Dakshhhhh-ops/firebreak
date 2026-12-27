import { COVER_SCRIPT, level, statusChanges, statusText, totals, type DemandPool, type DemandSnapshot, type StatusChange } from './demand.ts';
import { LEDGER_ARCHIVE } from './history.ts';

// The same code as the status admin that the guardian accepts, built another time. See test/demand.test.ts.
const BLNT_STATUS_ADMIN = '74d5899a70b7184ea9ed6b9f2de5d7483cb141c7c78977cdd3956594dd2570d1';
// Admin contracts that can make any call, by their function lists: `invoke` at Spectra PTs, `execute` at four of Precept's pools.
const ANY_CALL = ['ce84b965f3fdbf4ff9ea4c28813a7a30d6dd65c69d0d1bc19834d907a5e0d27b', 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1'];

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

/** What the pool's admin may do: every call of that role, only set the status, or nothing, because nobody can sign. */
export function adminRole({ now }: Pick<DemandPool, 'now'>): 'full' | 'status' | 'nobody' | 'unknown' {
  if (now.install_route === 'none') return 'nobody';
  if (now.install_route === 'status-admin-ownership' || now.admin_code === BLNT_STATUS_ADMIN) return 'status';
  return ['admin-key', 'governor-vote'].includes(now.install_route!) || ANY_CALL.includes(now.admin_code!) ? 'full' : 'unknown';
}

/** Whether Firebreak could go in as it is today. The emergency stop was tested on Blend's own pool code alone, the price door on all three. */
export function fit({ group, now }: Pick<DemandPool, 'group' | 'now'>): string {
  const idle = level(now.status!) ? ' Borrowing is off, so today there is nothing to stop.' : '';
  if (now.admin_code === BLNT_STATUS_ADMIN) return `**The price door: yes, for new loans,** if the owners of its admin contract sign. It needs a small contract in between, and both passed our tests on this pool's own code. **The emergency stop: not today.** It accepts one exact build of the admin contract, and this pool has another build of the same code.${idle}`;
  if (group === 'BLNT V3' && now.install_route === 'admin-key') return `**The price door: yes,** if its admin account signs. It passed our tests on this pool's own code. **The emergency stop: not tested** there.${idle}`;
  if (group === 'Precept' && now.status === 4) return '**No.** On this pool\'s code nobody can change status 4 again, so new loans stay off.';
  if (group === 'Precept') return `**The price door: only with a small contract in between,** for new loans, and if the pool rests at status 2. This pool's code has the call switched off that the door alone closes a pool with. Both contracts passed a short series of tests on it. The owners would first have to give up every right but the pool's status, for good. **The emergency stop: not tested** there.${idle}`;
  if (group !== 'Blend v2') return `**Not tested.** We never ran Firebreak on this pool's code${now.admin_type === 'contract' ? ', and its admin is a contract we have not studied' : ''}.${idle}`;
  switch (now.install_route) {
    case 'status-admin-ownership': return `**Yes,** if the owners of its admin contract sign: the emergency stop as it is, and the price door with a small contract in between, for new loans.${idle}`;
    case 'admin-key': return `**Yes,** if its admin account signs.${idle}`;
    case 'governor-vote': return `**Yes,** by a vote of its governor.${idle}`;
    case 'none': return `**No.** Nobody can sign for its admin any more.${idle}`;
    default: return adminRole({ now }) === 'full' ? `**Yes,** if the signers of its admin contract agree. That contract can make any call, by its own description. We have not tried it.${idle}` : `**Unclear.** Its admin is a contract we have not studied.${idle}`;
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
  const names = (pools: DemandPool[]) => pools.map((p) => p.name).join(', ');
  const [full, status, nobody, unknown] = (['full', 'status', 'nobody', 'unknown'] as const).map((role) => counted.filter((p) => adminRole(p) === role));
  const off = full.filter((p) => level(p.now.status!)).length, precept = full.filter((p) => p.group === 'Precept').length;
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
    'No owner of any of these pools has agreed to Firebreak, nobody has asked them to put the price door in, and we don\'t claim that any of them wants it. The door is unaudited and has not run on the main network.', '',
    '**What their admins may do.** Read from the function lists of the admin contracts, not tried:', '',
    `- **${full.length} of the ${t.pools} have an admin with the full role:** ${names(full)}. New loans are off in ${off === full.length ? 'all' : `${off} of the`} ${full.length}. The price door alone needs that role. ${precept} of the ${full.length} run Precept's code, where it doesn't fit alone.`,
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
    '- **The admin contracts.** `stellar contract info interface --wasm-hash <hash> --rpc-url https://rpc.lightsail.network --network-passphrase "Public Global Stellar Network ; September 2015"` lists what a contract can do. The hash of each is `now.admin_code` in this file\'s .json. The one of Spectra PTs has `invoke`, and the one of four Precept pools has `execute`. Both can make any call.',
    '- **The list of pools may be incomplete.** Blend\'s factories have no list function. Pools of Blend v1, and pools that never left setup, are not in it.',
    '',
  ].join('\n');
}
