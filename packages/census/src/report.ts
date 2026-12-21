import type { CensusResult, PoolRow, VaultRow } from './census.ts';

const short = (a: string | null) => (a && a.length > 12 ? `${a.slice(0, 8)}…${a.slice(-4)}` : a ?? '-');

function adminDesc(p: PoolRow): string {
  if (p.admin_type === 'governor' && p.governor) return `governor`;
  if (p.admin_type === 'account' && p.account)
    return p.account.locked ? 'account (LOCKED: no signer weight > 0)' : `account (${p.account.signers.length} signer(s))`;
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

const poolCols = (p: PoolRow) => [
  p.name, p.id, p.admin ?? '-', adminDesc(p), delayDesc(p),
  p.status === null ? '-' : `${p.status} ${p.status_name}`,
  p.backstop_q4w_pct === null ? '-' : `${p.backstop_q4w_pct.toFixed(2)}%`, p.oracle ?? '-', p.firebreak,
];
const POOL_HEAD = ['Pool', 'ID', 'Admin', 'Admin type', 'Emergency delay', 'Status', 'q4w', 'Oracle', 'Firebreak'];
const vaultCols = (v: VaultRow) => [String(v.index), v.id, v.name ?? '-', v.manager ?? '-', v.emergency_manager ?? '-', v.firebreak];
const VAULT_HEAD = ['#', 'Vault', 'Name', 'Manager', 'Emergency manager', 'Firebreak'];

export function markdown(r: CensusResult): string {
  const row = (c: string[]) => `| ${c.map((x) => x.replace(/\|/g, '\\|')).join(' | ')} |`;
  const table = (head: string[], rows: string[][]) =>
    [row(head), row(head.map(() => '---')), ...rows.map(row)].join('\n');
  const covered = r.defindex.vaults.filter((v) => v.firebreak === 'covered').length;
  return [
    `# Firebreak mainnet census (${r.generated_at}, ledger ${r.latest_ledger})`,
    '',
    `Read-only. RPC ${r.rpc}, Horizon ${r.horizon}. Backstop v2 ${r.backstop_v2}, reward_zone: ${r.reward_zone === null ? 'unreadable' : JSON.stringify(r.reward_zone)}.`,
    '',
    '## Blend v2 pools',
    '',
    table(POOL_HEAD, r.pools.map(poolCols)),
    '',
    `## DeFindex vaults (${r.defindex.vaults.length} read of ${r.defindex.total_vaults ?? '?'}; ${covered} covered by Firebreak)`,
    '',
    table(VAULT_HEAD, r.defindex.vaults.map(vaultCols)),
    '',
    '## Notes',
    '',
    ...r.notes.map((n) => `- ${n}`),
    '',
  ].join('\n');
}

export function terminal(r: CensusResult, maxVaultRows = 15): string {
  const fmt = (head: string[], rows: string[][]) => {
    const w = head.map((h, i) => Math.max(h.length, ...rows.map((x) => x[i].length)));
    const line = (c: string[]) => c.map((x, i) => x.padEnd(w[i])).join('  ');
    return [line(head), w.map((n) => '-'.repeat(n)).join('  '), ...rows.map(line)].join('\n');
  };
  const pools = r.pools.map((p) => poolCols(p).map((x, i) => ([1, 2, 7].includes(i) ? short(x) : x)));
  const vaults = r.defindex.vaults.slice(0, maxVaultRows).map((v) => vaultCols(v).map((x, i) => ([1, 3, 4].includes(i) ? short(x) : x)));
  const more = r.defindex.vaults.length > maxVaultRows ? `\n… ${r.defindex.vaults.length - maxVaultRows} more vaults in the JSON/markdown output` : '';
  return [
    `Firebreak census  mainnet ledger ${r.latest_ledger}  ${r.generated_at}`,
    '',
    fmt(POOL_HEAD, pools),
    '',
    `DeFindex vaults: ${r.defindex.vaults.length} read of ${r.defindex.total_vaults ?? '?'}`,
    fmt(VAULT_HEAD, vaults) + more,
  ].join('\n');
}

// Field-level differences between two census runs. Empty array = no change.
export function diff(old: CensusResult, cur: CensusResult): string[] {
  const out: string[] = [];
  const poolKeys = ['admin', 'admin_type', 'status', 'oracle', 'firebreak'] as const;
  const byId = <T extends { id: string }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]));
  const op = byId(old.pools), cp = byId(cur.pools);
  for (const [id, c] of cp) {
    const o = op.get(id);
    if (!o) { out.push(`pool ${c.name} ${id}: new`); continue; }
    for (const k of poolKeys) if (o[k] !== c[k]) out.push(`pool ${c.name}: ${k} ${o[k]} -> ${c[k]}`);
    if (o.governor?.emergency_delay_ledgers !== c.governor?.emergency_delay_ledgers)
      out.push(`pool ${c.name}: emergency_delay_ledgers ${o.governor?.emergency_delay_ledgers} -> ${c.governor?.emergency_delay_ledgers}`);
    if (o.account?.locked !== c.account?.locked) out.push(`pool ${c.name}: admin locked ${o.account?.locked} -> ${c.account?.locked}`);
    const oq = o.backstop_q4w_pct, cq = c.backstop_q4w_pct;
    if (oq !== cq) out.push(`pool ${c.name}: q4w ${oq?.toFixed(2)}% -> ${cq?.toFixed(2)}%`);
  }
  for (const [id, o] of op) if (!cp.has(id)) out.push(`pool ${o.name} ${id}: gone`);
  if (old.defindex.total_vaults !== cur.defindex.total_vaults)
    out.push(`defindex total_vaults ${old.defindex.total_vaults} -> ${cur.defindex.total_vaults}`);
  const ov = byId(old.defindex.vaults.filter((v) => v.id)), cv = byId(cur.defindex.vaults.filter((v) => v.id));
  for (const [id, c] of cv) {
    const o = ov.get(id);
    if (!o) continue; // new vaults are covered by the total_vaults line
    for (const k of ['manager', 'emergency_manager', 'firebreak'] as const) if (o[k] !== c[k]) out.push(`vault ${id}: ${k} ${o[k]} -> ${c[k]}`);
  }
  return out;
}
