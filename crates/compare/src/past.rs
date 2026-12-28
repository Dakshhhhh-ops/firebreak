//! The majority feed with older prices, so that the door can take it as its first source. Only for
//! this simulation: `contracts/fixtures/guarded-feed` has none, and nothing deploys this.
//! Rules: eval/compare/RULES-PAST.md.
use guarded_feed::{Asset, PriceData, SourceClient};
use soroban_sdk::{contract, contractclient, contractimpl, Address, Env, Vec};

#[contractclient(name = "PastClient")]
pub trait Past {
    fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

#[contract]
pub struct FeedWithPast;

fn setup(e: &Env) -> (Address, Vec<Address>) {
    e.storage().instance().get(&0).unwrap()
}

#[contractimpl]
impl FeedWithPast {
    /// The feed, and the sources it reads.
    pub fn __constructor(e: Env, feed: Address, sources: Vec<Address>) {
        e.storage().instance().set(&0, &(feed, sources));
    }

    pub fn decimals(e: Env) -> u32 {
        SourceClient::new(&e, &setup(&e).0).decimals()
    }

    pub fn resolution(_e: Env) -> u32 {
        300
    }

    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        SourceClient::new(&e, &setup(&e).0).lastprice(&asset)
    }

    /// What the source has said whose price the feed gives now, the newest first.
    /// shortcut: all sources have the feed's decimals, rescale once one has others
    pub fn prices(e: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let now = Self::lastprice(e.clone(), asset.clone())?;
        let mut sources = setup(&e).1.iter();
        sources.find_map(|source| {
            let past = PastClient::new(&e, &source).prices(&asset, &records)?;
            let newest = past.first()?;
            (newest.price == now.price && newest.timestamp == now.timestamp).then_some(past)
        })
    }
}
