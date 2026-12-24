// The mistakes that run.ts puts into the contracts, one at a time. `from` must occur exactly once in `file`.

export type Mutant = {
  id: string;
  file: string;
  from: string;
  to: string;
  /** What goes wrong for the pool if this ships. */
  harm: string;
  /** The suite whose job it is to notice. */
  suite: 'core' | 'guardian' | 'policy';
  /** For a mutant no test noticed on the first run: is that a gap or harmless, and why. */
  gap?: string;
};

const decide = 'contracts/firebreak-core/src/decide.rs';
const math = 'contracts/firebreak-core/src/math.rs';
const lane = 'contracts/firebreak-core/src/lib.rs';
const guardian = 'contracts/firebreak-guardian/src/lib.rs';
const policy = 'contracts/firebreak-policy/src/lib.rs';
const evidence = 'contracts/firebreak-policy/src/evidence.rs';

const CORE: Mutant[] = [
  {
    id: 'C01', suite: 'core', file: decide,
    from: 'let deviates = v.dev_bps > cfg.max_dev_bps;',
    to: 'let deviates = v.dev_bps >= cfg.max_dev_bps;',
    harm: 'A move of exactly the allowed size stops the pool.',
  },
  {
    id: 'C02', suite: 'core', file: decide,
    from: 'if !fresh(now, cur.ts, cfg.max_age) {',
    to: 'if false {',
    harm: 'A stale price is judged as if it were current.',
  },
  {
    id: 'C03', suite: 'core', file: decide,
    from: 'pub const MAX_SKEW_SECS: u64 = 60;',
    to: 'pub const MAX_SKEW_SECS: u64 = 3_600;',
    harm: 'A price dated up to an hour in the future counts as fresh.',
    gap: 'A missing test. The tests only tried a price dated thousands of years ahead, never one just past the 60 second limit.',
  },
  {
    id: 'C04', suite: 'core', file: decide,
    from: 'r.ts < last_ts && r.ts >= oldest',
    to: 'r.ts <= last_ts && r.ts >= oldest',
    harm: 'One record sent many times fills the history, so one bad print owns the median.',
  },
  {
    id: 'C05', suite: 'core', file: decide,
    from: 'r.ts < last_ts && r.ts >= oldest',
    to: 'r.ts < last_ts',
    harm: 'After a gap in the feed, day-old prices decide what is normal.',
  },
  {
    id: 'C06', suite: 'core', file: decide,
    from: 'Some(m) if v.history >= cfg.min_history => m,',
    to: 'Some(m) if v.history > cfg.min_history => m,',
    harm: 'With exactly the required history the brake stays off for one more round.',
    gap: 'A missing test. The history was always far too short or more than enough, never exactly the minimum.',
  },
  {
    id: 'C07', suite: 'core', file: decide,
    from: 'if v.refs_used == 0 || d < v.ref_dev_bps {',
    to: 'if v.refs_used == 0 || d > v.ref_dev_bps {',
    harm: 'One broken reference among several can stop the pool by itself.',
  },
  {
    id: 'C08', suite: 'core', file: decide,
    from: 'v.ref_dev_bps > cfg.ref_max_dev_bps;',
    to: 'v.ref_dev_bps >= cfg.ref_max_dev_bps;',
    harm: 'A reference at exactly the allowed distance stops the pool.',
    gap: 'A missing test. The same edge was tested for the price history but not for references.',
  },
  {
    id: 'C09', suite: 'core', file: decide,
    from: '(deviates && !cfg.require_ref)',
    to: 'deviates',
    harm: 'A policy that asks for a second source trips without one.',
  },
  {
    id: 'C10', suite: 'core', file: decide,
    from: 'if v.refs_used > 0 && !median_agrees {',
    to: 'if false {',
    harm: 'A feed that was wrong for hours sets the price the pool reopens at.',
  },
  {
    id: 'C11', suite: 'core', file: decide,
    from: 'median_agrees |= deviation_bps',
    to: 'median_agrees = deviation_bps',
    harm: 'Only the last reference is asked about the median, so one bad reference can replace a good baseline.',
    gap: 'A missing test, and the most important one here: the baseline is the price the pool reopens at. No test looked at the baseline when a good reference is followed by a bad one.',
  },
  {
    id: 'C12', suite: 'core', file: decide,
    from: 'if v.reason != Reason::Ok || k == 0',
    to: 'if k == 0',
    harm: 'The pool reopens while the history is still poisoned, and anyone can then open an incident with a bad baseline.',
  },
  {
    id: 'C13', suite: 'core', file: decide,
    from: 'refs_agree\n        && rounds_newest_first[..k]',
    to: 'rounds_newest_first[..k]',
    harm: 'The pool reopens although a fresh reference says the price is wrong.',
  },
  {
    id: 'C14', suite: 'core', file: decide,
    from: 'Some(d) if d <= rec.band_bps',
    to: 'Some(d) if d < rec.band_bps',
    harm: 'A price exactly on the edge of the recovery band keeps an honest pool shut.',
    gap: 'A missing test. Safe for depositors, because it only keeps the pool shut longer, but the edge was never checked.',
  },
  {
    id: 'C15', suite: 'core', file: decide,
    from: '&& rounds_newest_first[..k].iter()',
    to: '&& rounds_newest_first[..1].iter()',
    harm: 'One good print reopens the pool, instead of several in a row.',
  },
  {
    id: 'C16', suite: 'core', file: decide,
    from: 'let ordered = r.ts < prev_ts;',
    to: 'let ordered = true;',
    harm: 'One good print sent several times counts as several good prints.',
    gap: 'A missing test. The rule for tripping had a test with repeated records, the rule for recovery did not.',
  },
  {
    id: 'C17', suite: 'core', file: decide,
    from: '\n                && fresh(now, r.ts, max_age)',
    to: '',
    harm: 'The good prints that reopen the pool may be hours old.',
    gap: 'A missing test. The newest price was checked for age, the ones behind it were not.',
  },
  {
    id: 'C18', suite: 'core', file: decide,
    from: 'deviation_bps(r.price, baseline)',
    to: 'deviation_bps(r.price, v.median)',
    harm: 'Recovery is measured against the current price, so an attacker who holds a bad price long enough reopens the pool.',
  },
  {
    id: 'C19', suite: 'core', file: lane,
    from: 'LEVEL_ON_ICE => matches!(current, 0 | 1 | 3),',
    to: 'LEVEL_ON_ICE => matches!(current, 0 | 1 | 3 | 4),',
    harm: 'The automatic lane loosens a pool the DAO froze.',
  },
  {
    id: 'C20', suite: 'core', file: lane,
    from: 'LEVEL_FROZEN => matches!(current, 0..=3 | 5),',
    to: 'LEVEL_FROZEN => matches!(current, 0..=3 | 5 | 6),',
    harm: 'The lane touches a pool still in setup, and lifting that freeze opens a pool the DAO never opened.',
  },
  {
    id: 'C21', suite: 'core', file: math,
    from: '    xs.sort_unstable();\n',
    to: '',
    harm: 'The "median" is the price from the middle of the window by time, which one bad print can be.',
  },
  {
    id: 'C22', suite: 'core', file: math,
    from: 'None => diff / (reference / 10_000).max(1),',
    to: 'None => return None,',
    harm: 'A price so large that the math overflows reads as no deviation, so the worst print never trips.',
  },
  {
    id: 'C23', suite: 'core', file: math,
    from: '(current - reference).abs();',
    to: '(current - reference).max(0);',
    harm: 'Only jumps up count. A crash never trips.',
  },
];

