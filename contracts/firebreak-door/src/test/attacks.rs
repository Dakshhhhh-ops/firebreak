//! Attacks on the door, written separately from it. docs/DOOR-ATTACKS.md lists them
//! together with the attacks in the other files here. The true price of every asset
//! is one dollar, unless a test says otherwise.

use super::{ceiling::cap, *};
use firebreak_fixtures::{
    blnt, deploy_pool, has_price_contract, reserve_config, ROUND_LEDGERS, ROUND_SECS,
};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    crypto::Hash,
    symbol_short,
    testutils::storage::Temporary as _,
    token::StellarAssetClient,
    xdr,
};

/// A hundred times the true price.
const BAD: i128 = ONE * 100;

pub fn account(t: &T, seed: u8) -> Account {
    Account::new(&t.w.e, seed, &t.assets(), 1_000_000 * UNIT)
}

/// `n` rounds with these prices of USDC, USTRY and XLM, on the feed and on the
/// second source. 0 means that no price comes.
pub fn publish(t: &T, n: u32, feed: [i128; 3], second: [i128; 3]) {
    for _ in 0..n {
        t.w.e.ledger().with_mut(|l| {
            l.timestamp += ROUND_SECS;
            l.sequence_number += ROUND_LEDGERS;
        });
        let at = t.w.e.ledger().timestamp() - 20;
        for (i, asset) in t.assets().into_iter().enumerate() {
            let name = FeedAsset::Stellar(asset.clone());
            for (source, price) in [(&t.w.feed, feed[i]), (&t.second, second[i])] {
                if price > 0 {
                    source.set_price(&name, &price, &at);
                }
            }
        }
    }
}

// ---- past the ceiling, with both sources wrong

/// Three people owe 150 USDC and 3 USTRY each, against 250 XLM. Then both sources say
/// that USTRY is worth a hundred times its price, and all three are liquidated. One
/// ledger later each auction asks for the whole debt and gives next to nothing for it.
/// Three friends hold 5 USTRY each, which now look like 500 dollars.
struct Fooled {
    t: T,
    borrowers: [Account; 3],
    friends: [Account; 3],
}

fn fooled() -> Fooled {
    let t = setup();
    let (e, usdc, ustry, xlm) = (&t.w.e, &t.w.usdc, &t.w.ustry, &t.w.xlm);
    let [borrowers, friends] = [3, 6].map(|n| [n, n + 1, n + 2].map(|n| account(&t, n)));
    let loan = [
        (SUPPLY_COLLATERAL, xlm, 250),
        (BORROW, usdc, 150),
        (BORROW, ustry, 3),
    ];
    for who in &borrowers {
        assert_eq!(t.through(who, &loan), DONE);
    }
    for who in &friends {
        t.direct(who, &[(SUPPLY_COLLATERAL, ustry, 5)]).unwrap();
    }
    // Two hours: none of these loans counts any more. The lie fills the worst-price window.
    t.rounds(4, ONE, ONE);
    t.rounds(20, BAD, BAD);
    cap(&t, 100);
    let debts = vec![e, usdc.clone(), ustry.clone()];
    for who in &borrowers {
        t.pool
            .new_auction(&0, &who.address, &debts, &vec![e, xlm.clone()], &100);
    }
    e.ledger().with_mut(|l| l.sequence_number += 1);
    assert_eq!(t.assets().map(|a| t.door.used(a)), [0; 3]);
    Fooled {
        t,
        borrowers,
        friends,
    }
}

/// What `who` has at true prices: the wallet, and collateral less debt. Nobody pays
/// for a debt that is larger than its collateral, so that counts as nothing.
fn wealth(t: &T, who: &Account) -> i128 {
    let p = t.pool.get_positions(&who.address);
    let (mut wallet, mut loan) = (0, 0);
    for (i, asset) in (0..).zip(t.assets()) {
        let r = t.pool.get_reserve(asset).data;
        wallet += t.w.balance(&who.address, asset);
        loan += p.collateral.get(i).unwrap_or(0) * r.b_rate / RATE;
        loan -= p.liabilities.get(i).unwrap_or(0) * r.d_rate / RATE;
    }
    wallet + loan.max(0)
}

/// If such a debt didn't count, the three would leave with everything at once. In
/// slices, from three debts and by three people, they win no more than was counted.
#[test]
fn debts_taken_over_in_slices_share_one_ceiling() {
    let Fooled {
        t,
        borrowers,
        friends,
    } = fooled();
    let all = || borrowers.iter().chain(&friends);
    let have = || all().map(|who| wealth(&t, who)).sum::<i128>();
    let before = have();
    // One slice for each friend from each debt, until nobody gets any more.
    let took_some = |percent| {
        let mut any = false;
        for friend in &friends {
            for borrower in &borrowers {
                let slice = [(FILL_LIQUIDATION, &borrower.address, percent)];
                any |= t.through(friend, &slice) == DONE;
            }
        }
        any
    };
    for percent in [10, 1] {
        while took_some(percent) {}
    }
    let counted = t.assets().map(|a| t.door.used(a));
    let won = have() - before;
    std::println!(
        "won {}, counted {:?}",
        won / UNIT,
        counted.map(|n| n / UNIT)
    );
    assert!((98..=100).contains(&(counted[0] / UNIT))); // one slice is up to 1.5 USDC
    assert!(won > 50 * UNIT && won <= counted.iter().sum::<i128>());
}

