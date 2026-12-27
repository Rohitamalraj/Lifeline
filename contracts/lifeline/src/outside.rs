//! The parts of other contracts that Lifeline talks to.
//! Field names and types must match Blend v2 exactly, or decoding fails.
use soroban_sdk::{contractclient, contracttype, Address, Env, Map, Symbol, Vec};

pub const SUPPLY: u32 = 0;
pub const WITHDRAW: u32 = 1;
/// Blend counts percentages with 7 decimals: 1.0 is 10,000,000.
pub const ONE_7: i128 = 10_000_000;
/// Blend counts share prices with 12 decimals.
pub const ONE_12: i128 = 1_000_000_000_000;

#[contracttype]
#[derive(Clone)]
pub struct Request {
    pub request_type: u32,
    pub address: Address,
    pub amount: i128,
}

#[contracttype]
#[derive(Clone)]
pub struct Positions {
    pub liabilities: Map<u32, i128>,
    pub collateral: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

#[contracttype]
#[derive(Clone)]
pub struct PoolConfig {
    pub oracle: Address,
    pub min_collateral: i128,
    pub bstop_rate: u32,
    pub status: u32,
    pub max_positions: u32,
}

#[contracttype]
#[derive(Clone)]
pub struct ReserveConfig {
    pub index: u32,
    pub decimals: u32,
    pub c_factor: u32,
    pub l_factor: u32,
    pub util: u32,
    pub max_util: u32,
    pub r_base: u32,
    pub r_one: u32,
    pub r_two: u32,
    pub r_three: u32,
    pub reactivity: u32,
    pub supply_cap: i128,
    pub enabled: bool,
}

#[contracttype]
#[derive(Clone)]
pub struct ReserveData {
    pub d_rate: i128,
    pub b_rate: i128,
    pub ir_mod: i128,
    pub b_supply: i128,
    pub d_supply: i128,
    pub backstop_credit: i128,
    pub last_time: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Reserve {
    pub asset: Address,
    pub config: ReserveConfig,
    pub data: ReserveData,
    pub scalar: i128,
}

impl Reserve {
    /// Everything deposited, rounded down, as Blend does it.
    pub fn supplied(&self) -> i128 {
        self.data.b_supply * self.data.b_rate / ONE_12
    }
    /// Everything borrowed, rounded up, as Blend does it.
    pub fn borrowed(&self) -> i128 {
        ceil_div(self.data.d_supply * self.data.d_rate, ONE_12)
    }
    pub fn value_of(&self, shares: i128) -> i128 {
        shares * self.data.b_rate / ONE_12
    }
}

pub fn ceil_div(a: i128, b: i128) -> i128 {
    (a + b - 1) / b
}

#[contractclient(name = "PoolClient")]
#[allow(dead_code)]
pub trait Pool {
    fn get_config(e: Env) -> PoolConfig;
    fn get_reserve_list(e: Env) -> Vec<Address>;
    fn get_reserve(e: Env, asset: Address) -> Reserve;
    fn get_positions(e: Env, address: Address) -> Positions;
    fn submit(e: Env, from: Address, spender: Address, to: Address, requests: Vec<Request>)
        -> Positions;
}

#[contractclient(name = "FactoryClient")]
#[allow(dead_code)]
pub trait Factory {
    fn is_pool(e: Env, pool_id: Address) -> bool;
}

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

#[contractclient(name = "InsuranceClient")]
#[allow(dead_code)]
pub trait Insurance {
    fn pool_data(e: Env, pool: Address) -> PoolBackstopData;
}

/// SEP-40 price feed.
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

#[contractclient(name = "FeedClient")]
#[allow(dead_code)]
pub trait Feed {
    fn decimals(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}
