//! The loss ceiling: what may leave per hour, whatever the prices say.

use super::*;
use firebreak_fixtures::{has_price_contract, Backstop, PoolBackstopData};
use proptest::prelude::*;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    symbol_short,
    token::StellarAssetClient,
};

/// Sets a ceiling of `tokens` for every asset.
pub fn cap(t: &T, tokens: i128) {
    for asset in t.assets() {
        t.door.set_rule(asset, &(tokens * UNIT), &100);
    }
}

/// Fresh, normal prices at the start of the next clock hour.
fn next_hour(t: &T) {
    let hour = |t: &T| t.w.e.ledger().timestamp() / 3600;
    let now = hour(t);
    while hour(t) == now {
        t.round(ONE);
    }
}

#[test]
fn new_debt_is_capped_for_the_whole_pool() {
    let t = setup();
    let usdc = &t.w.usdc;
    cap(&t, 100);
    next_hour(&t);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 60)]), DONE);
    let used = t.door.used(usdc);
    assert!((60 * UNIT..=60 * UNIT + 2).contains(&used)); // Blend rounds debt up
    let before = t.holds(&t.user);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 41)]), over_ceiling());
    assert_eq!((t.holds(&t.user), t.min()), (before, CLOSED));
    // Another account shares the same ceiling, another asset doesn't.
    let start = [(SUPPLY_COLLATERAL, &t.w.xlm, 1_000), (BORROW, usdc, 41)];
    assert_eq!(t.through(&t.spare, &start), over_ceiling());
    let start = [(SUPPLY_COLLATERAL, &t.w.xlm, 1_000), (BORROW, usdc, 39)];
    assert_eq!(t.through(&t.spare, &start), DONE);
    let other = [(BORROW, &t.w.xlm, 50)];
    assert_eq!(t.through(&t.spare, &other), DONE);
    // The hour after still counts it in full. The one after that doesn't.
    next_hour(&t);
    assert_eq!(t.door.used(usdc) / UNIT, 99);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 2)]), over_ceiling());
    next_hour(&t);
    assert_eq!(t.door.used(usdc), 0);
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 99)]), DONE);
}

#[test]
fn the_ceiling_itself_is_allowed() {
    let t = setup();
    cap(&t, 100);
    // USTRY has no debt, so its shares are worth exactly one token.
    let out = |n| t.through(&t.user, &[(WITHDRAW_COLLATERAL, &t.w.ustry, n)]);
    assert_eq!(out(101), over_ceiling());
    assert_eq!(out(100), DONE);
    assert_eq!(t.door.used(&t.w.ustry), 100 * UNIT);
    assert_eq!(out(1), over_ceiling());
}

/// People without debt take their own money. It is never counted or stopped.
#[test]
fn leaving_without_debt_is_not_counted() {
    let t = setup();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    cap(&t, 1);
    let bring = [(SUPPLY_COLLATERAL, ustry, 500)];
    assert_eq!(t.through(&t.spare, &bring), DONE);
    let out = [(WITHDRAW_COLLATERAL, ustry, 500)];
    assert_eq!(t.through(&t.spare, &out), DONE);
    let leave = [(REPAY, usdc, 200), (WITHDRAW_COLLATERAL, ustry, 2_000)];
    assert_eq!(t.through(&t.user, &leave), DONE);
    assert_eq!((t.door.used(usdc), t.door.used(ustry)), (0, 0));
}

/// Only the balance of a list counts, so a loan repaid at once can't use up the
/// ceiling for others. What comes back as something else doesn't lower it.
#[test]
fn the_balance_of_a_list_counts() {
    let t = setup();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    cap(&t, 100);
    let there_and_back = [(BORROW, usdc, 300), (REPAY, usdc, 299)];
    assert_eq!(t.through(&t.user, &there_and_back), DONE);
    assert!(t.door.used(usdc) <= UNIT + 2);
    t.approve(&t.user);
    let flash = t.flash(&t.user, &t.w.flash_receiver, 300, 299);
    assert_eq!(flash.1, DONE);
    assert!(t.door.used(usdc) <= 2 * UNIT + 4);
    let swap = [
        (WITHDRAW_COLLATERAL, ustry, 200),
        (SUPPLY_COLLATERAL, ustry, 199),
    ];
    assert_eq!(t.through(&t.user, &swap), DONE);
    assert_eq!(t.door.used(ustry), UNIT);

    // Money put into plain supply could be taken out again without the door.
    let hidden = [(SUPPLY, usdc, 200), (BORROW, usdc, 200)];
    assert_eq!(t.through(&t.user, &hidden), over_ceiling());
    let hidden = [(WITHDRAW_COLLATERAL, ustry, 200), (SUPPLY, ustry, 200)];
    assert_eq!(t.through(&t.user, &hidden), over_ceiling());
    let flash = t.flash(&t.user, &t.w.flash_receiver, 200, 0);
    assert_eq!(flash.1, over_ceiling());
}