/// Not even one made before it, because Blend sends back what is repaid beyond the
/// debt. And if somebody else pays, what stays owed still counts.
#[test]
fn a_repayment_hides_no_debt_taken_over() {
    let Fooled {
        t,
        borrowers,
        friends: [who, payer, _],
    } = fooled();
    let (usdc, xlm) = (&t.w.usdc, &t.w.xlm);
    let own = [(SUPPLY_COLLATERAL, xlm, 500), (BORROW, usdc, 5)];
    assert_eq!(t.through(&who, &own), DONE);
    let fill = (FILL_LIQUIDATION, &borrowers[0].address, 100);
    assert_eq!(t.through(&who, &[(REPAY, usdc, 400), fill]), over_ceiling());
    let list = t.requests(&[fill, (REPAY, usdc, 100)]);
    let from = &who.address;
    let r = t.door.try_submit(from, &payer.address, from, &list);
    assert_eq!(answer(r), DONE);
    let used = t.door.used(usdc);
    assert_eq!(used / UNIT, 55); // 5 + 150 - 100
    assert!((0..3).contains(&(used - t.owes(&who)))); // rounded up each time
}

/// After half a year of interest no share is worth a round number of units any more.
/// Loans of three units each still don't get lost in the rounding.
#[test]
fn many_tiny_loans_add_up() {
    let t = setup();
    let (e, user) = (&t.w.e, &t.user.address);
    e.ledger().with_mut(|l| l.timestamp += 180 * 86_400);
    t.rounds(reference::min_history() as u32 + 1, ONE, ONE);
    let before = t.owes(&t.user);
    let loan = pool::Request {
        request_type: BORROW,
        address: t.w.usdc.clone(),
        amount: 3,
    };
    let loan = vec![e, loan];
    for _ in 0..20 {
        assert_eq!(t.door.submit(user, user, user, &loan), Outcome::Done);
    }
    let owed = t.owes(&t.user) - before;
    assert!(owed >= 60 && t.door.used(&t.w.usdc) >= owed);
}

/// The count sits in storage that expires, a day after the last loan. Two hours are
/// needed. For that to be too short, ledgers would have to close every 0.4 seconds.
#[test]
fn the_count_lives_longer_than_it_is_needed() {
    let t = setup();
    assert_eq!(t.through(&t.user, &[(BORROW, &t.w.usdc, 1)]), DONE);
    let ledgers = t.w.e.as_contract(&t.door.address, || {
        let key = Key::Left(t.w.usdc.clone());
        t.w.e.storage().temporary().get_ttl(&key)
    });
    assert_eq!(ledgers * 5, 86_400);
}

// ---- wrong prices

/// Two honest sources, almost as far apart as the rule allows (6.9%), both times in
/// the borrower's favour: the collateral too dear and the debt too cheap. At true
/// prices 1,000 dollars are good for a loan of 675. Now it is more, and still covered.
/// They differ for 20 rounds, so the worst price of the window is the same one.
#[test]
fn honest_sources_that_differ_leave_no_debt_open() {
    let t = setup();
    let feed = [ONE * 932 / 1_000, ONE, ONE * 1_068 / 1_000];
    publish(&t, 20, feed, [ONE; 3]);
    let loan = |n| {
        let list = [(SUPPLY_COLLATERAL, &t.w.xlm, 1_000), (BORROW, &t.w.usdc, n)];
        t.through(&t.spare, &list)
    };
    assert_eq!(loan(774), Err(Some(INVALID_HF)));
    assert_eq!(loan(773), DONE);
}

/// A LIMIT. One second source that agrees with the feed is enough for the engine, so
/// of two the one that is easier to move decides.
#[test]
fn of_two_second_sources_the_weaker_one_decides() {
    let t = setup();
    let (pool, ustry) = (&t.pool.address, &t.w.ustry);
    let honest = deploy_feed(&t.w.e, 14);
    let mut policy = t.engine.policy(pool, ustry).unwrap();
    policy.require_ref = true; // no history, the second sources alone decide
    policy.refs.push_back(RefCfg {
        source: RefSource::Sep40(honest.address.clone(), Name::Stellar(ustry.clone())),
        max_age: 600,
    });
    t.engine.set_policy(pool, ustry, &policy);
    let ask = |second| {
        t.rounds(1, BAD, second);
        let now = t.w.e.ledger().timestamp();
        honest.set_price(&FeedAsset::Stellar(ustry.clone()), &ONE, &now);
        t.through(&t.user, &[(BORROW, &t.w.usdc, 1)])
    };
    assert_eq!(ask(ONE), refused(ustry, Why::Abnormal));
    assert_eq!(ask(BAD), DONE);
}

// ---- in the middle of a request

/// Makes a list of calls and remembers which of them worked. It gets its turn as the
/// receiver of a flash loan, as a wallet that is asked for its signature, or directly.
#[contract]
pub struct Relay;

#[contractimpl]
impl Relay {
    pub fn aim(e: Env, calls: Vec<(Address, Symbol, Vec<Val>)>) {
        e.storage().instance().set(&symbol_short!("calls"), &calls);
    }

    pub fn run(e: Env) {
        let s = e.storage().instance();
        let calls: Vec<(Address, Symbol, Vec<Val>)> = s.get(&symbol_short!("calls")).unwrap();
        let mut worked = Vec::<u32>::new(&e);
        for (i, (to, name, args)) in (0u32..).zip(calls) {
            let r = e.try_invoke_contract::<Val, soroban_sdk::Error>(&to, &name, args);
            if matches!(r, Ok(Ok(_))) {
                worked.push_back(i);
            }
        }
        s.set(&symbol_short!("worked"), &worked);
    }