const GUARDIAN: Mutant[] = [
  {
    id: 'G01', suite: 'guardian', file: guardian,
    from: '    Guardian::dao(e.clone()).require_auth();\n',
    to: '',
    harm: 'Anyone can call every DAO function, including giving the pool away.',
  },
  {
    id: 'G02', suite: 'guardian', file: guardian,
    from: '    engine.require_auth();\n',
    to: '',
    harm: 'A stranger can freeze the pool and lift a freeze.',
  },
  {
    id: 'G03', suite: 'guardian', file: guardian,
    from: 'if status(c) != level {',
    to: 'if false {',
    harm: 'The read-back check is gone: a freeze that never reached the pool is reported as done.',
  },
  {
    id: 'G04', suite: 'guardian', file: guardian,
    from: 'Some(Executable::Wasm(hash)) if hash.to_array() == STATUS_ADMIN_HASH => {}',
    to: 'Some(Executable::Wasm(_)) => {}',
    harm: 'The code hash pin is gone: the guardian takes ownership of a contract it may be unable to give back.',
  },
  {
    id: 'G05', suite: 'guardian', file: guardian,
    from: '        drop_hold(&e, &pool);\n        dao_call(&e, pool, "set_status");',
    to: '        dao_call(&e, pool, "set_status");',
    harm: 'A hold survives the DAO setting the status, so the lane can lift what the DAO decided.',
  },
  {
    id: 'G06', suite: 'guardian', file: guardian,
    from: '        e.storage().instance().set(&Key::EndedHolds, &ended);\n',
    to: '',
    harm: 'An engine that was switched off and on again can still lift its old freeze.',
  },
  {
    id: 'G07', suite: 'guardian', file: guardian,
    from: '        end_holds_behind(&e, &status_admin);\n        dao_call(&e, status_admin, "return_status_admin");',
    to: '        dao_call(&e, status_admin, "return_status_admin");',
    harm: 'After the DAO starts taking the status-admin back, the lane can still lift freezes behind it.',
  },
  {
    id: 'G08', suite: 'guardian', file: guardian,
    from: '        drop_hold(&e, &pool);\n        dao_call(&e, pool, "accept_pool_admin");',
    to: '        dao_call(&e, pool, "accept_pool_admin");',
    harm: 'A pool that left and came back still carries a hold from before, so the lane can lift a freeze someone else made in between.',
    gap: 'A missing test. The lane may still freeze between the offer and the hand-over, and no test let such a freeze outlive the time under another admin.',
  },
  {
    id: 'G09', suite: 'guardian', file: guardian,
    from: '        drop_hold(&e, &pool);\n        dao_call(&e, pool, "status_admin_accept_pool");',
    to: '        dao_call(&e, pool, "status_admin_accept_pool");',
    harm: 'A hold survives the pool moving behind a status-admin.',
    gap: 'A missing test, but no way to lift a freeze: the lane can only write through a route after the move, and setting that route ends the hold too. Without this line the guardian would only report a hold that is over.',
  },
  {
    id: 'G10', suite: 'guardian', file: guardian,
    from: 'if !s.has(&target) {',
    to: 'if false {',
    harm: 'The engine can freeze a pool for which the DAO never opened the lane.',
  },
  {
    id: 'G11', suite: 'guardian', file: guardian,
    from: '        if hold.set_status != from_status {\n            return Ok(from_status);\n        }\n',
    to: '',
    harm: 'Lifting a freeze also lifts a stricter status that Blend itself set since then.',
    gap: 'A missing test. Every test froze again before restoring, so none restored after Blend had set its own status.',
  },
  {
    id: 'G12', suite: 'guardian', file: guardian,
    from: 'prev_status: hold.map_or(from_status, |h| h.prev_status),',
    to: 'prev_status: from_status,',
    harm: 'Raising a freeze from 2 to 4 forgets the state before it, so the pool never fully reopens.',
  },
  {
    id: 'G13', suite: 'guardian', file: guardian,
    from: '(hold.id > ended.max(ended_behind))',
    to: '(hold.id >= ended.max(ended_behind))',
    harm: 'The newest hold survives a change of engine, and that is the one that matters.',
  },
  {
    id: 'G14', suite: 'guardian', file: guardian,
    from: '            level = LEVEL_FROZEN;\n            set_and_verify(&e, &c, level)?;',
    to: '            return Err(Error::PoolRejected);',
    harm: 'Depositors who queue 75% of the backstop can block every freeze.',
  },
  {
    id: 'G15', suite: 'guardian', file: guardian,
    from: 'if c.get_owner() != Some(Self::dao(e.clone())) {',
    to: 'if false {',
    harm: 'A guardian that answers to someone else takes a status-admin offered to it by mistake.',
  },
];