/// Paying back 30% of the debt frees 30% of the collateral. Taking 40% counts as 10%.
#[test]
fn collateral_beyond_the_repaid_part_counts() {
    let t = setup();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    let list = [(REPAY, usdc, 30), (WITHDRAW_COLLATERAL, ustry, 400)];
    assert_eq!(t.through(&t.user, &list), DONE);
    // Blend rounds the user's debt up by one unit, so a trace more is still owed.
    let more = t.door.used(ustry) - 100 * UNIT;
    assert!((0..100).contains(&more), "{more}");
    assert_eq!(t.door.used(usdc), 0);
}

/// Winding down in step is free at any size and under any ceiling, in one list or many.
#[test]
fn collateral_in_step_with_the_debt_is_not_counted() {
    let t = setup();
    let (usdc, ustry) = (&t.w.usdc, &t.w.ustry);
    cap(&t, 0);
    let half = [(REPAY, usdc, 50), (WITHDRAW_COLLATERAL, ustry, 499)];
    assert_eq!(t.through(&t.user, &half), DONE);
    for _ in 0..4 {
        let step = [(REPAY, usdc, 10), (WITHDRAW_COLLATERAL, ustry, 99)];
        assert_eq!(t.through(&t.user, &step), DONE);
    }
    assert_eq!((t.door.used(usdc), t.door.used(ustry)), (0, 0));
    let step = [(REPAY, usdc, 5), (WITHDRAW_COLLATERAL, ustry, 60)];
    assert_eq!(t.through(&t.user, &step), over_ceiling()); // 5 of 10, but 60 of 105
}

/// Another debt grows, or stays as it is, or there was none before: all of it counts.
#[test]
fn collateral_counts_in_full_unless_every_debt_shrinks() {
    let t = setup();
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    let bring = [(SUPPLY_COLLATERAL, xlm, 1_000)];
    t.direct(&t.spare, &bring).unwrap();
    let swap = [
        (REPAY, usdc, 90),
        (BORROW, xlm, 20),
        (WITHDRAW_COLLATERAL, ustry, 300),
    ];
    assert_eq!(t.through(&t.user, &swap), DONE);
    assert_eq!(t.door.used(ustry), 300 * UNIT);
    let other = [(REPAY, usdc, 5), (WITHDRAW_COLLATERAL, ustry, 100)];
    assert_eq!(t.through(&t.user, &other), DONE);
    assert_eq!(t.door.used(ustry), 400 * UNIT);
    let first = [(BORROW, usdc, 10), (WITHDRAW_COLLATERAL, xlm, 200)];
    let before = t.door.used(xlm);
    assert_eq!(t.through(&t.spare, &first), DONE);
    assert_eq!((t.door.used(xlm) - before) / UNIT, 200);
}

/// Too large to multiply fails, it never counts as nothing.
#[test]
#[should_panic]
fn an_overflow_fails() {
    mul_div_up(i128::MAX / RATE + 1, RATE, RATE);
}

/// Blend sends back what is repaid beyond the debt, so the size of a repayment
/// says nothing. Spare owes 1 USDC, "repays" 500 and borrows 400.
#[test]
fn an_oversized_repayment_hides_no_loan() {
    let t = setup();
    let usdc = &t.w.usdc;
    let start = [(SUPPLY_COLLATERAL, &t.w.xlm, 5_000), (BORROW, usdc, 1)];
    assert_eq!(t.through(&t.spare, &start), DONE);
    cap(&t, 100);
    let trick = [(REPAY, usdc, 500), (BORROW, usdc, 400)];
    assert_eq!(t.through(&t.spare, &trick), over_ceiling());
}