    /// Their places in the list.
    pub fn worked(e: Env) -> Vec<u32> {
        e.storage()
            .instance()
            .get(&symbol_short!("worked"))
            .unwrap()
    }

    pub fn exec_op(e: Env, _caller: Address, _token: Address, _amount: i128, _fee: i128) {
        Self::run(e);
    }

    // The same in the place of a token, and of the price feed.

    pub fn balance(e: Env, id: Address) -> i128 {
        e.storage().instance().get(&id).unwrap_or(0)
    }

    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        for (who, change) in [(from, -amount), (to, amount)] {
            let held = Self::balance(e.clone(), who.clone());
            e.storage().instance().set(&who, &(held + change));
        }
        Self::run(e);
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let now = e.ledger().timestamp();
        Self::price(e, asset, now)
    }

    /// BLNT's price contract asks for this one, round by round.
    pub fn price(e: Env, _asset: Asset, timestamp: u64) -> Option<PriceData> {
        Self::run(e);
        let price = ONE;
        Some(PriceData { price, timestamp })
    }

    pub fn last_timestamp(e: Env) -> u64 {
        e.ledger().timestamp()
    }

    pub fn decimals(_e: Env) -> u32 {
        14
    }
}

#[contractimpl]
impl CustomAccountInterface for Relay {
    type Signature = Val;
    type Error = soroban_sdk::Error;

    fn __check_auth(
        e: Env,
        _payload: Hash<32>,
        _signature: Val,
        _contexts: Vec<Context>,
    ) -> Result<(), soroban_sdk::Error> {
        Relay::run(e);
        Ok(())
    }
}

type Calls<'a> = List<(&'a Address, &'static str, Vec<Val>)>;

/// A relay with 1,000 XLM of collateral, a deposit of 10 USDC and a debt of 1 USDC.
fn relay(t: &T) -> RelayClient<'static> {
    let e = &t.w.e;
    let id = e.register(Relay, ());
    for asset in t.assets() {
        StellarAssetClient::new(e, asset).mint(&id, &(2_000 * UNIT));
    }
    e.mock_all_auths_allowing_non_root_auth();
    let own = [
        (SUPPLY_COLLATERAL, &t.w.xlm, 1_000),
        (SUPPLY, &t.w.usdc, 10),
        (BORROW, &t.w.usdc, 1),
    ];
    let r = t.door.submit(&id, &id, &id, &t.requests(&own));
    assert_eq!(r, Outcome::Done);
    e.mock_all_auths();
    RelayClient::new(e, &id)
}

/// Gives the relay its list, lets it have its turn in `go`, and answers which worked.
fn worked(t: &T, relay: &RelayClient, calls: &Calls, go: impl FnOnce()) -> List<usize> {
    let mut list = Vec::new(&t.w.e);
    for (to, name, args) in calls {
        list.push_back(((*to).clone(), Symbol::new(&t.w.e, name), args.clone()));
    }
    relay.aim(&list);
    go();
    relay.worked().iter().map(|i| i as usize).collect()
}

/// Whatever somebody could want from the pool, the door, the engine and the feed. The
/// first five need no price: a question, housekeeping, and money that is no collateral.
fn wishes<'a>(t: &'a T, me: &Address) -> Calls<'a> {
    let e = &t.w.e;
    let (pool, door) = (&t.pool.address, &t.door.address);
    let (engine, feed) = (&t.engine.address, &t.w.feed.address);
    let (usdc, ustry, xlm, user) = (&t.w.usdc, &t.w.ustry, &t.w.xlm, &t.user.address);
    let ask =
        |kind, asset| -> Vec<Val> { (me, me, me, t.requests(&[(kind, asset, 1)])).into_val(e) };
    let loan = pool::FlashLoan {
        amount: UNIT,
        asset: usdc.clone(),
        contract: t.w.flash_receiver.clone(),
    };
    let flash: Vec<Val> = (me, loan, Vec::<pool::Request>::new(e)).into_val(e);
    let auction = (
        0u32,
        user,
        vec![e, usdc.clone()],
        vec![e, ustry.clone()],
        50u32,
    );
    let open = (1_000_000u32, 4u32, 0i128);
    let price = (
        FeedAsset::Stellar(usdc.clone()),
        BAD,
        e.ledger().timestamp(),
    );
    std::vec![
        (engine, "check", (pool, usdc).into_val(e)),
        (pool, "get_config", ().into_val(e)),
        (pool, "gulp", (usdc,).into_val(e)),
        (pool, "update_status", ().into_val(e)),
        (pool, "submit", ask(WITHDRAW, usdc)),
        (pool, "submit", ask(BORROW, usdc)),
        (pool, "submit", ask(WITHDRAW_COLLATERAL, xlm)),
        (pool, "submit_with_allowance", ask(BORROW, usdc)),
        (pool, "flash_loan", flash.clone()),
        (pool, "update_pool", open.into_val(e)),
        (pool, "set_status", (0u32,).into_val(e)),
        (pool, "propose_admin", (me,).into_val(e)),
        (pool, "accept_admin", ().into_val(e)),
        (pool, "new_auction", auction.into_val(e)),
        (pool, "bad_debt", (user,).into_val(e)),
        (door, "submit", ask(BORROW, usdc)),
        (door, "flash_loan", flash),
        (door, "install", ().into_val(e)),
        (door, "give_back", (me,).into_val(e)),
        (door, "set_rule", (usdc, CAP, 100u32).into_val(e)),
        (door, "update_pool", open.into_val(e)),
        (door, "used", (usdc,).into_val(e)),
        (engine, "trigger", (pool, usdc).into_val(e)),
        (engine, "remove_policy", (pool, usdc).into_val(e)),
        (feed, "set_price", price.into_val(e)),
        (feed, "stage", (true,).into_val(e)),
    ]
}

