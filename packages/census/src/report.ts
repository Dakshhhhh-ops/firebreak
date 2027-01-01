// Turns a census result into the markdown table, the terminal summary and the list of changes since the last snapshot.
import type { CensusResult } from './census.ts';
import type { PoolRow } from './pool.ts';
import { signersNeeded } from './signers.ts';

const short = (a: string | null) => (a && a.length > 12 ? `${a.slice(0, 8)}…${a.slice(-4)}` : a ?? '-');

function adminDesc(p: PoolRow): string {
  if (p.admin_type === 'governor' && p.governor) return `governor`;
  if (p.admin_type === 'account' && p.account)
    return p.account.locked ? 'account (LOCKED: no signer weight > 0)'
      : `account (${p.account.signers.length} signer(s), med threshold ${p.account.thresholds?.med}, ${p.account.can_sign ? 'can sign' : 'cannot sign'})`;
  if (p.admin_type === 'contract' && p.contract?.owner) {
    const n = p.contract.owner_control?.account && signersNeeded(p.contract.owner_control.account);
    return `contract (owner ${p.contract.owner}${n ? `, ${n.needed} of ${n.signers} signers` : ''})`;
  }
  return p.admin_type;
}
function delayDesc(p: PoolRow): string {
  if (p.governor) {
    const g = p.governor;
    return `${g.vote_delay}+${g.vote_period}+${g.timelock} = ${g.emergency_delay_ledgers} ledgers (~${g.approx_hours} h)`;
  }
  if (p.account?.locked) return 'none possible (admin locked)';
  if (p.admin_type === 'account') return 'signer-dependent';
  return '-';
}

const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const amount = (n: number | null) => n === null ? 'could not be read' : n.toLocaleString('en-US', { maximumFractionDigits: 0 });
const threshDesc = (p: PoolRow) =>
  p.backstop_data ? `${p.backstop_data.threshold_pct}% (${p.backstop_data.threshold_met ? 'met' : 'NOT met'})` : '-';
const allowedDesc = (p: PoolRow) => p.status_allowed_now?.join(', ') ?? 'not found';
const poolCols = (p: PoolRow) => [
  p.name, p.id, p.admin ?? '-', adminDesc(p), delayDesc(p),
  p.status === null ? '-' : `${p.status} ${p.status_name}`, p.backstop ?? '-',
  p.backstop_q4w_pct === null ? '-' : `${p.backstop_q4w_pct.toFixed(2)}%`, threshDesc(p), p.oracle ?? '-', p.firebreak, p.can_install, p.install_route ?? 'installed', allowedDesc(p),
];
const POOL_HEAD = ['Pool', 'ID', 'Admin', 'Admin type', 'Emergency delay', 'Status', 'Backstop', 'q4w', 'Backstop vs threshold', 'Oracle', 'Firebreak', 'Can install', 'Route', 'Status allowed now'];
const SHORTEN = [1, 2, 6, 9];