/// A ceiling of zero closes an asset to new debt and lets everybody leave.
#[test]
fn a_ceiling_of_zero() {
    let t = setup();
    cap(&t, 0);
    assert_eq!(
        t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]),
        over_ceiling()
    );
    assert_eq!(t.through(&t.user, &[(REPAY, &t.w.usdc, 1)]), DONE);
}

/// Both sources climb 0.6% a round, 78% in eight hours, and no rule on prices
/// sees anything. The attacker holds 1,000 USTRY, truly worth 1,000 dollars, and
/// borrows all it can in each round. The control has no ceiling to speak of.
#[test]
fn a_slow_climb_that_fools_both_sources_meets_the_ceiling() {
    let mut taken = [0; 2];
    for (i, limit) in [100, 1_000_000].into_iter().enumerate() {
        let t = setup();
        cap(&t, limit);
        let bring = [(SUPPLY_COLLATERAL, &t.w.ustry, 1_000)];
        t.direct(&t.spare, &bring).unwrap();
        let mut price = ONE;
        let mut loans = List::new(); // (time, tokens)
        for _ in 0..96 {
            price += price * 6 / 1_000;
            t.rounds(1, price, price);
            for step in [300, 99, 30, 3] {
                while t.through(&t.spare, &[(BORROW, &t.w.usdc, step)]) == DONE {
                    loans.push((t.w.e.ledger().timestamp(), step));
                }
            }
        }
        for (start, _) in &loans {
            let hour = loans
                .iter()
                .filter(|(at, _)| (*start..start + 3600).contains(at));
            assert!(hour.map(|(_, n)| n).sum::<i128>() <= limit);
        }
        taken[i] = loans.iter().map(|(_, n)| n).sum();
    }
    std::println!("USDC lent against 1,000 USTRY in eight hours: {taken:?}");
    assert!(taken[0] <= 500 && taken[1] > 1_000);
}

/// The case the ceiling is made for: both sources say that USTRY is worth a
/// hundred times its price. Before that, spare borrowed 594 USDC in twelve hours,
/// inside the ceiling and against real XLM, and 10 USTRY, which now look like a
/// thousand dollars. So anybody can start its liquidation, and one ledger later
/// the auction asks for all of the debt and gives nothing for it.
///
/// Attacking our own contract, we found that such a debt didn't count. All of it
/// moved onto 30 dollars of collateral at once, and spare left with everything.
#[test]
fn a_debt_taken_over_counts_like_a_loan() {
    let t = setup();
    let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
    cap(&t, 100);
    let friend = Account::new(e, 3, &t.assets(), 1_000 * UNIT);
    t.direct(&friend, &[(SUPPLY_COLLATERAL, ustry, 30)])
        .unwrap();
    let bring = [(SUPPLY_COLLATERAL, xlm, 1_000)];
    t.direct(&t.spare, &bring).unwrap();
    assert_eq!(t.through(&t.spare, &[(BORROW, ustry, 10)]), DONE);
    for _ in 0..6 {
        assert_eq!(t.through(&t.spare, &[(BORROW, usdc, 99)]), DONE);
        t.rounds(24, ONE, ONE);
    }
    let bad = 100 * ONE;
    // Eleven rounds. Behind BLNT's price contract the first call publishes two.
    t.rounds(11 - has_price_contract() as u32, bad, bad);

    let fill = |percent| t.through(&friend, &[(FILL_LIQUIDATION, &t.spare.address, percent)]);
    let (debt, collateral) = (vec![e, usdc.clone(), ustry.clone()], vec![e, xlm.clone()]);
    let mut taken = List::new(); // (clock hour, tokens)
    for _ in 0..6 {
        t.pool
            .new_auction(&0, &t.spare.address, &debt, &collateral, &100);
        e.ledger().with_mut(|l| l.sequence_number += 1);
        assert_eq!(fill(100), over_ceiling());
        // In slices it is no faster than a loan.
        let before = t.owes(&friend);
        for percent in [10, 3, 1] {
            while fill(percent) == DONE {}
        }
        let hour = e.ledger().timestamp() / 3600;
        taken.push((hour, t.owes(&friend) - before));
        t.rounds(10, bad, bad); // after 500 ledgers anybody may end what is left
        t.pool.del_auction(&0, &t.spare.address);
    }
    for (start, _) in &taken {
        let two = taken
            .iter()
            .filter(|(at, _)| (*start..start + 2).contains(at));
        assert!(two.map(|(_, n)| n).sum::<i128>() <= 100 * UNIT);
    }
    let sum: i128 = taken.iter().map(|(_, n)| n).sum();
    assert!(sum > 200 * UNIT, "{taken:?}"); // the limit is per hour, not for ever
    assert_eq!(t.min(), CLOSED);
}

