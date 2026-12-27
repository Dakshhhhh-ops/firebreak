//! Code of other people runs inside a request: a token's, a flash loan receiver's,
//! an account's. None of it can use the moment in which the pool is active.

use super::*;
use firebreak_fixtures::reserve_config;
use soroban_sdk::{
    auth::{
        Context, ContractContext, CustomAccountInterface, InvokerContractAuthEntry,
        SubContractInvocation,
    },
    crypto::Hash,
    symbol_short,
    token::StellarAssetClient,
    xdr,
};

/// Each with what the caller signs for deeper down.
type Calls = Vec<(Address, Symbol, Vec<Val>, Vec<InvokerContractAuthEntry>)>;

/// A token, a flash loan receiver and an account in one. Whenever it is asked, it
/// makes calls of its own.
#[contract]
pub struct Foreign;

#[contractimpl]
impl Foreign {
    pub fn aim(e: Env, calls: Vec<(Address, Symbol, Vec<Val>, Vec<InvokerContractAuthEntry>)>) {
        let s = e.storage().instance();
        s.set(&symbol_short!("calls"), &calls);
        s.set(&symbol_short!("runs"), &Vec::<u32>::new(&e));
    }

    /// Notes how many of its calls worked.
    pub fn go(e: Env) {
        let s = e.storage().instance();
        let calls: Calls = s.get(&symbol_short!("calls")).unwrap();
        let worked = calls.iter().filter(|(contract, func, args, deeper)| {
            e.authorize_as_current_contract(deeper.clone());
            e.try_invoke_contract::<Val, soroban_sdk::Error>(contract, func, args.clone())
                .is_ok()
        });
        let worked = worked.count() as u32;
        let mut runs: Vec<u32> = s.get(&symbol_short!("runs")).unwrap();
        runs.push_back(worked);
        s.set(&symbol_short!("runs"), &runs);
    }

    pub fn runs(e: Env) -> Vec<u32> {
        e.storage().instance().get(&symbol_short!("runs")).unwrap()
    }

    pub fn exec_op(e: Env, _caller: Address, _token: Address, _amount: i128, _fee: i128) {
        Self::go(e)
    }

    /// BLNT's pool asks for this before and after each request, and wants exactly the
    /// change that it ordered.
    pub fn balance(e: Env, id: Address) -> i128 {
        Self::go(e.clone());
        e.storage().instance().get(&id).unwrap_or(0)
    }

    pub fn transfer(e: Env, from: Address, to: Address, amount: i128) {
        let s = e.storage().instance();
        for (who, change) in [(from, -amount), (to, amount)] {
            let held: i128 = s.get(&who).unwrap_or(0);
            s.set(&who, &(held + change));
        }
        Self::go(e)
    }
}

#[contractimpl]
impl CustomAccountInterface for Foreign {
    type Signature = Val;
    type Error = Error;

    fn __check_auth(
        e: Env,
        _payload: Hash<32>,
        _signature: Val,
        _contexts: Vec<Context>,
    ) -> Result<(), Error> {
        Self::go(e);
        Ok(())
    }
}

/// Lets `foreign` try everything that could use such a moment, in its own name.
fn aim(t: &T, foreign: &ForeignClient) {
    let (e, me, pool) = (&t.w.e, &foreign.address, &t.w.pool.address);
    let submit = symbol_short!("submit");
    let nothing: Vec<Val> = (me, me, me, Vec::<Val>::new(e)).into_val(e);
    let at_the_pool = InvokerContractAuthEntry::Contract(SubContractInvocation {
        context: ContractContext {
            contract: pool.clone(),
            fn_name: submit.clone(),
            args: nothing.clone(),
        },
        sub_invocations: Vec::new(e),
    });
    let call = |on: &Address, func: &str, args: Vec<Val>| {
        (on.clone(), Symbol::new(e, func), args, Vec::new(e))
    };
    let (door, switch) = (&t.door.address, &t.switch.address);
    foreign.aim(&vec![
        e,
        call(pool, "submit", nothing.clone()),
        call(switch, "close", Vec::new(e)),
        (door.clone(), submit, nothing, vec![e, at_the_pool]),
        // Blend refuses this one while the pool is frozen.
        call(pool, "update_status", Vec::new(e)),
        // These two obey only the switch and the owners.
        call(
            &t.status_admin.address,
            "set_status",
            (pool, 0u32).into_val(e),
        ),
        call(switch, "set_closed_status", (ON_ICE,).into_val(e)),
    ]);
}

