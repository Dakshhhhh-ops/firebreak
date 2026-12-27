// The mistakes that run.ts puts into the contracts, one at a time. `from` must occur exactly once in `file`.

export type Mutant = {
  id: string;
  file: string;
  from: string;
  to: string;
  /** What goes wrong for the pool if this ships. */
  harm: string;
  /** The suite whose job it is to notice. */
  suite: 'core' | 'guardian' | 'policy' | 'door' | 'switch';
  /** For a mutant no test noticed on the first run: is that a gap or harmless, and why. */
  gap?: string;
};

const decide = 'contracts/firebreak-core/src/decide.rs';
const math = 'contracts/firebreak-core/src/math.rs';
const lane = 'contracts/firebreak-core/src/lib.rs';
const guardian = 'contracts/firebreak-guardian/src/lib.rs';
const policy = 'contracts/firebreak-policy/src/lib.rs';
const evidence = 'contracts/firebreak-policy/src/evidence.rs';
const door = 'contracts/firebreak-door/src/lib.rs';
const theSwitch = 'contracts/firebreak-switch/src/lib.rs';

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
    harm: 'With exactly the required history the stop stays off for one more round.',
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

const DOOR: Mutant[] = [
  {
    id: 'D01', suite: 'door', file: door,
    from: '    set_min(&c, &cfg, CLOSED);\n\n    if after',
    to: '\n    if after',
    harm: 'After one request the pool stays open for everybody.',
  },
  {
    id: 'D02', suite: 'door', file: door,
    from: 'Some(gap) if gap <= rule.max_gap_bps => Ok(())',
    to: 'Some(_) => Ok(())',
    harm: 'The pool may use a price that nobody judged.',
  },
  {
    id: 'D03', suite: 'door', file: door,
    from: 'gap <= rule.max_gap_bps',
    to: 'gap < rule.max_gap_bps',
    harm: 'A gap of exactly the allowed size is refused.',
  },
  {
    id: 'D04', suite: 'door', file: door,
    from: 'check.reason == NO_REFERENCE || (ok && check.refs_used == 0)',
    to: 'check.reason == NO_REFERENCE',
    harm: 'One feed alone is enough, so a bad price that is held for 50 minutes gets through.',
  },
  {
    id: 'D05', suite: 'door', file: door,
    from: 'check.reason == NO_REFERENCE || (ok && check.refs_used == 0)',
    to: 'ok && check.refs_used == 0',
    harm: 'When a required second source is silent, the refusal names the wrong reason.',
  },
  {
    id: 'D06', suite: 'door', file: door,
    from: 'let mut bits = held_bits(held);',
    to: 'let mut bits = 0; let _ = held;',
    harm: 'What the borrower already holds or owes is not judged.',
  },
  {
    id: 'D07', suite: 'door', file: door,
    from: 'SUPPLY_COLLATERAL | WITHDRAW_COLLATERAL | BORROW => add',
    to: 'WITHDRAW_COLLATERAL | BORROW => add',
    harm: 'Collateral that a request brings is not judged.',
  },
  {
    id: 'D08', suite: 'door', file: door,
    from: 'SUPPLY_COLLATERAL | WITHDRAW_COLLATERAL | BORROW => add',
    to: 'SUPPLY_COLLATERAL | WITHDRAW_COLLATERAL => add',
    harm: 'The asset that is borrowed is not judged.',
  },
  {
    id: 'D09', suite: 'door', file: door,
    from: '    if let Some(asset) = loan {\n        add(asset.clone());\n    }\n',
    to: '    let _ = loan;\n',
    harm: 'The asset of a flash loan that stays as a debt is not judged.',
    gap: 'A missing test. New collateral, new loans and old debts were tried with a bad price, the asset of a flash loan was not.',
  },
  {
    id: 'D10', suite: 'door', file: door,
    from: 'auction.lot.keys().iter().for_each(&mut add);',
    to: '',
    harm: 'The collateral that an auction brings is not judged.',
  },
  {
    id: 'D11', suite: 'door', file: door,
    from: '    if !ok {\n        return Err(Why::CannotJudge);\n    }\n',
    to: '',
    harm: 'A loan passes on an old price or on too little history.',
  },
  {
    id: 'D12', suite: 'door', file: door,
    from: '    if check.tripped {\n        return Err(Why::Abnormal);\n    }\n',
    to: '',
    harm: 'An abnormal price is reported as one that could not be judged.',
  },
  {
    id: 'D13', suite: 'door', file: door,
    from: 'if matches!(call(&c), Ok(Ok(_))) {',
    to: 'if false && matches!(call(&c), Ok(Ok(_))) {',
    harm: 'A bad price also stops people who end without debt.',
  },
  {
    id: 'D14', suite: 'door', file: door,
    from: '            .publish(e);\n',
    to: '            ;\n',
    harm: 'A refusal leaves no record on the ledger.',
  },
  {
    id: 'D15', suite: 'door', file: door,
    from: '        1 => (now, 0),',
    to: '        1 => (0, 0),',
    harm: 'What left in the hour before is forgotten, so twice the limit per hour can leave within 60 minutes.',
  },
  {
    id: 'D16', suite: 'door', file: door,
    from: '        0 => (earlier, now),\n        1 => (now, 0),\n        _ => (0, 0),',
    to: '        _ => (earlier, now),',
    harm: 'The hours never roll on, so a limit that was used up stays used up for about a day.',
  },
  {
    id: 'D17', suite: 'door', file: door,
    from: '(debt * r.d_rate + taken * r.b_rate',
    to: '(taken * r.b_rate',
    harm: 'New debt does not count against the limit per hour.',
  },
  {
    id: 'D18', suite: 'door', file: door,
    from: '(debt * r.d_rate + taken * r.b_rate',
    to: '(debt * r.d_rate',
    harm: 'Collateral taken out does not count against the limit per hour.',
  },
  {
    id: 'D19', suite: 'door', file: door,
    from: '    if after.liabilities.is_empty() {\n        return Ok(Outcome::Done);\n    }\n',
    to: '',
    harm: 'The rules for people in debt also bind those who end without one, so a liquidator who pays everything back and takes the collateral is refused.',
  },
  {
    id: 'D20', suite: 'door', file: door,
    from: 'let takes = loan.is_some() || has(&[BORROW, WITHDRAW_COLLATERAL]);',
    to: 'let takes = loan.is_some() && has(&[BORROW, WITHDRAW_COLLATERAL]);',
    harm: 'A loan or a withdrawal can hide behind an auction in the same request.',
  },
  {
    id: 'D21', suite: 'door', file: door,
    from: '        return Err(Error::FillAlone);\n    }\n',
    to: '        return Err(Error::FillAlone);\n    }\n    if has(&[FILL_LIQUIDATION, FILL_BAD_DEBT]) {\n        return Ok(Outcome::Done);\n    }\n',
    harm: 'A debt taken over from an auction does not count, so with two false sources any debt moves onto worthless collateral at once. Our first version had this hole, and our own attack found it.',
  },
  {
    id: 'D22', suite: 'door', file: door,
    from: 'if earlier + now > cap {',
    to: 'if earlier + now >= cap {',
    harm: 'A request that uses up exactly the limit is refused.',
  },
  {
    id: 'D23', suite: 'door', file: door,
    from: '        set_min(&c, &c.get_config(), Self::normal(e.clone()));\n',
    to: '',
    harm: 'Giving the pool back leaves it closed.',
  },
  {
    id: 'D24', suite: 'door', file: door,
    from: '        let _ = c.try_accept_admin();\n        e.storage().instance().set(&Key::Installed, &false);',
    to: '        let _ = c.try_accept_admin();',
    harm: 'After giving the pool back, the door still acts as if it were in charge.',
  },
  {
    id: 'D25', suite: 'door', file: door,
    from: '        let _ = c.try_accept_admin();\n',
    to: '',
    harm: 'Giving the pool back only offers the role, although the new admin signed too.',
  },
  {
    id: 'D26', suite: 'door', file: door,
    from: '            c.propose_admin(&me); // withdraws',
    to: '            // withdraws',
    harm: 'Installing again leaves an old offer open, so somebody can take over a closed pool later.',
  },
  {
    id: 'D27', suite: 'door', file: door,
    from: 'if cfg.min_collateral == CLOSED {',
    to: 'if false {',
    harm: 'A pool that is already closed can be installed, and the number to go back to is lost.',
  },
  {
    id: 'D28', suite: 'door', file: door,
    from: '        if Self::installed(e.clone()) {',
    to: '        if false && Self::installed(e.clone()) {',
    harm: 'Changing the number opens the pool for everybody.',
  },
  {
    id: 'D29', suite: 'door', file: door,
    from: '        e.storage().instance().set(&Key::Normal, &min_collateral);\n        if',
    to: '        if',
    harm: 'The new number of the owner is forgotten.',
  },
  {
    id: 'D30', suite: 'door', file: door,
    from: '    Door::owner(e.clone()).require_auth();\n',
    to: '',
    harm: 'Anybody can use the functions of the owner.',
  },
  {
    id: 'D31', suite: 'door', file: door,
    from: '        from.require_auth();\n        if spender',
    to: '        if spender',
    harm: 'The borrower signs only the call to the pool, so that signature also works outside the door.',
  },
  {
    id: 'D32', suite: 'door', file: door,
    from: '        if spender != from {\n            spender.require_auth();\n        }\n',
    to: '',
    harm: 'The payer signs only the call to the pool, so that signature also works outside the door.',
  },
  {
    id: 'D33', suite: 'door', file: door,
    from: ' || policy.refs.is_empty()',
    to: '',
    harm: 'The owner can set a rule that never lets anything pass, because the asset has no second source.',
  },
  {
    id: 'D34', suite: 'door', file: door,
    from: 'rescale(used.price, decimals, rule.feed_decimals)',
    to: 'rescale(used.price, decimals, decimals)',
    harm: 'Decimals are not converted, so a true price looks wrong.',
  },
  {
    id: 'D35', suite: 'door', file: door,
    from: '    if !Door::installed(e.clone()) {\n        return Err(Error::NotInstalled);\n    }\n',
    to: '',
    harm: 'A door that is not in charge fails without saying why.',
  },
  {
    id: 'D36', suite: 'door', file: door,
    from: 'Door::rule(e.clone(), asset.clone()).ok_or(Why::NoRule)?;',
    to: 'match Door::rule(e.clone(), asset.clone()) { Some(r) => r, None => return Ok(()) };',
    harm: 'An asset without a rule passes.',
  },
  {
    id: 'D37', suite: 'door', file: door,
    from: '    if held_bits(&after) & !bits != 0 {\n        return Err(Error::Unjudged);\n    }\n',
    to: '',
    harm: 'A borrower may end up with an asset that nobody judged.',
    gap: 'With Blend it changes nothing. Blend gives nobody a debt or collateral that the request does not name, and the door judges all of those before it opens. The line is a second lock, for a pool that behaves in another way. A test with a made-up pool now checks it.',
  },
  {
    id: 'D38', suite: 'door', file: door,
    from: ' + RATE - 1) / RATE',
    to: ') / RATE',
    harm: 'Amounts are rounded down, so each loan can count up to one smallest unit less than its shares are worth.',
  },
  {
    id: 'D39', suite: 'door', file: door,
    from: 'parts.max().unwrap_or(0)',
    to: 'parts.min().unwrap_or(0)',
    harm: 'The debt that shrank most decides, so paying back most of one small debt frees most of the collateral from the limit.',
  },
  {
    id: 'D40', suite: 'door', file: door,
    from: '    x / c + (x % c != 0) as i128',
    to: '    x / c',
    harm: 'What has to stay after a repayment is rounded down, in favour of the borrower.',
  },
  {
    id: 'D41', suite: 'door', file: door,
    from: '        _ => RATE,\n    });',
    to: '        _ => 0,\n    });',
    harm: 'A new debt beside a repaid one is overlooked, so collateral leaves uncounted.',
  },
  {
    id: 'D42', suite: 'door', file: door,
    from: 'Some(was) if now < was => mul_div_up(now, RATE, was),',
    to: 'Some(was) if now < was => now * RATE / was,',
    harm: 'The part that is still owed is rounded down, in favour of the borrower.',
  },
  {
    id: 'D43', suite: 'door', file: door,
    from: 'mul_div_up(of(&before.collateral), owed, RATE)',
    to: 'of(&before.collateral)',
    harm: 'Paying back in step no longer frees collateral from the limit.',
  },
  {
    id: 'D44', suite: 'door', file: door,
    from: 'a.checked_mul(b).unwrap()',
    to: 'a.checked_mul(b).unwrap_or(0)',
    harm: 'An amount so large that the math overflows counts as nothing.',
  },
  {
    id: 'D45', suite: 'door', file: door,
    from: 'has(&[BORROW, WITHDRAW_COLLATERAL]);',
    to: 'has(&[BORROW]);',
    harm: 'Collateral taken out beside an auction goes unseen.',
  },
  {
    id: 'D46', suite: 'door', file: door,
    from: 'let takes = loan.is_some() || has',
    to: 'let takes = has',
    harm: 'A flash loan beside an auction goes unseen.',
    gap: 'A missing test. A loan and a withdrawal beside an auction were tried, a flash loan was not.',
  },
  {
    id: 'D47', suite: 'door', file: door,
    from: '    if after.liabilities.is_empty() {\n        return Ok(Outcome::Done);\n    }\n',
    to: '    if after.liabilities.is_empty() && !requests.iter().any(|r| r.request_type == FILL_LIQUIDATION) {\n        return Ok(Outcome::Done);\n    }\n',
    harm: 'A liquidator who pays everything back and takes the collateral in the same request is refused.',
  },
  {
    id: 'D48', suite: 'door', file: door,
    from: 'if earlier + now > cap {',
    to: 'if now > cap {',
    harm: 'The limit is checked against this hour only, not together with the hour before.',
  },
  {
    id: 'D49', suite: 'door', file: door,
    from: '    if takes && has(&[FILL_LIQUIDATION, FILL_BAD_DEBT]) {',
    to: '    if takes && has(&[FILL_LIQUIDATION]) {',
    harm: 'A loan can hide behind a bad debt taken over from the insurance fund.',
  },
  {
    id: 'D50', suite: 'door', file: door,
    from: '            FILL_LIQUIDATION | FILL_BAD_DEBT => {',
    to: '            FILL_LIQUIDATION => {',
    harm: 'What a bad debt from the insurance fund brings is not judged.',
  },
  {
    id: 'D51', suite: 'door', file: door,
    from: '        if c.get_admin() != me {\n            return Err(Error::NotInstalled);\n        }\n',
    to: '',
    harm: 'If the role was offered to the owner by mistake, the door closes a pool that it has no power over. Our own attack found this one, too.',
  },
];