/// The pool's insurance fund, with a token to pay with. Blend's code decides how much.
#[contract]
pub struct Insurance;

#[contractimpl]
impl Insurance {
    pub fn __constructor(e: Env, token: Address) {
        e.storage().instance().set(&symbol_short!("token"), &token);
    }

    pub fn backstop_token(e: Env) -> Address {
        e.storage().instance().get(&symbol_short!("token")).unwrap()
    }

    pub fn pool_data(e: Env, pool: Address) -> PoolBackstopData {
        Backstop::pool_data(e, pool)
    }

    pub fn draw(e: Env, pool: Address, amount: i128, to: Address) {
        pool.require_auth();
        let token = TokenClient::new(&e, &Self::backstop_token(e.clone()));
        token.transfer(&e.current_contract_address(), &to, &amount);
    }
}

/// The fund, and what it pays with.
pub fn insurance(t: &T) -> (Address, Address) {
    let e = &t.w.e;
    let fund = e.as_contract(&t.pool.address, || -> Address {
        let s = e.storage().instance();
        s.get(&Symbol::new(e, "Backstop")).unwrap()
    });
    // BLNT Fixed's fund is real in these tests. Its first part here is XLM.
    if fund != t.w.backstop.address {
        return (fund, t.w.xlm.clone());
    }
    let token = e.register_stellar_asset_contract_v2(t.owner.clone());
    e.register_at(&fund, Insurance, (token.address(),));
    StellarAssetClient::new(e, &token.address()).mint(&fund, &(1_000 * UNIT));
    (fund, token.address())
}

/// USTRY loses 95% for real. A liquidator pays the 50 dollars that user's collateral
/// is still worth, and the rest of the debt goes to the insurance fund, which sells
/// it. Whoever takes that debt over and keeps it needs the door, and it counts.
#[test]
fn a_bad_debt_taken_over_counts_like_a_loan() {
    let t = setup();
    let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
    let (fund, token) = &insurance(&t);
    let buyer = Account::new(e, 3, &[usdc, ustry, xlm, token], 1_000 * UNIT);
    t.direct(&buyer, &[(SUPPLY_COLLATERAL, xlm, 500)]).unwrap();
    let paid = || t.w.balance(&buyer.address, token);
    let before = paid();

    let low = ONE / 20;
    t.rounds(1, low, low);
    let (debt, collateral) = (vec![e, usdc.clone()], vec![e, ustry.clone()]);
    t.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &100);
    t.rounds(5, low, low); // by now the auction asks for half of the debt
    let whole = [
        (FILL_LIQUIDATION, &t.user.address, 100),
        (REPAY, usdc, 60),
        (WITHDRAW_COLLATERAL, ustry, 2_000),
    ];
    t.direct(&t.spare, &whole).unwrap();
    assert_eq!(t.holds(&t.user), (0, 0));

    t.pool
        .new_auction(&1, fund, &debt, &vec![e, token.clone()], &100);
    e.ledger().with_mut(|l| l.sequence_number += 101);
    cap(&t, 20);
    let take = |percent| (FILL_BAD_DEBT, fund, percent);
    assert_eq!(t.direct(&buyer, &[take(40)]), Err(Some(MIN_COLLATERAL)));
    let beside = t.through(&buyer, &[take(40), (WITHDRAW_COLLATERAL, xlm, 1)]);
    assert_eq!(beside, Err(Some(Error::FillAlone as u32)));
    assert_eq!(t.through(&buyer, &[take(100)]), over_ceiling());
    assert_eq!(t.through(&buyer, &[take(40)]), DONE);
    let used = t.door.used(usdc);
    assert_eq!((used, used / UNIT), (t.owes(&buyer), 19)); // 40% of 49.5
    assert!(paid() > before);
    assert_eq!(t.through(&buyer, &[take(10)]), over_ceiling());
    assert_eq!(t.min(), CLOSED);
}

