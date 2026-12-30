#![no_std]
//! A price feed anyone running the demo can set. Speaks SEP-40, like Reflector.
//! For the demo only. It can also follow a real feed, until someone fakes a
//! price. Prices set by hand are always stamped with the current time.
use soroban_sdk::{contract, contractclient, contractimpl, contracttype, Address, Env, Symbol};

#[contracttype]
#[derive(Clone)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "SourceClient")]
#[allow(dead_code)]
pub trait Source {
    fn decimals(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}

#[contracttype]
enum Key {
    Admin,
    Source,
    Decimals,
    Price(Address),
}

#[contract]
pub struct DemoOracle;

#[contractimpl]
impl DemoOracle {
    pub fn __constructor(env: Env, admin: Address, decimals: u32) {
        env.storage().instance().set(&Key::Admin, &admin);
        env.storage().instance().set(&Key::Decimals, &decimals);
    }

    pub fn set_price(env: Env, asset: Address, price: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().set(&Key::Price(asset), &price);
    }

    /// Pass on another feed's prices, for every asset without a price of its own.
    pub fn follow(env: Env, source: Address) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        assert!(SourceClient::new(&env, &source).decimals() == Self::decimals(env.clone()));
        env.storage().instance().set(&Key::Source, &source);
    }

    /// Forget a price set by hand.
    pub fn clear_price(env: Env, asset: Address) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        env.storage().instance().remove(&Key::Price(asset));
    }

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&Key::Decimals).unwrap()
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Stellar(a) = asset.clone() else { return None };
        if let Some(price) = env.storage().instance().get(&Key::Price(a)) {
            return Some(PriceData { price, timestamp: env.ledger().timestamp() });
        }
        let source: Address = env.storage().instance().get(&Key::Source)?;
        SourceClient::new(&env, &source).lastprice(&asset)
    }
}