/// While the receiver of a flash loan runs, the pool's number is the normal one. It
/// tries everything, and all it can do is ask the engine for a price.
#[test]
fn nothing_can_be_called_in_the_middle_of_a_flash_loan() {
    let t = setup();
    let relay = relay(&t);
    let worked = worked(&t, &relay, &wishes(&t, &relay.address), || {
        assert_eq!(t.flash(&t.user, &relay.address, 50, 0).1, DONE);
    });
    assert_eq!(worked, [0]);
    assert_eq!((t.min(), t.door.used(&t.w.usdc) / UNIT), (CLOSED, 51));
}

/// A list that only brings something opens the pool at any price. Until it is closed again,
/// the pool asks for prices and moves tokens. Here one of these two has code of its own, and
/// sends a wallet that could borrow. That finds as little as during a flash loan.
#[test]
fn a_token_or_a_feed_with_its_own_code_gets_no_further() {
    for token in [true, false] {
        let t = liquidated(ONE, ONE);
        let (e, user, xlm) = (&t.w.e, &t.user.address, &t.w.xlm);
        let wallet = relay(&t);
        let calls = wishes(&t, &wallet.address);
        let foreign = if token { xlm } else { &t.w.feed.address };
        let (pool, held) = (&t.pool.address, t.w.balance(&t.pool.address, xlm));
        e.register_at(foreign, Relay, ());
        // BLNT's pool stops if it holds less than its books say.
        e.as_contract(foreign, || e.storage().instance().set(pool, &held));
        let foreign = RelayClient::new(e, foreign);
        let go = (wallet.address.clone(), symbol_short!("run"), Vec::new(e));
        foreign.aim(&vec![e, go]);
        let list = [(SUPPLY_COLLATERAL, xlm, 5), (DELETE_AUCTION, user, 0)];
        let before = t.pool.get_positions(&wallet.address);
        let worked = worked(&t, &wallet, &calls, || {
            assert_eq!(t.through(&t.user, &list), DONE);
        });
        assert_eq!((foreign.worked(), worked), (vec![e, 0], std::vec![0]));
        assert_eq!(t.pool.get_positions(&wallet.address), before);
        assert_eq!(t.min(), CLOSED);
    }
}

/// A wallet that is a contract gets its turn when the door asks for the signature.
/// That is before the door has read or opened anything. A second signature for the
/// pool's own `submit` doesn't help: the pool only takes the one inside the door's. The
/// same with an empty list, which needs no price.
#[test]
fn a_wallet_contract_finds_the_pool_closed_while_it_signs() {
    let t = setup();
    let (e, usdc) = (&t.w.e, &t.w.usdc);
    let relay = relay(&t);
    let me = &relay.address;
    for (price, list) in [(ONE, std::vec![(BORROW, usdc, 7)]), (BAD, List::new())] {
        e.mock_all_auths();
        t.round(price);
        let list = t.requests(&list);
        let args: Vec<Val> = (me, me, me, &list).into_val(e);
        let inner = [MockAuthInvoke {
            contract: &t.pool.address,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes: &[],
        }];
        let outer = |sub_invokes| MockAuthInvoke {
            contract: &t.door.address,
            fn_name: "submit",
            args: args.clone(),
            sub_invokes,
        };
        let sign = |call: &MockAuthInvoke, nonce| xdr::SorobanAuthorizationEntry {
            credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
                address: me.into(),
                nonce: nonce + price as i64,
                signature_expiration_ledger: e.ledger().sequence() + 100,
                signature: xdr::ScVal::Void,
            }),
            root_invocation: call.into(),
        };
        let worked = worked(&t, &relay, &wishes(&t, me), || {
            e.set_auths(&[sign(&outer(&[]), 1), sign(&inner[0], 2)]);
            assert!(t.door.try_submit(me, me, me, &list).is_err());
            e.set_auths(&[sign(&outer(&inner), 3)]);
            assert_eq!(answer(t.door.try_submit(me, me, me, &list)), DONE);
        });
        assert_eq!(worked, [0, 1, 2, 3, 4]);
        assert_eq!((t.min(), t.door.used(usdc) / UNIT), (CLOSED, 8));
    }
}