/// A token and a flash loan receiver are called by the pool. So the pool, the switch
/// and the door are busy, and Soroban refuses calls into them.
#[test]
fn a_token_or_a_receiver_finds_everything_busy() {
    for rest in [ON_ICE, FROZEN] {
        // A pool that lists such a token.
        let w = World::new();
        let e = w.e.clone();
        let foreign = ForeignClient::new(&e, &e.register(Foreign, ()));
        let token = &foreign.address;
        w.pool.queue_set_reserve(token, &reserve_config(3));
        e.ledger().with_mut(|l| l.timestamp += 8 * 86_400);
        w.pool.set_reserve(token);
        let owner = Address::generate(&e);
        let t = owned_by(w, owner, rest);
        t.rounds(20, ONE, ONE);
        t.hand_over();

        aim(&t, &foreign);
        e.set_auths(&[]); // nobody signs
        foreign.go();
        e.mock_all_auths();
        let any_time = if rest == ON_ICE { 4 } else { 3 };
        assert_eq!(foreign.runs(), vec![&e, any_time]);
        aim(&t, &foreign);

        let bad = refused(&t.w.ustry, Why::Abnormal);
        // The pool is active for a deposit, also at the bad price.
        for (price, loan) in [(ONE, DONE), (ONE * 100, bad)] {
            t.round(price);
            assert_eq!(t.through(&t.user, &[(SUPPLY, token, 1)]), DONE);
            assert_eq!(t.w.status(), rest);
            assert_eq!(t.flash(&t.user, token, 50, 0), (NO_LOANS, loan));
            assert_eq!(t.w.status(), rest);
        }
        // At least two deposits and the one flash loan that was paid. Nothing worked.
        let runs = foreign.runs();
        assert!(runs.len() >= 3 && runs.iter().all(|worked| worked == 0));
    }
}

/// An account that is a contract is asked for its signature by the door, before
/// anything opens, and only once. A second signature for the pool alone, which would
/// be asked for in the middle, doesn't count inside the first one's call.
#[test]
fn an_account_is_asked_before_anything_opens() {
    for t in both() {
        let e = &t.w.e;
        let foreign = ForeignClient::new(e, &e.register(Foreign, ()));
        let me = &foreign.address;
        for asset in [&t.w.ustry, &t.w.xlm] {
            StellarAssetClient::new(e, asset).mint(me, &(1_000 * UNIT));
        }
        aim(&t, &foreign);
        let nonce = std::cell::Cell::new(0);
        let entry = |call: &MockAuthInvoke| {
            nonce.set(nonce.get() + 1);
            xdr::SorobanAuthorizationEntry {
                credentials: xdr::SorobanCredentials::Address(xdr::SorobanAddressCredentials {
                    address: me.into(),
                    nonce: nonce.get(),
                    signature_expiration_ledger: e.ledger().sequence() + 100,
                    signature: xdr::ScVal::Void,
                }),
                root_invocation: call.into(),
            }
        };
        let ask = |list: &Requests, in_one: bool| {
            let requests = t.requests(list);
            let args: Vec<Val> = (me, me, me, &requests).into_val(e);
            let (door, pool) = (&t.door.address, &t.w.pool.address);
            let signed = |path: &[&Address], list: &Requests| {
                let mut out = None;
                t.tree(me, path, "submit", &args, list, |call| {
                    out = Some(entry(call))
                });
                out.unwrap()
            };
            if in_one {
                e.set_auths(&[signed(&[door, pool], list)]);
            } else {
                let alone = MockAuthInvoke {
                    contract: door,
                    fn_name: "submit",
                    args: args.clone(),
                    sub_invokes: &[],
                };
                e.set_auths(&[entry(&alone), signed(&[pool], list)]);
            }
            let r = answer(t.door.try_submit(me, me, me, &requests));
            e.mock_all_auths();
            assert_eq!(t.w.status(), t.rest);
            r
        };
        let borrow = [
            (SUPPLY_COLLATERAL, &t.w.ustry, 100),
            (BORROW, &t.w.usdc, 10),
        ];
        let deposit = [(SUPPLY_COLLATERAL, &t.w.xlm, 100)];
        // The door is busy, and nothing else yet.
        let before = if t.rest == ON_ICE { 3 } else { 2 };
        assert_ne!(ask(&borrow, false), DONE);
        assert_eq!(ask(&borrow, true), DONE);
        assert_eq!(foreign.runs(), vec![e, before]);
        t.round(ONE * 100);
        aim(&t, &foreign);
        // A refusal is no failure, so the account remembers that it was asked.
        let bad = refused(&t.w.ustry, Why::Abnormal);
        assert_eq!(ask(&borrow, false), bad);
        assert_eq!(ask(&borrow, true), bad);
        assert_ne!(ask(&deposit, false), DONE);
        assert_eq!(ask(&deposit, true), DONE);
        assert_eq!(foreign.runs(), vec![e, before, before, before]);
        let p = t.w.pool.get_positions(me);
        assert_eq!((p.collateral.len(), p.liabilities.len()), (2, 1));
    }
}
