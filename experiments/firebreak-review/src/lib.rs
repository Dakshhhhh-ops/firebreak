//! A governance decision record only. Never replaces the recovery baseline or releases a hold.
#![no_std]
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype, symbol_short, Address, BytesN, Env, Map,
    Symbol, Val,
};

#[contractclient(name = "EngineClient")]
pub trait Engine {
    fn dao(e: Env) -> Address;
    fn open_incident(e: Env, pool: Address, asset: Address) -> Option<Map<Symbol, Val>>;
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Review {
    pub pool: Address,
    pub asset: Address,
    pub incident: u32,
    pub evidence: BytesN<32>,
    pub original: i128,
    pub proposed: i128,
    pub report_hash: BytesN<32>,
    pub endorsed: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Decision {
    pub review: Review,
    pub ledger: u32,
    pub dao: Address,
}

#[contract]
pub struct ReviewBook;

#[contractimpl]
impl ReviewBook {
    pub fn __constructor(e: Env, policy: Address) {
        e.storage()
            .instance()
            .set(&symbol_short!("policy"), &policy);
    }

    pub fn policy(e: Env) -> Address {
        e.storage()
            .instance()
            .get(&symbol_short!("policy"))
            .unwrap()
    }

    /// The DAO signs the entire review. One immutable decision per open incident.
    pub fn record(e: Env, review: Review) -> Decision {
        let engine = EngineClient::new(&e, &Self::policy(e.clone()));
        let dao = engine.dao();
        dao.require_auth();
        assert!(review.proposed > 0 && review.original > 0);
        assert!(review.report_hash != BytesN::from_array(&e, &[0; 32]));
        let store = e.storage().persistent();
        assert!(!store.has(&review.incident));
        let open = engine.open_incident(&review.pool, &review.asset).unwrap();
        let field = |name: &str| open.get(Symbol::new(&e, name)).unwrap();
        use soroban_sdk::TryFromVal;
        assert_eq!(
            u32::try_from_val(&e, &field("id")).unwrap(),
            review.incident
        );
        assert_eq!(
            i128::try_from_val(&e, &field("baseline")).unwrap(),
            review.original
        );
        assert!(
            BytesN::<32>::try_from_val(&e, &field("evidence_hash")).unwrap() == review.evidence
        );
        let id = review.incident;
        let decision = Decision {
            review,
            ledger: e.ledger().sequence(),
            dao,
        };
        store.set(&id, &decision);
        store.extend_ttl(&id, 501120, 518400);
        decision
    }

    pub fn decision(e: Env, id: u32) -> Option<Decision> {
        e.storage().persistent().get(&id)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use firebreak_fixtures::{World, ONE};
    use firebreak_policy::{Asset, Policy, PolicyEngine, PolicyEngineClient};
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn binds_review_to_authority_and_original_incident() {
        let w = World::new();
        let e = &w.e;
        let dao = Address::generate(e);
        let engine = PolicyEngineClient::new(
            e,
            &e.register(PolicyEngine, (dao.clone(), Address::generate(e))),
        );
        let args = (engine.address.clone(),);
        let id = match firebreak_fixtures::wasm("firebreak_review") {
            Some(code) => e.register(code.as_slice(), args),
            None => e.register(ReviewBook, args),
        };
        let book = ReviewBookClient::new(e, &id);
        let pool = &w.pool.address;
        engine.set_policy(
            pool,
            &w.ustry,
            &Policy {
                feed: w.feed.address.clone(),
                feed_asset: Asset::Stellar(w.ustry.clone()),
                records: 19,
                min_history: 9,
                max_dev_bps: 750,
                max_age: 600,
                refs: soroban_sdk::Vec::new(e),
                ref_max_dev_bps: 750,
                require_ref: false,
                level: 2,
                min_hold_ledgers: 360,
                normal_rounds: 6,
                band_bps: 750,
            },
        );
        w.round(2 * ONE, ONE);
        let old = engine.trigger(pool, &w.ustry);
        let mut r = Review {
            pool: pool.clone(),
            asset: w.ustry.clone(),
            incident: old.id,
            evidence: old.evidence_hash.clone(),
            original: old.baseline,
            proposed: ONE * 2,
            report_hash: BytesN::from_array(e, &[9; 32]),
            endorsed: false,
        };
        e.set_auths(&[]);
        assert!(book.try_record(&r).is_err());
        e.mock_all_auths();
        r.original += 1;
        assert!(book.try_record(&r).is_err());
        r.original -= 1;
        r.evidence = BytesN::from_array(e, &[0; 32]);
        assert!(book.try_record(&r).is_err());
        r.evidence = old.evidence_hash.clone();
        let d = book.record(&r);
        assert_eq!(d.dao, dao);
        assert_eq!(book.decision(&old.id), Some(d));
        r.endorsed = true;
        assert!(book.try_record(&r).is_err());
        assert_eq!(engine.open_incident(pool, &w.ustry), Some(old));
    }
}