/// One transaction: the door fails or refuses in eight ways, each time the error is
/// caught, and each time the pool is asked right after it.
#[test]
fn a_failure_that_is_caught_leaves_the_door_closed() {
    let t = setup();
    let e = &t.w.e;
    cap(&t, 100);
    let relay = relay(&t);
    let me = &relay.address;
    let (pool, door) = (&t.pool.address, &t.door.address);
    let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
    let ask =
        |kind, asset, n| -> Vec<Val> { (me, me, me, t.requests(&[(kind, asset, n)])).into_val(e) };
    let flash = |contract: &Address, amount| -> Vec<Val> {
        let loan = pool::FlashLoan {
            amount,
            asset: usdc.clone(),
            contract: contract.clone(),
        };
        (me, loan, Vec::<pool::Request>::new(e)).into_val(e)
    };
    t.round(BAD);
    let mut calls = List::new();
    for call in [
        (door, "submit", ask(BORROW, ustry, 1)), // refused, which is no error
        (door, "submit", ask(BORROW, usdc, 101)), // over the ceiling
        (door, "submit", ask(WITHDRAW_COLLATERAL, xlm, 101)),
        (door, "submit", ask(BORROW, usdc, 900)), // the pool says no
        (door, "submit", ask(10, usdc, 1)),       // no such kind of request
        (door, "flash_loan", flash(&t.engine.address, UNIT)), // can't receive one
        (door, "flash_loan", flash(&t.w.flash_receiver, -UNIT)),
        (door, "flash_loan", flash(&t.w.flash_receiver, 0)),
        (door, "submit", ask(BORROW, usdc, 1)), // nothing wrong with this one
    ] {
        calls.extend([call, (pool, "submit", ask(BORROW, usdc, 1))]);
    }
    // At the larger pool code of BLNT V3, eighteen calls at once take 2% more memory than
    // a transaction on mainnet may.
    e.cost_estimate().disable_resource_limits();
    let worked = worked(&t, &relay, &calls, || {
        e.mock_all_auths_allowing_non_root_auth();
        relay.run();
        e.mock_all_auths();
    });
    assert_eq!(worked, [0, 16]);
    assert_eq!((t.min(), t.door.used(usdc) / UNIT), (CLOSED, 2));
}

/// A LIMIT. Using up the ceiling takes no money of one's own: another pool lends the
/// collateral for the length of the transaction. It costs a unit of rounding, and fees.
#[test]
fn a_blocker_can_borrow_the_collateral() {
    let t = setup();
    let (e, usdc, xlm) = (&t.w.e, &t.w.usdc, &t.w.xlm);
    cap(&t, 100);
    // Another pool with the same feed and XLM to lend.
    let (fund, blnd) = (&t.w.backstop.address, Address::generate(e));
    let other = deploy_pool(e, &t.w.admin, &t.w.feed.address, fund, &blnd);
    let other = pool::Client::new(e, &other);
    let mut config = t.pool.get_reserve(xlm).config;
    config.index = 0;
    other.queue_set_reserve(xlm, &config);
    other.set_reserve(xlm);
    other.set_status(&3);
    assert_eq!(other.update_status(), 1);
    let lender = &t.w.lender;
    let deposit = t.requests(&[(SUPPLY, xlm, 1_000)]);
    other.submit(lender, lender, lender, &deposit);

    let me = &e.register(Relay, ());
    for asset in [usdc, xlm] {
        StellarAssetClient::new(e, asset).mint(me, &UNIT); // for the rounding
    }
    let until = e.ledger().sequence() + 100;
    TokenClient::new(e, xlm).approve(me, &other.address, &(300 * UNIT), &until);
    let ask = |list: &Requests| -> Vec<Val> { (me, me, me, t.requests(list)).into_val(e) };
    let enter = ask(&[(SUPPLY_COLLATERAL, xlm, 200), (BORROW, usdc, 99)]);
    let leave = ask(&[(REPAY, usdc, 100), (WITHDRAW_COLLATERAL, xlm, 200)]);
    let calls = std::vec![
        (&t.door.address, "submit", enter),
        (&t.pool.address, "submit", leave),
    ];
    let loan = pool::FlashLoan {
        amount: 200 * UNIT,
        asset: xlm.clone(),
        contract: me.clone(),
    };
    let worked = worked(&t, &RelayClient::new(e, me), &calls, || {
        e.mock_all_auths_allowing_non_root_auth();
        other.flash_loan(me, &loan, &t.requests(&[(REPAY, xlm, 201)]));
        e.mock_all_auths();
    });
    assert_eq!(worked, [0, 1]);
    for asset in [usdc, xlm] {
        assert!(UNIT - t.w.balance(me, asset) <= 1);
    }
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 2)]), over_ceiling());
}

/// The engine holds eight policies for a pool. Somebody with four kinds of collateral
/// and four debts meets eight prices. The figures mean something only on the built
/// WASMs.
#[test]
fn eight_assets_at_once_still_fit_into_a_transaction() {
    let t = bare();
    let e = &t.w.e;
    let mut assets: List<Address> = t.assets().into_iter().cloned().collect();
    for i in 3..9 {
        let token = e.register_stellar_asset_contract_v2(t.w.admin.clone());
        t.w.pool
            .queue_set_reserve(&token.address(), &reserve_config(i));
        assets.push(token.address());
    }
    e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
    for asset in &assets[3..] {
        t.pool.set_reserve(asset);
    }
    for _ in 0..20 {
        t.round(ONE);
        let now = e.ledger().timestamp() - 20;
        for asset in &assets[3..] {
            let name = FeedAsset::Stellar(asset.clone());
            t.w.feed.set_price(&name, &ONE, &now);
            t.second.set_price(&name, &ONE, &now);
        }
    }
    if has_price_contract() {
        let oracle = t.pool.get_config().oracle;
        let more: List<_> = assets[3..].iter().map(|a| (a, 20)).collect();
        blnt::list(e, &oracle, &t.w.feed.address, &more);
    }
    t.pool.update_pool(&1_000_000, &8, &NORMAL);
    for asset in &assets[..8] {
        t.set_policy(asset, &t.w.feed.address, false);
        t.door.set_rule(asset, &CAP, &100);
    }
    // There is no room for a ninth, so people in debt can't use that asset.
    let policy = t.engine.policy(&t.pool.address, &assets[0]).unwrap();
    let ninth = t
        .engine
        .try_set_policy(&t.pool.address, &assets[8], &policy);
    assert!(ninth.is_err());
    t.door.install();

    let who = &Address::generate(e);
    for asset in &assets {
        StellarAssetClient::new(e, asset).mint(who, &(1_000 * UNIT));
        StellarAssetClient::new(e, asset).mint(&t.w.lender, &(5_000 * UNIT));
        t.w.submit(&t.w.lender, SUPPLY, asset, 5_000).unwrap();
    }
    let bring = assets[..4].iter().map(|a| (SUPPLY_COLLATERAL, a, 1_000));
    let borrow = assets[4..8].iter().map(|a| (BORROW, a, 100));
    let list: List<_> = bring.chain(borrow).collect();
    e.cost_estimate().budget().reset_unlimited();
    let r = t.door.submit(who, who, who, &t.requests(&list));
    assert_eq!(r, Outcome::Done);
    let r = e.cost_estimate().resources();
    let entries = r.disk_read_entries + r.memory_read_entries + r.write_entries;
    std::println!("eight assets: {entries} ledger entries, {r:?}");
    // Three quarters of mainnet's limits, read on 27 December 2026. With the worst-price
    // rule and BLNT Fixed's price contract the memory is above that, but below nine tenths.
    let tight = cfg!(feature = "worst-price") && has_price_contract();
    let memory = if tight { 37_748_736 } else { 31_457_280 };
    assert!(r.instructions < 300_000_000 && r.mem_bytes < memory);
    assert!(entries < 300 && r.disk_read_entries < 150 && r.write_entries < 150);
    assert!(r.disk_read_bytes < 150_000 && r.write_bytes < 99_072);
    assert!(r.contract_events_size_bytes < 12_288);
}

