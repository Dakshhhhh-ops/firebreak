//! Lists of requests that only bring something, sent twice in the same world: through
//! the door, and to the pool after its owners have taken it back. The tests of the
//! switch use this file as well.

use super::*;
use soroban_sdk::{
    contract, contractimpl, contracttype, panic_with_error, token::TokenClient, vec, xdr::ToXdr,
    Address, Env, IntoVal, InvokeError, Map, Val, Vec,
};

/// With these nothing leaves the pool: deposits, collateral, repayments, and the end of
/// one's own liquidation.
pub const BRINGING: [u32; 4] = [SUPPLY, SUPPLY_COLLATERAL, REPAY, DELETE_AUCTION];

// What a list did. The first four are fine.
pub const FAILED: u32 = 0;
/// It passed, and the caller owes nothing.
pub const NO_DEBT: u32 = 1;
/// It passed, and the caller owes something.
pub const DEBT: u32 = 2;
/// It ended a liquidation.
pub const ENDED: u32 = 3;
/// Somebody owes more or has less in the pool, or all of them together hold more tokens.
const TAKEN: u32 = 4;
/// The door isn't closed as before, or it has counted something.
const CHANGED: u32 = 5;

/// To the pool, after its owners have taken it back.
const WITHOUT_THE_DOOR: u32 = 0;
/// Any other number is straight to the pool while the door is closed.
pub const THROUGH_THE_DOOR: u32 = 1;

// Above all codes that Blend has.
const REFUSED: u32 = 2_046;
const NO_CODE: u32 = 2_047;

/// All that a list could change for these people and in the pool.
#[contracttype]
#[derive(Clone)]
pub struct Look {
    pub positions: Vec<pool::Positions>,
    /// What all of them together hold, by asset.
    pub tokens: Vec<i128>,
    /// What each of them holds, their liquidations, the pool's settings and its books.
    pub rest: Vec<Val>,
}

/// Sends one list, looks at everything, and undoes it by failing with a number that says
/// what happened: one of the above, the code, and a sum over everything.
#[contract]
pub struct Twin;

#[contractimpl]
impl Twin {
    pub fn look(e: Env, pool: Address, people: Vec<Address>) -> Look {
        let pool = pool::Client::new(&e, &pool);
        let (mut positions, mut tokens) = (Vec::new(&e), Vec::new(&e));
        let mut rest: Vec<Val> = vec![&e, pool.get_config().into_val(&e)];
        for who in people.iter() {
            positions.push_back(pool.get_positions(&who));
            if let Ok(Ok(auction)) = pool.try_get_auction(&0, &who) {
                rest.push_back((who, auction).into_val(&e));
            }
        }
        for asset in pool.get_reserve_list() {
            rest.push_back(pool.get_reserve(&asset).into_val(&e));
            let mut all = 0;
            for who in people.iter() {
                let held = TokenClient::new(&e, &asset).balance(&who);
                rest.push_back(held.into_val(&e));
                all += held;
            }
            tokens.push_back(all);
        }
        Look {
            positions,
            tokens,
            rest,
        }
    }

    /// `to` is the pool and the door, `who` the caller, the payer and the receiver.
    pub fn run(
        e: Env,
        way: u32,
        to: (Address, Address),
        people: Vec<Address>,
        who: (Address, Address, Address),
        list: Vec<pool::Request>,
        before: Look,
    ) {
        let (pool, door) = (pool::Client::new(&e, &to.0), DoorClient::new(&e, &to.1));
        let (from, payer, receiver) = who;
        let guarded = pool::Client::new(&e, &door.pool()); // the switch, if there is one
        let state = || {
            let cfg = guarded.get_config();
            let mut all = vec![&e, cfg.min_collateral, cfg.status as i128];
            for asset in guarded.get_reserve_list() {
                all.push_back(door.used(&asset));
            }
            all
        };
        let number = |err| match err {
            InvokeError::Contract(n) => n,
            InvokeError::Abort => NO_CODE,
        };
        let closed = state();
        if way == WITHOUT_THE_DOOR {
            door.give_back(&door.owner());
        }
        let code = if way == THROUGH_THE_DOOR {
            match answer(door.try_submit(&from, &payer, &receiver, &list)) {
                DONE => 0,
                Ok(_) => REFUSED,
                Err(code) => code.unwrap_or(NO_CODE),
            }
        } else {
            match pool.try_submit(&from, &payer, &receiver, &list) {
                Ok(_) => 0,
                Err(Ok(err)) => number(err.into()),
                Err(Err(err)) => number(err),
            }
        };
        let changed = way != WITHOUT_THE_DOOR && state() != closed;
        if way != WITHOUT_THE_DOOR {
            door.give_back(&door.owner());
        }

        let now = Self::look(e.clone(), to.0, people);
        let grew = |was: Map<u32, i128>, now: Map<u32, i128>| {
            now.iter().any(|(i, n)| n > was.get(i).unwrap_or(0))
        };
        let mut both = before.positions.iter().zip(now.positions.iter());
        let less = both.any(|(was, now)| {
            grew(was.liabilities, now.liabilities)
                || grew(now.collateral, was.collateral)
                || grew(now.supply, was.supply)
        });
        let mut tokens = before.tokens.iter().zip(now.tokens.iter());
        let did = match () {
            _ if changed => CHANGED,
            _ if less || tokens.any(|(was, now)| now > was) => TAKEN,
            _ if code != 0 => FAILED,
            _ if list.iter().any(|r| r.request_type == DELETE_AUCTION) => ENDED,
            _ if pool.get_positions(&from).liabilities.is_empty() => NO_DEBT,
            _ => DEBT,
        };
        let [a, b, c, ..] = e.crypto().sha256(&now.to_xdr(&e)).to_array();
        let sum = u32::from_be_bytes([0, a, b, c]) >> 6;
        let all = (sum << 14) | (code << 3) | did;
        panic_with_error!(&e, soroban_sdk::Error::from_contract_error(all))
    }
}

