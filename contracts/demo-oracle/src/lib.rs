#![no_std]
//! A price feed anyone running the demo can set. Speaks SEP-40, like Reflector.
//! For the demo only. Prices are always stamped with the current time.
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env, Symbol};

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

#[contracttype]
enum Key {
    Admin,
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

    pub fn decimals(env: Env) -> u32 {
        env.storage().instance().get(&Key::Decimals).unwrap()
    }

    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Stellar(a) = asset else { return None };
        let price: i128 = env.storage().instance().get(&Key::Price(a))?;
        Some(PriceData { price, timestamp: env.ledger().timestamp() })
    }
}