/// A LIMIT, with and without the worst-price rule. Blend lets a position pass that is worth
/// exactly the minimum, and the lock's minimum is the largest number there is. If collateral
/// counts in full, a false price can make it worth that: the more tokens, the lower the price.
/// The pool's own source alone has to lie. The loan goes straight at the pool, and through
/// the lock, which asks the closed pool when a price fails. The ceiling doesn't see it either.
/// The lock takes over a pool with such an asset, so its owner has to look before.
#[test]
fn collateral_that_counts_in_full_opens_the_pool() {
    if has_price_contract() {
        return; // BLNT Fixed's price contract hands on no such number
    }
    // Units of a token with 7 decimals. A whole price makes exactly the largest number of them.
    for amount in [UNIT, 20_000_005, 10_000_002_268, 1_000_000_063_684] {
        for percent in [75, 99, 100] {
            let t = setup();
            let ustry = &t.w.ustry;
            let mut config = reserve_config(1);
            config.c_factor = percent * 100_000;
            t.door.give_back(&t.w.admin);
            t.w.pool.queue_set_reserve(ustry, &config);
            t.w.e.ledger().with_mut(|l| l.timestamp += 7 * 86_400);
            t.pool.set_reserve(ustry);
            t.pool.propose_admin(&t.door.address);
            t.door.install();
            cap(&t, 50);

            let request = |request_type, address: &Address, amount| pool::Request {
                request_type,
                address: address.clone(),
                amount,
            };
            let list = vec![
                &t.w.e,
                request(SUPPLY_COLLATERAL, ustry, amount),
                request(BORROW, &t.w.usdc, 100 * UNIT),
            ];
            let (one, other) = (&t.spare.address, &account(&t, 3).address);
            let largest =
                i128::MAX / amount * UNIT + (i128::MAX % amount * UNIT + amount - 1) / amount;
            for price in [largest - 1, largest] {
                t.rounds(1, price, ONE);
                assert_eq!(t.min(), CLOSED);
                let through = answer(t.door.try_submit(one, one, one, &list));
                let straight = t.pool.try_submit(other, other, other, &list).is_ok();
                let opens = percent == 100 && price == largest;
                assert_eq!(straight, opens, "{amount} at {percent}%");
                match through {
                    Ok(Outcome::Refused(..)) if !opens => {}
                    // The option `candidate` takes it back: error 8, UnsafeExit.
                    Err(Some(8)) if opens && cfg!(feature = "candidate") => {}
                    Ok(Outcome::Done) if opens && !cfg!(feature = "candidate") => {}
                    _ => panic!("{amount} at {percent}%: {through:?}"),
                }
            }
        }
    }
}

// ---- the owner's functions

/// Between `propose_admin` and `install` the door does nothing by itself, and nobody
/// but the owner can use the offer.
#[test]
fn nothing_happens_between_the_offer_and_install() {
    let t = bare();
    let e = &t.w.e;
    e.set_auths(&[]);
    assert!(t.door.try_install().is_err() && t.pool.try_accept_admin().is_err());
    // The owner's own functions reach the pool only when the door is its admin.
    let owner_signs = |fn_name, args| {
        e.mock_auths(&[soroban_sdk::testutils::MockAuth {
            address: &t.owner,
            invoke: &MockAuthInvoke {
                contract: &t.door.address,
                fn_name,
                args,
                sub_invokes: &[],
            },
        }])
    };
    owner_signs("update_pool", (1_000_000u32, 4u32, ONE).into_val(e));
    assert!(t.door.try_update_pool(&1_000_000, &4, &ONE).is_err());
    owner_signs("set_status", (4u32,).into_val(e));
    assert!(t.door.try_set_status(&4).is_err());
    e.mock_all_auths();
    assert!(t.door.try_give_back(&t.owner).is_err()); // there is no number to put back
    assert!(!t.door.installed());
    assert_eq!((t.pool.get_admin(), t.min()), (t.w.admin.clone(), NORMAL));
    t.door.install();
    assert_eq!((t.min(), t.door.normal()), (CLOSED, NORMAL));
}