const SWITCH: Mutant[] = [
  {
    id: 'S01', suite: 'switch', file: theSwitch,
    from: 'set(&e, Key::Closed, closed);',
    to: 'set(&e, Key::Closed, false);',
    harm: 'The door closes and the pool stays open, so anybody can borrow straight at the pool.',
  },
  {
    id: 'S02', suite: 'switch', file: theSwitch,
    from: '    if owners == LEVEL_FROZEN {\n        via.set_status(&c.address, &LEVEL_FROZEN);\n    } else if get(e, Key::Closed) {',
    to: '    if get(e, Key::Closed) {',
    harm: 'A pool that its owners froze rests on ice, where Blend\'s own rule can open it.',
  },
  {
    id: 'S03', suite: 'switch', file: theSwitch,
    from: 'via.set_status(&c.address, &get(e, Key::Rest));',
    to: 'let _ = via.try_set_status(&c.address, &get::<u32>(e, Key::Rest));',
    harm: 'When Blend refuses to close the pool, the door leaves it open and says nothing.',
  },
  {
    id: 'S04', suite: 'switch', file: theSwitch,
    from: 'let _ = via.try_set_status(&c.address, &LEVEL_ON_ICE);',
    to: '',
    harm: 'When Blend refuses to open a frozen pool, its owners get it back frozen, and nobody can deposit.',
  },
  {
    id: 'S05', suite: 'switch', file: theSwitch,
    from: 'via.try_set_status(&c.address, &owners).is_err()',
    to: '{ via.set_status(&c.address, &owners); false }',
    harm: 'While many of those who insure the pool want to leave, its owners can\'t take it back from the door.',
  },
  {
    id: 'S06', suite: 'switch', file: theSwitch,
    from: '        c.update_status(); // Blend\'s own rule decides: active, on ice or frozen\n',
    to: '',
    harm: 'A pool whose owners leave the status to Blend\'s own rule lends nothing any more.',
  },
  {
    id: 'S07', suite: 'switch', file: theSwitch,
    from: 'if ![LEVEL_ON_ICE, LEVEL_FROZEN].contains(&pool_status) {',
    to: 'if ![0, LEVEL_ON_ICE, LEVEL_FROZEN].contains(&pool_status) {',
    harm: 'The closed pool can rest at status 0, where anybody can borrow.',
  },
  {
    id: 'S08', suite: 'switch', file: theSwitch,
    from: '        set_rest(&e, closed_status);\n',
    to: '        set(&e, Key::Rest, closed_status);\n',
    harm: 'A switch can be deployed with any status for the closed pool, also an open one.',
  },
  {
    id: 'S09', suite: 'switch', file: theSwitch,
    from: '    pub fn hand_over(e: Env, door: Address, live_until_ledger: u32) -> Result<(), Error> {\n        require_admin(&e);\n',
    to: '    pub fn hand_over(e: Env, door: Address, live_until_ledger: u32) -> Result<(), Error> {\n',
    harm: 'Anybody can replace the offer that the owners made.',
  },
  {
    id: 'S10', suite: 'switch', file: theSwitch,
    from: 'if theirs != owner || ![Some(owner.clone()), Some(me.clone())].contains(&now) {',
    to: 'if theirs != owner {',
    harm: 'Owners who sign the hand-over at somebody else\'s switch lose their status admin.',
  },
  {
    id: 'S11', suite: 'switch', file: theSwitch,
    from: 's @ (0 | LEVEL_ON_ICE | LEVEL_FROZEN) => s,',
    to: 's @ (0 | LEVEL_ON_ICE) => s,',
    harm: 'A pool that its owners froze opens with the first request through the door.',
  },
  {
    id: 'S12', suite: 'switch', file: theSwitch,
    from: 'SETUP => LEVEL_FROZEN,',
    to: 'SETUP => 0,',
    harm: 'The first request through the door opens a pool that its owners never opened.',
  },
  {
    id: 'S13', suite: 'switch', file: theSwitch,
    from: '            _ => LEVEL_UNSTABLE,',
    to: '            _ => 0,',
    harm: 'A pool that Blend\'s own rule governs is held open from now on.',
  },
  {
    id: 'S14', suite: 'switch', file: theSwitch,
    from: '        set(&e, Key::Owner, owner);\n        set(&e, Key::Status, status);',
    to: '        set(&e, Key::Status, status);',
    harm: 'When a successor hands the pool to a door, the former owners stay in command of it.',
  },
  {
    id: 'S15', suite: 'switch', file: theSwitch,
    from: '    pub fn return_status_admin(e: Env, to: Address, live_until_ledger: u32) {\n        require_admin(&e);\n',
    to: '    pub fn return_status_admin(e: Env, to: Address, live_until_ledger: u32) {\n',
    harm: 'Anybody can take the status admin, and with it the pool.',
  },
  {
    id: 'S16', suite: 'switch', file: theSwitch,
    from: 'if door == Some(admin.clone()) {',
    to: 'if door.is_some() {',
    harm: 'Former owners can still choose where the pool rests, until the successor\'s door is in charge.',
  },
  {
    id: 'S17', suite: 'switch', file: theSwitch,
    from: '    if door == Some(admin.clone()) {\n        get(e, Key::Owner)\n    } else {\n        admin\n    }\n',
    to: '    let _ = door;\n    admin\n',
    harm: 'While the door is in charge, the owners can\'t choose where the pool rests.',
  },
  {
    id: 'S18', suite: 'switch', file: theSwitch,
    from: '        owner(&e).require_auth();\n        set_rest(&e, pool_status);',
    to: '        set_rest(&e, pool_status);',
    harm: 'Anybody can choose where the pool rests.',
  },
  {
    id: 'S19', suite: 'switch', file: theSwitch,
    from: '        set_rest(&e, pool_status);\n        if get(&e, Key::Closed) {\n            settle(&e);\n        }\n',
    to: '        set_rest(&e, pool_status);\n',
    harm: 'The owners\' choice where the pool rests counts only from the next request on.',
  },
  {
    id: 'S20', suite: 'switch', file: theSwitch,
    from: '        if !get::<bool>(&e, Key::Closed) {\n            return Err(Error::NotClosed);\n        }\n',
    to: '',
    harm: 'A call of `close` says that it worked, although no door is in charge and nothing is closed.',
  },
  {
    id: 'S21', suite: 'switch', file: theSwitch,
    from: '            return Err(Error::NotClosed);\n        }\n        settle(&e);\n',
    to: '            return Err(Error::NotClosed);\n        }\n',
    harm: 'After Blend\'s own rule opened the pool, nobody can close it with a call.',
  },
  {
    id: 'S22', suite: 'switch', file: theSwitch,
    from: '    pub fn propose_admin(e: Env, new_admin: Address) {\n        require_admin(&e);\n',
    to: '    pub fn propose_admin(e: Env, new_admin: Address) {\n',
    harm: 'Anybody can offer the role to themselves and take the pool.',
  },
  {
    id: 'S23', suite: 'switch', file: theSwitch,
    from: '        offer.require_auth();\n',
    to: '',
    harm: 'The role moves to somebody who has not agreed.',
  },
  {
    id: 'S24', suite: 'switch', file: theSwitch,
    from: '        if c.get_owner() != Some(me.clone()) {\n            return Err(Error::NotReady);\n        }\n',
    to: '',
    harm: 'A door can close a pool whose status admin it didn\'t get, and never open it again.',
  },
  {
    id: 'S25', suite: 'switch', file: theSwitch,
    from: '        c.transfer_ownership(if home { &owner } else { &me }, &e.ledger().sequence());\n        if home {\n',
    to: '        if home {\n            c.transfer_ownership(&owner, &e.ledger().sequence());\n',
    harm: 'Somebody who was offered the status admin before the door came can take it afterwards.',
  },
  {
    id: 'S26', suite: 'switch', file: theSwitch,
    from: 'if home { &owner } else { &me }',
    to: '&me',
    harm: 'The owners get the role back, but not the status admin.',
  },
  {
    id: 'S27', suite: 'switch', file: theSwitch,
    from: '    ) -> Result<(), Error> {\n        require_admin(&e);\n        let cfg = pool_client(&e).get_config();',
    to: '    ) -> Result<(), Error> {\n        let cfg = pool_client(&e).get_config();',
    harm: 'Anybody can open the pool with one call.',
  },
  {
    id: 'S28', suite: 'switch', file: theSwitch,
    from: 'if !same || !(closed || min_collateral == cfg.min_collateral) {',
    to: 'if !(closed || min_collateral == cfg.min_collateral) {',
    harm: 'A change of another pool setting is reported as done, and nothing happened.',
  },
  {
    id: 'S29', suite: 'switch', file: theSwitch,
    from: 'if !same || !(closed || min_collateral == cfg.min_collateral) {',
    to: 'if !same {',
    harm: 'Any other number opens the pool, also one that is meant to keep it closed.',
  },
  {
    id: 'S30', suite: 'switch', file: theSwitch,
    from: '    pub fn set_status(e: Env, pool_status: u32) {\n        require_admin(&e);\n',
    to: '    pub fn set_status(e: Env, pool_status: u32) {\n',
    harm: 'Anybody can stop the pool, or lift a stop by its owners.',
  },
  {
    id: 'S31', suite: 'switch', file: theSwitch,
    from: '        set(&e, Key::Status, pool_status);\n        settle(&e);',
    to: '        settle(&e);',
    harm: 'A stop by the owners ends at once.',
  },
  {
    id: 'S32', suite: 'switch', file: theSwitch,
    from: '        set(&e, Key::Status, pool_status);\n        settle(&e);',
    to: '        set(&e, Key::Status, pool_status);',
    harm: 'When the owners end their stop, the pool stands open until the next request.',
  },
  {
    id: 'S33', suite: 'switch', file: theSwitch,
    from: '        requests: Vec<pool::Request>,\n    ) -> pool::Positions {\n        require_admin(&e);\n        let closed: bool',
    to: '        requests: Vec<pool::Request>,\n    ) -> pool::Positions {\n        let closed: bool',
    harm: 'Anybody can send requests past the door.',
  },
  {
    id: 'S34', suite: 'switch', file: theSwitch,
    from: 'const BRINGS: [u32; 4] = [0, 2, 5, 9];',
    to: 'const BRINGS: [u32; 5] = [0, 2, 4, 5, 9];',
    harm: 'A loan counts as something that is brought in, so it passes at a false price.',
  },
  {
    id: 'S35', suite: 'switch', file: theSwitch,
    from: 'const BRINGS: [u32; 4] = [0, 2, 5, 9];',
    to: 'const BRINGS: [u32; 3] = [0, 2, 5];',
    harm: 'Somebody whose loan is being liquidated can\'t save it while a price is refused.',
  },
  {
    id: 'S36', suite: 'switch', file: theSwitch,
    from: 'const BRINGS: [u32; 4] = [0, 2, 5, 9];',
    to: 'const BRINGS: [u32; 3] = [2, 5, 9];',
    harm: 'While a price is refused, lenders can\'t add money to a frozen pool.',
  },
  {
    id: 'S37', suite: 'switch', file: theSwitch,
    from: '.all(|r| BRINGS.contains(&r.request_type))',
    to: '.any(|r| BRINGS.contains(&r.request_type))',
    harm: 'A loan at a false price passes if it comes with a deposit.',
  },
  {
    id: 'S38', suite: 'switch', file: theSwitch,
    from: '        if closed {\n            set(&e, Key::Closed, !brings);\n            settle(&e);\n        }\n',
    to: '        if closed && brings {\n            set(&e, Key::Closed, false);\n            settle(&e);\n        }\n',
    harm: 'After Blend\'s own rule opened the pool, the door pays a loan at a false price.',
  },
  {
    id: 'S39', suite: 'switch', file: theSwitch,
    from: '        if closed && brings {\n            set(&e, Key::Closed, true);\n            settle(&e);\n        }\n',
    to: '',
    harm: 'After a deposit at a refused price the pool stays open for everybody.',
  },
  {
    id: 'S40', suite: 'switch', file: theSwitch,
    from: '        requests: Vec<pool::Request>,\n    ) -> pool::Positions {\n        require_admin(&e);\n        if get(&e, Key::Closed) {',
    to: '        requests: Vec<pool::Request>,\n    ) -> pool::Positions {\n        if get(&e, Key::Closed) {',
    harm: 'Anybody can ask for a flash loan past the door.',
  },
  {
    id: 'S41', suite: 'switch', file: theSwitch,
    from: '        if get(&e, Key::Closed) {\n            settle(&e);\n        }\n        pool_client',
    to: '        pool_client',
    harm: 'After Blend\'s own rule opened the pool, the door pays a flash loan at a false price.',
  },
  {
    id: 'S42', suite: 'switch', file: theSwitch,
    from: '        _metadata: pool::ReserveConfig,\n    ) -> Result<(), Error> {\n        Err(Error::StatusOnly)',
    to: '        _metadata: pool::ReserveConfig,\n    ) -> Result<(), Error> {\n        Ok(())',
    harm: 'A change that a status admin can\'t make is reported as done.',
  },
  {
    id: 'S43', suite: 'switch', file: theSwitch,
    from: 'if theirs != owner || ![Some(owner.clone()), Some(me.clone())].contains(&now) {',
    to: 'if ![Some(owner.clone()), Some(me.clone())].contains(&now) {',
    harm: 'Owners who name somebody else\'s door by mistake give their pool away.',
  },
  {
    id: 'S44', suite: 'switch', file: theSwitch,
    from: 'if door == Some(admin.clone()) {',
    to: 'if get(e, Key::Closed) {',
    harm: 'If the old door gives the pool straight to a successor\'s door, the former owners can still choose where it rests.',
  },
];

export const MUTANTS: Mutant[] = [...CORE, ...GUARDIAN, ...POLICY, ...DOOR, ...SWITCH];