const POLICY: Mutant[] = [
  {
    id: 'P01', suite: 'policy', file: policy,
    from: '    PolicyEngine::dao(e.clone()).require_auth();\n',
    to: '',
    harm: 'Anyone can rewrite or remove the policy, or close an incident.',
  },
  {
    id: 'P02', suite: 'policy', file: policy,
    from: 'let status = pool::Client::new(&e, &pool).get_config().status;',
    to: 'let status = pool::Client::new(&e, &pool).get_config().status;\n                let _ = freeze();',
    harm: 'Shadow mode freezes the pool whenever the guardian lets it.',
    gap: 'A missing test. The Shadow test used a guardian that could not have frozen anything, so an ignored refusal looked the same as not trying.',
  },
  {
    id: 'P03', suite: 'policy', file: policy,
    from: 'incident.hold != 0 && guardian(e).hold_id(&incident.pool) == incident.hold',
    to: 'incident.hold != 0',
    harm: 'An incident goes on after the DAO took the pool over, with its old baseline.',
  },
  {
    id: 'P04', suite: 'policy', file: policy,
    from: 'if incident.dao_only {',
    to: 'if false {',
    harm: 'Whoever moves a single reference picks the price at which strangers reopen the pool.',
  },
  {
    id: 'P05', suite: 'policy', file: policy,
    from: 'if e.ledger().sequence() < incident.opened_ledger',
    to: 'if e.ledger().sequence() <= incident.opened_ledger',
    harm: 'Recovery is refused in the first ledger in which it is due.',
  },
  {
    id: 'P06', suite: 'policy', file: policy,
    from: 'assets.iter().filter(|a| *a != closed.asset)',
    to: 'assets.iter().filter(|_| false)',
    harm: 'Recovery on one asset reopens the pool while another asset has a bad price nobody reported.',
  },
  {
    id: 'P07', suite: 'policy', file: policy,
    from: 'if assets.iter().any(shares_freeze) {',
    to: 'if false {',
    harm: 'Closing one incident ignores that another open incident needs the same freeze.',
  },
  {
    id: 'P08', suite: 'policy', file: policy,
    from: 'if !judged(&p, &v) {',
    to: 'if false {',
    harm: 'The pool reopens although another asset has a stale feed or too little history to judge.',
  },
  {
    id: 'P09', suite: 'policy', file: policy,
    from: '        if !ev.complete {\n            return Err(Error::EvidenceUnusable);\n        }\n        let rec = RecoveryCfg {',
    to: '        let rec = RecoveryCfg {',
    harm: 'A stranger makes the references fail to answer, and the pool reopens without them.',
  },
  {
    id: 'P10', suite: 'policy', file: policy,
    from: '(r + 1) * (10_001 + band) <= (band + 1) * 10_000',
    to: 'r * (10_001 + band) <= (band + 1) * 10_000',
    harm: 'The DAO can save a policy whose limits lock an honest pool after one step down.',
  },
  {
    id: 'P11', suite: 'policy', file: policy,
    from: 'if !matches!(ready, Ok(Ok(true))) {',
    to: 'if false {',
    harm: 'A policy goes Active although the guardian has no power over the pool. It looks protected and is not.',
  },
  {
    id: 'P12', suite: 'policy', file: policy,
    from: 'save(&e, &Key::Mode(pool.clone(), asset.clone()), &Mode::Shadow);',
    to: 'if Self::mode(e.clone(), pool.clone(), asset.clone()).is_none() {\n            save(&e, &Key::Mode(pool.clone(), asset.clone()), &Mode::Shadow);\n        }',
    harm: 'Replacing an Active policy keeps it Active, without the checks that going Active needs.',
    gap: 'A missing test. No test looked at the mode after an Active policy was replaced.',
  },
  {
    id: 'P13', suite: 'policy', file: policy,
    from: '    if holds(e, incident) {\n        guardian(e).policy_release(&incident.pool);\n    }\n',
    to: '',
    harm: 'After the DAO resolves an incident, another one can still lift the freeze.',
  },
  {
    id: 'P14', suite: 'policy', file: evidence,
    from: 'price: rescale(round.price, from, decimals)?,',
    to: 'price: round.price,',
    harm: 'A reference with other decimals looks like a price millions of times off.',
  },
  {
    id: 'P15', suite: 'policy', file: policy,
    from: '&& (v.refs_used < 2 || !ev.refs().iter().all(|r| agrees(r.price)));',
    to: '&& !ev.refs().iter().all(|r| agrees(r.price));',
    harm: 'One reference alone sets the price at which strangers reopen the pool.',
  },
  {
    id: 'P16', suite: 'policy', file: evidence,
    from: 'put(&id.to_be_bytes());',
    to: 'put(&0u32.to_be_bytes());',
    harm: 'The stored evidence hash no longer says which reference gave which price.',
  },
];

export const MUTANTS: Mutant[] = [...CORE, ...GUARDIAN, ...POLICY];