/// Borrows through the door and leaves at the pool, all in one call.
#[contract]
pub struct Blocker;

#[contractimpl]
impl Blocker {
    pub fn run(
        e: Env,
        door: Address,
        pool: Address,
        enter: Vec<pool::Request>,
        leave: Vec<pool::Request>,
    ) {
        let me = e.current_contract_address();
        // What the pool may take from this contract: the first request of each list.
        let pay = |list: &Vec<pool::Request>| {
            let first = list.first_unchecked();
            let context = ContractContext {
                contract: first.address,
                fn_name: symbol_short!("transfer"),
                args: (&me, &pool, first.amount).into_val(&e),
            };
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context,
                sub_invocations: vec![&e],
            })
        };
        let context = ContractContext {
            contract: pool.clone(),
            fn_name: symbol_short!("submit"),
            args: (&me, &me, &me, &enter).into_val(&e),
        };
        let submit = InvokerContractAuthEntry::Contract(SubContractInvocation {
            context,
            sub_invocations: vec![&e, pay(&enter)],
        });
        e.authorize_as_current_contract(vec![&e, submit]);
        let outcome = DoorClient::new(&e, &door).submit(&me, &me, &me, &enter);
        assert_eq!(outcome, Outcome::Done);
        e.authorize_as_current_contract(vec![&e, pay(&leave)]);
        pool::Client::new(&e, &pool).submit(&me, &me, &me, &leave);
    }
}

/// Anybody can use the ceiling up on purpose. In one transaction no interest
/// falls due and the collateral comes back, so it costs one unit of rounding and
/// the fees. The way out is the owner's: a higher ceiling counts at once.
#[test]
fn a_blocker_pays_almost_nothing_and_the_owner_can_end_it() {
    let t = setup();
    let (e, usdc, xlm) = (&t.w.e, &t.w.usdc, &t.w.xlm);
    cap(&t, 100);
    next_hour(&t);
    let id = e.register(Blocker, ());
    let money = |token| TokenClient::new(e, token).balance(&id);
    StellarAssetClient::new(e, usdc).mint(&id, &UNIT);
    StellarAssetClient::new(e, xlm).mint(&id, &(200 * UNIT));
    let enter = t.requests(&[(SUPPLY_COLLATERAL, xlm, 200), (BORROW, usdc, 99)]);
    let leave = t.requests(&[(REPAY, usdc, 100), (WITHDRAW_COLLATERAL, xlm, 200)]);
    e.set_auths(&[]);
    BlockerClient::new(e, &id).run(&t.door.address, &t.pool.address, &enter, &leave);
    let fee = e.cost_estimate().fee().total;
    std::println!("fees for blocking the ceiling once: about {fee} stroops");
    e.mock_all_auths();
    assert!(money(xlm) == 200 * UNIT && UNIT - money(usdc) <= 1);

    // Nothing is owed any more, and nobody else gets a loan for one to two hours.
    let loan = [(BORROW, usdc, 2)];
    assert_eq!(t.through(&t.user, &loan), over_ceiling());
    next_hour(&t);
    assert_eq!(t.through(&t.user, &loan), over_ceiling());
    t.door.set_rule(usdc, &(200 * UNIT), &100);
    assert_eq!(t.through(&t.user, &loan), DONE);
}

/// Debts or collaterals in shares, by reserve. Small ones and very large ones.
fn some() -> impl Strategy<Value = List<i128>> {
    let n = prop_oneof![0..20i128, 0..10_000_000i128, 0..10_000_000_000_000_000i128];
    prop::collection::vec(n, 3)
}

/// How Blend keeps them: what is zero has no entry.
fn position(e: &Env, debts: &[i128], collateral: &[i128]) -> pool::Positions {
    let map = |shares: &[i128]| {
        let mut m = Map::new(e);
        for (i, n) in (0u32..).zip(shares).filter(|(_, n)| **n > 0) {
            m.set(i, *n);
        }
        m
    };
    pool::Positions {
        liabilities: map(debts),
        collateral: map(collateral),
        supply: Map::new(e),
    }
}