export function markdown(r: CensusResult): string {
  const row = (c: string[]) => `| ${c.map((x) => x.replace(/[\\|]/g, '\\$&')).join(' | ')} |`;
  const table = (head: string[], rows: string[][]) =>
    [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
  return [
    `# Firebreak mainnet census (${r.generated_at}, ledger ${r.latest_ledger})`,
    '',
    `Read-only. RPC ${r.rpc}, Horizon ${r.horizon}. Backstop v2 (blend-utils) ${r.backstop_v2}, reward_zone: ${r.reward_zone === null ? 'unreadable' : JSON.stringify(r.reward_zone)}.`,
    '',
    '## Blend v2 pools',
    '',
    table(POOL_HEAD, r.pools.map(poolCols)),
    '',
    `**List complete: ${r.list_complete ? 'yes' : 'no, this list may be incomplete (see notes)'}.** ${r.can_install_note} ${r.status_allowed_note}`,
    '',
    '## Can it install Firebreak?',
    '',
    table(['Pool', 'Status', 'q4w', 'Status allowed now', 'Can install', 'Route', 'Reason'], r.pools.map((p) => [
      p.name, p.status === null ? '-' : `${p.status} ${p.status_name}`,
      p.backstop_q4w_pct === null ? '-' : `${p.backstop_q4w_pct.toFixed(2)}%`, allowedDesc(p), p.can_install, p.install_route ?? 'installed', p.can_install_reason,
    ])),
    '',
    '## Money in each pool',
    '',
    table(['Pool', 'Supplied', 'Borrowed', 'Held', 'Not priced', 'Ledger', 'Time (UTC)'], r.pools.map((p) => [p.name, ...(p.money
      ? [usd(p.money.supplied_usd), usd(p.money.borrowed_usd), usd(p.money.held_usd), p.money.not_priced.join(', ') || 'none', String(p.money.ledger), new Date(p.money.time * 1000).toISOString().slice(0, 19)]
      : ['could not be read', '-', '-', '-', '-', '-'])])),
    '',
    table(['Pool', 'Asset', 'Supplied', 'Borrowed', 'Held', 'Oracle price'], r.pools.flatMap((p) => p.reserves.map((x) => [
      p.name, x.symbol ?? x.asset, amount(x.supplied), amount(x.borrowed), amount(x.held), x.price === null ? 'not priced' : String(x.price),
    ]))),
    '',
    '## Backstops',
    '',
    table(['Backstop', 'Pool factory', 'reward_zone', 'LP token', 'LP supply', 'LP holds BLND', 'LP holds USDC'], r.backstops.map((b) => [
      b.id, b.pool_factory ?? 'not found', b.reward_zone === null ? 'unreadable' : JSON.stringify(b.reward_zone),
      b.lp?.token ?? 'not found', b.lp ? b.lp.total_supply.toExponential(3) : '-', b.lp ? String(b.lp.blnd) : '-', b.lp ? String(b.lp.usdc) : '-',
    ])),
    '',
    `Factory deploy events from ledger ${r.factory_deploys_recent?.from_ledger ?? '-'} to ${r.factory_deploys_recent?.to_ledger ?? '-'} (RPC retention window): ${r.factory_deploys_recent ? JSON.stringify(r.factory_deploys_recent.pools) : 'unreadable'}.`,
    '',
    '## Reserves',
    '',
    table(['Pool', 'Index', 'Asset', 'Symbol', 'Enabled', 'c_factor', 'l_factor', 'Pool oracle'], r.pools.flatMap((p) => p.reserves.map((x) => [
      p.name, String(x.index ?? '-'), x.asset, x.symbol ?? 'not found', String(x.enabled ?? '-'), String(x.c_factor ?? '-'), String(x.l_factor ?? '-'), p.oracle ?? '-',
    ]))),
    '',
    '## Backstop balances',
    '',
    table(['Pool', 'Backstop', 'Tokens', 'Shares', 'BLND', 'USDC', 'q4w', 'Threshold (Blend formula)'], r.pools.map((p) => [
      p.name, p.backstop ?? '-', ...(p.backstop_data ? [p.backstop_data.tokens, p.backstop_data.shares, p.backstop_data.blnd, p.backstop_data.usdc].map((n) => n.toFixed(0)) : ['-', '-', '-', '-']),
      p.backstop_q4w_pct === null ? '-' : `${p.backstop_q4w_pct.toFixed(2)}%`, threshDesc(p),
    ])),
    '',
    ...(r.pools.some((p) => p.errors.length) ? ['## Read errors', '', ...r.pools.flatMap((p) => p.errors.map((e) => `- ${p.name}: ${e}`)), ''] : []),
    '## Notes',
    '',
    ...r.notes.map((n) => `- ${n}`),
    '',
  ].join('\n');
}

export function terminal(r: CensusResult): string {
  const fmt = (head: string[], rows: string[][]) => {
    const w = head.map((h, i) => Math.max(h.length, ...rows.map((x) => x[i].length)));
    const line = (c: string[]) => c.map((x, i) => x.padEnd(w[i])).join('  ');
    return [line(head), w.map((n) => '-'.repeat(n)).join('  '), ...rows.map(line)].join('\n');
  };
  const pools = r.pools.map((p) => poolCols(p).map((x, i) => (SHORTEN.includes(i) ? short(x) : x)));
  return [
    `Firebreak census  mainnet ledger ${r.latest_ledger}  ${r.generated_at}`,
    '',
    fmt(POOL_HEAD, pools),
  ].join('\n');
}

// Field-level differences between two census runs. Empty array = no change.
export function diff(old: CensusResult, cur: CensusResult): string[] {
  const out: string[] = [];
  const poolKeys = ['admin', 'admin_type', 'status', 'oracle', 'backstop', 'firebreak', 'can_install', 'install_route'] as const;
  const byId = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
  const op = byId(old.pools), cp = byId(cur.pools);
  for (const [id, c] of cp) {
    const o = op.get(id);
    if (!o) { out.push(`pool ${c.name} ${id}: new`); continue; }
    for (const k of poolKeys) if (o[k] !== c[k]) out.push(`pool ${c.name}: ${k} ${o[k]} -> ${c[k]}`);
    if (o.governor?.emergency_delay_ledgers !== c.governor?.emergency_delay_ledgers)
      out.push(`pool ${c.name}: emergency_delay_ledgers ${o.governor?.emergency_delay_ledgers} -> ${c.governor?.emergency_delay_ledgers}`);
    if (o.status_allowed_now && String(o.status_allowed_now) !== String(c.status_allowed_now)) out.push(`pool ${c.name}: status_allowed_now ${o.status_allowed_now} -> ${c.status_allowed_now}`);
    if (o.account?.locked !== c.account?.locked) out.push(`pool ${c.name}: admin locked ${o.account?.locked} -> ${c.account?.locked}`);
    const oq = o.backstop_q4w_pct, cq = c.backstop_q4w_pct;
    if (oq !== cq) out.push(`pool ${c.name}: q4w ${oq?.toFixed(2)}% -> ${cq?.toFixed(2)}%`);
  }
  for (const [id, o] of op) if (!cp.has(id)) out.push(`pool ${o.name} ${id}: gone`);
  return out;
}