/// One world for both.
pub struct Twins {
    twin: TwinClient<'static>,
    /// The pool and the door.
    to: (Address, Address),
    people: Vec<Address>,
}

impl Twins {
    pub fn new(e: &Env, pool: &Address, door: &Address, people: &[&Address]) -> Self {
        let mut all = Vec::new(e);
        people.iter().for_each(|who| all.push_back((*who).clone()));
        Twins {
            twin: TwinClient::new(e, &e.register(Twin, ())),
            to: (pool.clone(), door.clone()),
            people: all,
        }
    }

    pub fn look(&self) -> Look {
        self.twin.look(&self.to.0, &self.people)
    }

    /// What this list does, which has to be the same without the door. `who` are the
    /// caller, the payer and the receiver, by their place among the people.
    pub fn send(&self, way: u32, who: [usize; 3], list: &Vec<pool::Request>, now: &Look) -> u32 {
        let e = &self.twin.env;
        let [from, payer, receiver] = who.map(|i| self.people.get_unchecked(i as u32));
        let who = (from, payer, receiver);
        e.mock_all_auths_allowing_non_root_auth();
        let [here, without] = [way, WITHOUT_THE_DOOR].map(|way| {
            let twin = &self.twin;
            let said = twin.try_run(&way, &self.to, &self.people, &who, list, now);
            let Err(Ok(err)) = said else {
                panic!("{said:?}")
            };
            let InvokeError::Contract(n) = err.into() else {
                panic!("{err:?}")
            };
            [n & 7, (n >> 3) & 2_047, n >> 14]
        });
        e.mock_all_auths();
        assert_eq!(here, without, "way {way}, {who:?}: {list:?}");
        assert!(here[0] < TAKEN, "way {way}, {here:?}, {who:?}: {list:?}");
        here[0]
    }
}

/// Requests that only bring something: these amounts of every asset, one that the pool
/// doesn't know, and three cancellations. Blend looks only at the sign of their amount.
pub fn bringing(assets: [&Address; 3], nobody: &Address, amounts: &[i128]) -> List<pool::Request> {
    let request = |request_type, address: &Address, amount| pool::Request {
        request_type,
        address: address.clone(),
        amount,
    };
    let mut all = List::new();
    for kind in [SUPPLY, SUPPLY_COLLATERAL, REPAY] {
        for amount in amounts {
            all.extend(assets.map(|asset| request(kind, asset, *amount)));
        }
        all.push(request(kind, nobody, UNIT));
    }
    all.extend([-1, i128::MAX, 0].map(|n| request(DELETE_AUCTION, nobody, n)));
    all
}

/// Lists of them, as places in `all`: none, each alone, and with a cancellation after it.
/// With `every`, also every pair, and every three of the larger ones that change most.
pub fn lists(all: &[pool::Request], every: bool) -> List<List<usize>> {
    let (one, cancel) = (0..all.len(), all.len() - 1);
    let mut lists = std::vec![List::new()];
    lists.extend(one.clone().map(|a| std::vec![a]));
    if !every {
        lists.extend(one.map(|a| std::vec![a, cancel]));
        return lists;
    }
    for a in one.clone() {
        lists.extend(one.clone().map(|b| std::vec![a, b]));
    }
    let large = |i: &usize| {
        let r = &all[*i];
        *i == cancel || r.request_type != SUPPLY && (10 * UNIT..i128::MAX).contains(&r.amount)
    };
    let large: List<_> = one.filter(large).collect();
    for (a, b) in large.iter().flat_map(|a| large.iter().map(move |b| (a, b))) {
        lists.extend(large.iter().map(|c| std::vec![*a, *b, *c]));
    }
    lists
}

/// The caller alone, with somebody else who pays, somebody else who receives, or both.
/// Each list takes one of these. The payer and the receiver are the last two people.
pub fn ways(caller: usize, people: usize, list: &[usize]) -> [usize; 3] {
    let (payer, receiver) = (people - 2, people - 1);
    let ways = [
        [caller; 3],
        [caller, payer, caller],
        [caller, caller, receiver],
        [caller, payer, receiver],
    ];
    ways[list.iter().sum::<usize>() % 4]
}