/// What counts of the step from one position to the next: debts, then collaterals.
fn counts(e: &Env, before: [&[i128]; 2], after: [&[i128]; 2]) -> (List<i128>, List<i128>) {
    let [before, after] = [before, after].map(|[d, c]| position(e, d, c));
    let owed = still_owed(&before.liabilities, &after.liabilities);
    (0..3).map(|i| counted(&before, &after, owed, i)).unzip()
}

fn worth(shares: &[i128], prices: &[i128]) -> i128 {
    shares.iter().zip(prices).map(|(n, p)| n * p).sum()
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(ProptestConfig::default().cases.max(4_000)))]

    /// Any step from any position, at any prices, true or false. Without the part
    /// that counts, the user is covered at least as well as before. So what the
    /// collateral lacks to pay the debt never grows by more than what counts.
    #[test]
    fn what_is_not_counted_never_leaves_a_debt_worse_covered(
        debts in some(),
        collateral in some(),
        // What is left of each, in thousandths. Above 1,000 it grew.
        kept in prop::collection::vec(prop_oneof![0..1_100i128, Just(1_000), Just(300)], 6),
        new in prop::collection::vec(prop_oneof![9 => Just(0), 1 => 0..1_000i128], 6),
        prices in prop::collection::vec(prop_oneof![Just(0), 1..100i128], 6),
    ) {
        let e = Env::default();
        let left = |n: &[i128], at: usize| -> List<i128> {
            (0..3).map(|i| n[i] * kept[at + i] / 1_000 + new[at + i]).collect()
        };
        let (debts2, collateral2) = (left(&debts, 0), left(&collateral, 3));
        let (lent, taken) = counts(&e, [&debts, &collateral], [&debts2, &collateral2]);
        let (owed, held) = (worth(&debts, &prices[..3]), worth(&collateral, &prices[3..]));
        let (owed2, held2) = (worth(&debts2, &prices[..3]), worth(&collateral2, &prices[3..]));
        let (lent, taken) = (worth(&lent, &prices[..3]), worth(&taken, &prices[3..]));
        prop_assert!(held * (owed2 - lent) <= (held2 + taken) * owed);
        prop_assert!(owed2 - held2 <= (owed - held).max(0) + lent + taken);
    }

    /// However an exit is split, each step taking out all that is free: at least
    /// the exact part that is still owed of each debt stays of each collateral.
    #[test]
    fn splitting_an_exit_frees_nothing_more(
        debts in some(),
        collateral in some(),
        steps in prop::collection::vec(prop::collection::vec(0..1_000i128, 3), 1..12),
    ) {
        let e = Env::default();
        // The least that has to stay so that nothing counts.
        let stays = |debts: &[i128], next: &[i128], collateral: &[i128]| {
            counts(&e, [debts, collateral], [next, &[0; 3]]).1
        };
        let (mut now, mut held) = (debts.clone(), collateral.clone());
        for step in &steps {
            let next: List<_> = now.iter().zip(step).map(|(n, k)| n * k / 1_000).collect();
            held = stays(&now, &next, &held);
            now = next;
        }
        for (was, now) in debts.iter().zip(&now) {
            for (had, has) in collateral.iter().zip(&held) {
                prop_assert!(has * was >= had * now, "{has} of {had}, {now} of {was}");
            }
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(ProptestConfig::default().cases.max(2_000)))]

    /// No 60 minutes, wherever they start, see more than the ceiling.
    #[test]
    fn any_sixty_minutes_stay_under_the_ceiling(
        steps in proptest::collection::vec((0u64..2_400, 1i128..60), 1..120),
    ) {
        let (cap, mut at) = (100, 1_771_700_100u64);
        let mut stored = (0, 0, 0);
        let mut paid = List::new();
        for (wait, tokens) in steps {
            at += wait;
            let (earlier, now) = roll(stored, at / 3600);
            if earlier + now + tokens <= cap {
                stored = (at / 3600, earlier, now + tokens);
                paid.push((at, tokens));
            }
        }
        for (start, _) in &paid {
            let within = paid.iter().filter(|(t, _)| (*start..start + 3600).contains(t));
            prop_assert!(within.map(|(_, n)| n).sum::<i128>() <= cap);
        }
    }
}