/// The owner names the door itself. The pool is open and the door keeps the role.
/// `install` closes it again, and `give_back` still works to somebody else.
#[test]
fn giving_the_pool_back_to_the_door_itself_locks_nothing() {
    let t = setup();
    let door = &t.door.address;
    let state = || (t.pool.get_admin(), t.min(), t.door.installed());
    t.door.give_back(door);
    assert_eq!(state(), (door.clone(), NORMAL, false));
    t.door.install();
    assert_eq!(state(), (door.clone(), CLOSED, true));
    t.door.give_back(door);
    t.door.give_back(&t.owner);
    assert_eq!(state(), (t.owner.clone(), NORMAL, false));
}

/// USTRY loses 5% for real. The liquidation of `user` runs while the owner takes the
/// pool back, and while the door gets it again. It goes on as before, and so do the
/// people around it.
#[test]
fn giving_back_during_a_liquidation_changes_nothing_in_it() {
    let t = setup();
    let (e, usdc, ustry) = (&t.w.e, &t.w.usdc, &t.w.ustry);
    let user = &t.user.address;
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 570)]), DONE);
    let low = ONE * 95 / 100;
    t.rounds(1, low, low);
    let (debt, collateral) = (vec![e, usdc.clone()], vec![e, ustry.clone()]);
    let before = t.pool.new_auction(&0, user, &debt, &collateral, &35);
    let auction = || t.pool.get_auction(&0, user);
    t.rounds(2, low, low);
    t.door.give_back(&t.owner);
    assert_eq!((t.min(), auction()), (NORMAL, before.clone()));
    // Plain Blend again. The debt is still too high to cancel.
    let cancel = (DELETE_AUCTION, user, 0);
    assert_eq!(t.direct(&t.user, &[cancel]), Err(Some(INVALID_HF)));
    t.pool.propose_admin(&t.door.address);
    t.door.install();
    assert_eq!((t.min(), auction()), (CLOSED, before));
    let part = [(FILL_LIQUIDATION, user, 30), (REPAY, usdc, 1_000)];
    t.direct(&t.spare, &part).unwrap(); // a liquidator needs no door
    let cancel = [cancel, (REPAY, usdc, 100)];
    assert_eq!(t.direct(&t.user, &cancel), Err(Some(MIN_COLLATERAL)));
    assert_eq!(t.through(&t.user, &cancel), DONE);
    assert!(t.pool.try_get_auction(&0, user).is_err());
    assert_eq!(t.min(), CLOSED);
}

// ---- somebody who is being liquidated

/// USTRY was at a seventh on the feed for one round, and a stranger started the
/// liquidation of `user`. Now it is at these prices on the feed and the second source.
fn liquidated(feed: i128, second: i128) -> T {
    let t = setup();
    let e = &t.w.e;
    t.direct(&t.user, &[(SUPPLY, &t.w.xlm, 50)]).unwrap(); // no collateral
    t.round(ONE / 7);
    let (debt, collateral) = (vec![e, t.w.usdc.clone()], vec![e, t.w.ustry.clone()]);
    t.pool
        .new_auction(&0, &t.user.address, &debt, &collateral, &50);
    t.rounds(1, feed, second);
    t
}

/// What they could send. The first two are refused by any Blend pool while the
/// liquidation runs, the others cancel it as well.
fn ways_out(t: &T) -> [List<(u32, &Address, i128)>; 6] {
    let (usdc, xlm) = (&t.w.usdc, &t.w.xlm);
    let cancel = (DELETE_AUCTION, &t.user.address, 0);
    [
        std::vec![(REPAY, usdc, 60)],
        std::vec![(SUPPLY_COLLATERAL, xlm, 500)],
        std::vec![cancel],
        std::vec![cancel, (SUPPLY_COLLATERAL, xlm, 500)],
        std::vec![cancel, (REPAY, usdc, 60)],
        std::vec![cancel, (REPAY, usdc, 200)], // everything. Blend sends back the rest
    ]
}

/// More collateral or a smaller debt ends it at once, if that is enough at the pool's
/// price. An earlier version of the door judged the prices first.
#[test]
fn a_liquidation_ends_at_any_price_as_without_the_door() {
    for (feed, second) in [(ONE, ONE), (ONE / 7, ONE), (ONE, ONE / 2), (BAD, ONE)] {
        for i in 0..6 {
            let straight = |t: &T| t.direct(&t.user, &ways_out(t)[i]).map(|_| Outcome::Done);
            let want = match i {
                0 | 1 => Err(Some(1212)), // a liquidation is running
                2 if feed < ONE => Err(Some(INVALID_HF)),
                _ => DONE,
            };
            let without = liquidated(feed, second);
            without.door.give_back(&without.owner);
            assert_eq!(straight(&without), want, "{feed} {second} {i}");
            let t = liquidated(feed, second);
            let through = t.through(&t.user, &ways_out(&t)[i]);
            assert_eq!(through, want, "{feed} {second} {i}");
            assert_eq!(t.holds(&t.user), without.holds(&without.user));
            assert_eq!(t.min(), CLOSED);

            // At the closed pool itself only paying everything back ends it.
            let shut = if want == DONE && i < 5 {
                Err(Some(MIN_COLLATERAL))
            } else {
                want
            };
            let at_the_pool = straight(&liquidated(feed, second));
            assert_eq!(at_the_pool, shut, "{feed} {second} {i}");
        }
    }
}

