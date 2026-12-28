// Which lock fits a pool, from its code, its status and what its admin may do.
// The "Check a pool" page and the table of `npm run demand` both ask lockFit, so they can't disagree. Nothing here may import from node.
import { POOL_CODES, type PoolCode } from './lock.ts';
import { STATUS_ADMIN_WASM, type PoolRow } from './pool.ts';
import { signersNeeded } from './signers.ts';

// The same code as STATUS_ADMIN_WASM, built another time. See test/demand.test.ts.
export const BLNT_STATUS_ADMIN = '74d5899a70b7184ea9ed6b9f2de5d7483cb141c7c78977cdd3956594dd2570d1';
// Admin contracts that can make any call, by their function lists: `invoke` at Spectra PTs, `execute` at four of Precept's pools.
const ANY_CALL = ['ce84b965f3fdbf4ff9ea4c28813a7a30d6dd65c69d0d1bc19834d907a5e0d27b', 'c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1'];

/** All that the answer depends on. A snapshot keeps it, so the answer can be computed again without a network. */
export interface FitFacts {
  status: number | null;
  wasm: string | null; // the hash of the pool's own code
  admin_type: PoolRow['admin_type'];
  install_route: PoolRow['install_route'];
  admin_code: string | null; // the hash of a contract admin's code
  signers: { signers: number; needed: number } | null; // who signs for the admin. null: a vote, nobody, or not read
  vote_hours: number | null; // a governor's vote
}
export interface Fit {
  lends: boolean | null; // whether anyone can borrow today. null: not read
  code: PoolCode | null;
  role: 'full' | 'status' | 'nobody' | 'unknown'; // what the admin may do
  lock: 'door' | 'door+switch' | 'none' | 'unknown';
  why: string;
  checks: string; // what the lock would check there, and what it would not
  signatures: string;
}

export function factsOf(p: PoolRow): FitFacts {
  const account = p.contract?.owner_control?.account ?? p.account, governor = p.contract?.owner_control?.governor ?? p.governor;
  return {
    status: p.status, wasm: p.wasm ?? null, admin_type: p.admin_type, install_route: p.install_route, admin_code: p.contract?.wasm ?? null,
    signers: account ? signersNeeded(account) : null, vote_hours: governor?.approx_hours ?? null,
  };
}
export const lockFit = (p: PoolRow): Fit => fitOf(factsOf(p));

function roleOf(f: FitFacts): Fit['role'] {
  if (f.install_route === 'none') return 'nobody';
  if (f.admin_code === STATUS_ADMIN_WASM) return f.install_route === 'status-admin-ownership' ? 'status' : 'unknown';
  if (f.admin_code === BLNT_STATUS_ADMIN) return 'status';
  return f.install_route === 'admin-key' || f.install_route === 'governor-vote' || ANY_CALL.includes(f.admin_code!) ? 'full' : 'unknown';
}

export function fitOf(f: FitFacts): Fit {
  const code = POOL_CODES[f.wasm!] ?? null, role = roleOf(f), lends = f.status === null ? null : f.status <= 1;
  const answer = (lock: Fit['lock'], why: string, checks: string): Fit => ({ lends, code, role, lock, why, checks, signatures: signatures(f, code, role) });
  const unknown = (why: string) => answer('unknown', why, "We can't say.");
  const none = (why: string) => answer('none', why, 'Nothing.');

  if (f.wasm === null) return unknown("We couldn't read which code this pool runs.");
  if (code === null) return unknown("This pool runs code that we have not tested the lock on.");
  if (f.status === null) return unknown("We couldn't read the pool's status.");
  if (role === 'nobody') return none('Nobody can sign for its admin any more, so nothing can be installed there.');
  if (code === 'Precept' && f.status === 4) return none("New loans are off for good. On this pool's code nobody can end the status it has.");
  if (role === 'unknown') return unknown("We don't know what its admin can do. It is a contract we have not studied, or it could not be read.");
  if (code === 'Precept' && f.status === 6) return unknown('This pool has not opened yet. On its code we tested the lock only on pools that had.');

  const tested = code === 'Blend v2' ? "It runs Blend's own code." : `It runs ${code === 'BLNT V3' ? "BLNT's" : "Precept's"} version of Blend. The lock passed ${code === 'BLNT V3' ? 'our tests' : 'a short series of our tests'} on our own copies of that code.`;
  const idle = lends ? '' : f.status === 6 ? ' It has not opened yet.' : ' New loans are off there today, so the lock would matter once they are on again.';
  if (code === 'Precept') {
    return answer('door+switch', `${tested} It needs a small contract in between, and the owners would first have to give up every right but the pool's status, for good.${idle}`,
      `${NEW_LOANS} because this pool's code has no way to stop it.`);
  }
  if (role === 'status') return answer('door+switch', `${tested} Its admin can only set the pool's status, so the lock needs a small contract in between.${idle}`, `${NEW_LOANS} because this admin has no right that stops it.`);
  const admin = ANY_CALL.includes(f.admin_code!) ? 'Its admin contract can make any call, going by its list of functions, and the lock needs that. We have not tried it.' : 'Its admin has every right, which the lock needs.';
  return answer('door', `${tested} ${admin}${idle}`, 'New loans, and collateral that people in debt take out.');
}
const NEW_LOANS = 'New loans. People already in debt can still take collateral out at a false price,';

export const NOT_LISTED = "We don't list them for this pool.";
function signatures(f: FitFacts, code: PoolCode | null, role: Fit['role']): string {
  if (role === 'nobody') return 'Nobody can sign.';
  if (code !== 'Blend v2' || ANY_CALL.includes(f.admin_code!)) return NOT_LISTED;
  if (f.vote_hours !== null) return `A vote of its governor, about ${Math.round(f.vote_hours)} hours.`;
  if (!f.signers) return "We couldn't tell.";
  return f.signers.signers === 1 ? '1 signature.' : `${f.signers.needed} of ${f.signers.signers} signatures.`;
}
