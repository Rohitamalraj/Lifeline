#![no_std]
//! Stand-in for Blend's backstop (its insurance fund). For the demo only.
//! The real one needs BLND:USDC deposits, which we can't mint on testnet.
//! The lending pool itself is Blend's real, unmodified code.
use soroban_sdk::{contract, contractimpl, contracttype, Address, Env};

/// Same fields as Blend v2's PoolBackstopData.
#[contracttype]
#[derive(Clone)]
pub struct PoolBackstopData {
    pub tokens: i128,
    pub shares: i128,
    pub q4w_pct: i128,
    pub blnd: i128,
    pub usdc: i128,
    pub token_spot_price: i128,
}

#[contracttype]
enum Key {
    Admin,
    Data,
}

#[contract]
pub struct DemoInsurance;

#[contractimpl]
impl DemoInsurance {
    /// Starts well funded, with nobody leaving.
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
        Self::put(&env, 500_000, 0);
    }

    /// `blnd` in whole tokens. `leaving_pct` has 7 decimals: 3000000 is 30%.
    pub fn set(env: Env, blnd: i128, leaving_pct: i128) {
        let admin: Address = env.storage().instance().get(&Key::Admin).unwrap();
        admin.require_auth();
        Self::put(&env, blnd, leaving_pct);
    }

    pub fn pool_data(env: Env, _pool: Address) -> PoolBackstopData {
        env.storage().instance().get(&Key::Data).unwrap()
    }
}

impl DemoInsurance {
    fn put(env: &Env, blnd: i128, q4w_pct: i128) {
        const ONE: i128 = 10_000_000;
        let d = PoolBackstopData {
            tokens: blnd / 10 * ONE,
            shares: blnd / 10 * ONE,
            q4w_pct,
            blnd: blnd * ONE,
            usdc: blnd / 40 * ONE,
            token_spot_price: ONE,
        };
        env.storage().instance().set(&Key::Data, &d);
    }
}