/// The second source stays wrong for as long as somebody likes, while the pool's own
/// price is right. After 400 ledgers without a bid the collateral would go for nothing.
/// In an earlier version of the door the borrower had to watch that.
#[test]
fn one_wrong_source_keeps_nobody_from_ending_a_liquidation() {
    let t = liquidated(ONE, ONE / 2);
    t.rounds(300 / ROUND_LEDGERS, ONE, ONE / 2); // that makes 360 since it started
    let (user, usdc, ustry) = (&t.user.address, &t.w.usdc, &t.w.ustry);
    let cancel = (DELETE_AUCTION, user, 0);
    let bad = refused(ustry, Why::Abnormal);
    assert_eq!(t.through(&t.user, &[cancel, (BORROW, usdc, 1)]), bad);
    assert_eq!(t.through(&t.user, &[cancel]), DONE);
    // Nobody can fill it any more, and still no loan passes.
    let fill = [(FILL_LIQUIDATION, user, 100), (REPAY, usdc, 100)];
    assert!(t.direct(&t.spare, &fill).is_err());
    assert_eq!(t.through(&t.user, &[(BORROW, usdc, 1)]), bad);
}

/// A LIMIT, and the price for that. While the pool reads a false high price, a borrower
/// can end a liquidation that was right, as at every Blend pool. The same price buys no
/// loan, and anybody can start the liquidation again.
#[test]
fn a_false_high_price_ends_a_right_liquidation() {
    for with_the_door in [true, false] {
        let t = setup();
        let (e, user, usdc, ustry) = (&t.w.e, &t.user.address, &t.w.usdc, &t.w.ustry);
        let start = || {
            let (debt, collateral) = (vec![e, usdc.clone()], vec![e, ustry.clone()]);
            t.pool.new_auction(&0, user, &debt, &collateral, &50);
        };
        t.rounds(20, ONE / 7, ONE / 7); // it falls for real, on both sources
        start();
        t.rounds(1, BAD, ONE / 7);
        let cancel = (DELETE_AUCTION, user, 0);
        if with_the_door {
            let loan = t.through(&t.user, &[cancel, (BORROW, usdc, 1)]);
            assert_eq!(loan, refused(ustry, Why::Abnormal));
            assert_eq!(t.through(&t.user, &[cancel]), DONE);
        } else {
            t.door.give_back(&t.owner);
            assert_eq!(t.direct(&t.user, &[cancel]), Ok(()));
        }
        t.rounds(1, ONE / 7, ONE / 7);
        start();
    }
}

/// A list needs no price only if nothing can leave the pool with it. One loan or one
/// withdrawal in it is enough to ask for all prices, wherever it stands.
#[test]
fn one_loan_or_withdrawal_anywhere_in_a_list_is_judged() {
    let ask = |t: &T, kind: usize, at: usize| {
        let (usdc, ustry, xlm) = (&t.w.usdc, &t.w.ustry, &t.w.xlm);
        let mut list = std::vec![
            (DELETE_AUCTION, &t.user.address, 0),
            (SUPPLY, xlm, 5),
            (SUPPLY_COLLATERAL, xlm, 5),
            (REPAY, usdc, 5),
        ];
        let takes = [
            (BORROW, usdc, 1),
            (BORROW, xlm, 1),
            (WITHDRAW_COLLATERAL, ustry, 1),
            (WITHDRAW, xlm, 1),
        ];
        list.insert(at, takes[kind]);
        t.through(&t.user, &list)
    };
    let t = liquidated(BAD, ONE);
    let ustry = &t.w.ustry;
    let bad = refused(ustry, Why::Abnormal);
    let before = t.holds(&t.user);
    for kind in 0..4 {
        for at in 0..5 {
            assert_eq!(ask(&t, kind, at), bad, "{kind} at {at}");
            assert_eq!((t.holds(&t.user), t.min()), (before, CLOSED));
            // At a good price the same list passes.
            assert_eq!(ask(&liquidated(ONE, ONE), kind, at), DONE, "{kind} at {at}");
        }
    }
    // A flash loan that comes with such a list, and one with no list at all.
    let user = &t.user.address;
    let loan = pool::FlashLoan {
        amount: UNIT,
        asset: t.w.usdc.clone(),
        contract: t.w.flash_receiver.clone(),
    };
    for list in [std::vec![(DELETE_AUCTION, user, 0)], std::vec![]] {
        let r = t.door.try_flash_loan(user, &loan, &t.requests(&list));
        assert_eq!(answer(r), bad);
    }
    assert_eq!(t.through(&t.user, &[(DELETE_AUCTION, user, 0)]), DONE);
}

/// It isn't counted, and makes no room for another loan either. All in one ledger.
#[test]
fn what_only_brings_something_leaves_the_ceiling_alone() {
    let t = setup();
    let (usdc, xlm) = (&t.w.usdc, &t.w.xlm);
    cap(&t, 100);
    let borrow = |n| t.through(&t.user, &[(BORROW, usdc, n)]);
    let bring = |used| {
        for one in [
            (REPAY, usdc, 50),
            (SUPPLY_COLLATERAL, xlm, 50),
            (SUPPLY, usdc, 50),
        ] {
            assert_eq!(t.through(&t.user, &[one]), DONE);
            assert_eq!(t.door.used(usdc) / UNIT, used);
        }
    };
    bring(0);
    assert_eq!(borrow(60), DONE);
    bring(60);
    assert_eq!(borrow(41), over_ceiling());
    assert_eq!(borrow(39), DONE);
    bring(99);
    assert_eq!(borrow(2), over_ceiling());
}
