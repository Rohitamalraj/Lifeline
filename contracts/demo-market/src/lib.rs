#![no_std]
//! The shared testnet market behind the app. Testnet only, not the product.
//!
//! It hands out test money, opens lending pools with Blend's real code, and
//! plays the crowd: savers and borrowers with enough money to cause a rush,
//! so one visitor alone can see how a pool behaves in a panic.
#[cfg(test)]
mod test;

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, vec,
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol, Val, Vec,
};

const ONE: i128 = 10_000_000;
const ONE_12: i128 = 1_000_000_000_000;
const DAY_LEDGERS: u32 = 17_280;
/// What the crowd puts in and borrows when a pool opens. 85% is lent out.
const CROWD_SAVES: i128 = 500_000 * ONE;
const CROWD_BORROWS: i128 = 425_000 * ONE;
/// Plenty, because the price of XLM is real and moves.
const CROWD_COLLATERAL: i128 = 15_000_000 * ONE;
/// A rush leaves about this many basis points of the pool in cash.
const RUSH_LEAVES: i128 = 100;
const CALM_LENT: i128 = 8_500;
const FAUCET_USDC: i128 = 25_000 * ONE;
const FAUCET_XLM: i128 = 250_000 * ONE;

const SUPPLY: u32 = 0;
const WITHDRAW: u32 = 1;
const COLLATERAL: u32 = 2;
const BORROW: u32 = 4;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum MarketError {
    UnknownPool = 201,
    AlreadyOpen = 202,
    BadName = 203,
    /// There's nothing left for the crowd to do here.
    NothingToDo = 204,
}

#[contracttype]
#[derive(Clone)]
pub struct Parts {
    pub usdc: Address,
    pub xlm: Address,
    pub factory: Address,
    pub feed: Address,
}

#[contracttype]
#[derive(Clone)]
pub struct Listing {
    pub pool: Address,
    pub name: String,
    pub owner: Address,
    /// False until the crowd has moved in.
    pub open: bool,
}

#[contracttype]
enum Key {
    Parts,
    Count,
    Listing(u32),
    Place(Address),
    /// An owner's newest pools, so they can always find them.
    Owned(Address),
}

#[contract]
pub struct DemoMarket;

#[contractimpl]
impl DemoMarket {
    pub fn __constructor(env: Env, parts: Parts) {
        env.storage().instance().set(&Key::Parts, &parts);
        env.storage().instance().set(&Key::Count, &0u32);
    }

    /// Free test money.
    pub fn faucet(env: Env, to: Address) {
        let p = parts(&env);
        TokenClient::new(&env, &p.usdc).mint(&to, &FAUCET_USDC);
        TokenClient::new(&env, &p.xlm).mint(&to, &FAUCET_XLM);
    }

    /// Step 1 of opening a pool. `owner` becomes its admin, as with any Blend pool.
    pub fn create(env: Env, owner: Address, name: String) -> Address {
        owner.require_auth();
        if name.is_empty() || name.len() > 32 {
            panic_with_error!(&env, MarketError::BadName);
        }
        let p = parts(&env);
        let n: u32 = env.storage().instance().get(&Key::Count).unwrap();
        let pool = FactoryClient::new(&env, &p.factory)
            .deploy(&owner, &name, &salt(&env, &owner, n), &p.feed, &1_000_000, &4, &0);
        let blend = PoolClient::new(&env, &pool);
        let rc = ReserveConfig {
            index: 0,
            decimals: 7,
            c_factor: 7_500_000,
            l_factor: 9_500_000,
            util: 8_000_000,
            max_util: 9_000_000,
            r_base: 100_000,
            r_one: 400_000,
            r_two: 1_200_000,
            r_three: 5_000_000,
            reactivity: 20,
            supply_cap: 100_000_000 * ONE,
            enabled: true,
        };
        for asset in [&p.usdc, &p.xlm] {
            blend.queue_set_reserve(asset, &rc);
            blend.set_reserve(asset);
        }
        blend.set_status(&3);
        blend.update_status();
        let mut owned = owned_by(&env, &owner);
        if owned.len() == 4 {
            owned.pop_front();
        }
        owned.push_back(n);
        put(&env, &Key::Owned(owner.clone()), &owned);
        put(&env, &Key::Listing(n), &Listing { pool: pool.clone(), name, owner, open: false });
        put(&env, &Key::Place(pool.clone()), &n);
        env.storage().instance().set(&Key::Count, &(n + 1));
        pool
    }

    /// Step 2: the crowd saves $500,000 and borrows $425,000. Anyone can call it.
    pub fn open(env: Env, pool: Address) {
        let n = place(&env, &pool);
        let mut l: Listing = env.storage().persistent().get(&Key::Listing(n)).unwrap();
        if l.open {
            panic_with_error!(&env, MarketError::AlreadyOpen);
        }
        l.open = true;
        put(&env, &Key::Listing(n), &l);
        let p = parts(&env);
        let me = env.current_contract_address();
        TokenClient::new(&env, &p.usdc).mint(&me, &CROWD_SAVES);
        TokenClient::new(&env, &p.xlm).mint(&me, &CROWD_COLLATERAL);
        act(&env, &pool, SUPPLY, &p.usdc, CROWD_SAVES);
        act(&env, &pool, COLLATERAL, &p.xlm, CROWD_COLLATERAL);
        act(&env, &pool, BORROW, &p.usdc, CROWD_BORROWS);
    }

    /// The crowd takes out nearly all the cash. Returns how much.
    pub fn rush(env: Env, pool: Address) -> i128 {
        place(&env, &pool);
        let usdc = parts(&env).usdc;
        let blend = PoolClient::new(&env, &pool);
        let r = blend.get_reserve(&usdc);
        let (supplied, borrowed) = totals(&r);
        let ours = blend
            .get_positions(&env.current_contract_address())
            .supply
            .get(r.config.index)
            .unwrap_or(0)
            * r.data.b_rate
            / ONE_12;
        let must_stay = borrowed * 10_000 / (10_000 - RUSH_LEAVES);
        let amount = (supplied - must_stay).min(ours - ONE);
        if amount < ONE {
            panic_with_error!(&env, MarketError::NothingToDo);
        }
        act(&env, &pool, WITHDRAW, &usdc, amount);
        amount
    }

    /// Savers come back until 85% is lent out, not counting Lifeline's money,
    /// so Lifeline can take all of it home. Returns how much they brought.
    pub fn calm(env: Env, pool: Address, lifeline: Address) -> i128 {
        place(&env, &pool);
        let usdc = parts(&env).usdc;
        let blend = PoolClient::new(&env, &pool);
        let r = blend.get_reserve(&usdc);
        let (supplied, borrowed) = totals(&r);
        let theirs = blend.get_positions(&lifeline).supply.get(r.config.index).unwrap_or(0)
            * r.data.b_rate
            / ONE_12;
        let amount = borrowed * 10_000 / CALM_LENT - (supplied - theirs);
        if amount < ONE {
            panic_with_error!(&env, MarketError::NothingToDo);
        }
        TokenClient::new(&env, &usdc).mint(&env.current_contract_address(), &amount);
        act(&env, &pool, SUPPLY, &usdc, amount);
        amount
    }

    /// The newest pools first.
    pub fn list(env: Env, skip: u32, most: u32) -> Vec<Listing> {
        let n: u32 = env.storage().instance().get(&Key::Count).unwrap();
        let mut out = vec![&env];
        let end = n.saturating_sub(skip);
        for i in (end.saturating_sub(most.min(30))..end).rev() {
            if let Some(l) = env.storage().persistent().get::<_, Listing>(&Key::Listing(i)) {
                out.push_back(l);
            }
        }
        out
    }

    /// Everything the app shows:
    /// [time, notice, fund, pools, person, number of pools, cash promised to savers]. See `web/src/market.ts`.
    /// Shows the first three pools, every member, the newest few, and `who`'s own.
    /// Returns `most` pools after `skip`. A call that reads them all would go
    /// over the network's memory limit.
    pub fn look(
        env: Env,
        lifeline: Address,
        desk: Address,
        who: Address,
        skip: u32,
        most: u32,
    ) -> Vec<Val> {
        let p = parts(&env);
        let ask = |to: &Address, f: &str, args: Vec<Val>| -> Val {
            env.invoke_contract(to, &Symbol::new(&env, f), args)
        };
        // Void when the call fails, for example for a pool that isn't a member.
        let maybe = |to: &Address, f: &str, args: Vec<Val>| -> Val {
            match env.try_invoke_contract::<Val, soroban_sdk::Error>(to, &Symbol::new(&env, f), args) {
                Ok(Ok(v)) => v,
                _ => ().into_val(&env),
            }
        };
        let n: u32 = env.storage().instance().get(&Key::Count).unwrap();
        let members = LifelineClient::new(&env, &lifeline).list_members();
        let mut places: Vec<u32> = vec![&env];
        let mut add = |i: u32| {
            if i < n && !places.contains(i) {
                places.push_back(i);
            }
        };
        (0..3).for_each(&mut add);
        for m in members.iter() {
            if let Some(i) = env.storage().persistent().get(&Key::Place(m)) {
                add(i);
            }
        }
        (n.saturating_sub(4)..n).for_each(&mut add);
        owned_by(&env, &who).iter().for_each(&mut add);

        let mut pools: Vec<Val> = vec![&env];
        for i in places.iter().skip(skip as usize).take(most as usize) {
            let Some(l) = env.storage().persistent().get::<_, Listing>(&Key::Listing(i)) else { continue };
            let one: Vec<Val> = vec![&env, l.pool.to_val()];
            let mine: Vec<Val> = vec![&env, who.to_val(), l.pool.to_val()];
            let blend = PoolClient::new(&env, &l.pool);
            pools.push_back(
                vec![
                    &env,
                    l.clone().into_val(&env),
                    ask(&l.pool, "get_reserve", vec![&env, p.usdc.to_val()]),
                    ask(&l.pool, "get_reserve", vec![&env, p.xlm.to_val()]),
                    ask(&l.pool, "get_config", vec![&env]),
                    blend.get_positions(&who).into_val(&env),
                    maybe(&lifeline, "get_member", one.clone()),
                    maybe(&lifeline, "health", one.clone()),
                    maybe(&desk, "until", one),
                    ask(&lifeline, "get_cover", mine),
                ]
                .to_val(),
            );
        }
        let me: Vec<Val> = vec![&env, who.to_val()];
        vec![
            &env,
            env.ledger().timestamp().into_val(&env),
            ask(&lifeline, "get_config", vec![&env]),
            ask(&lifeline, "fund", vec![&env]),
            pools.to_val(),
            vec![
                &env,
                ask(&p.usdc, "balance", me.clone()),
                ask(&p.xlm, "balance", me.clone()),
                ask(&lifeline, "balance", me.clone()),
                ask(&lifeline, "get_exit", me),
            ]
            .to_val(),
            places.len().into_val(&env),
            ask(&lifeline, "promised", vec![&env]),
        ]
    }

    pub fn get_parts(env: Env) -> Parts {
        parts(&env)
    }
}

fn totals(r: &Reserve) -> (i128, i128) {
    (r.data.b_supply * r.data.b_rate / ONE_12, r.data.d_supply * r.data.d_rate / ONE_12 + 1)
}

fn parts(env: &Env) -> Parts {
    env.storage().instance().extend_ttl(30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
    env.storage().instance().get(&Key::Parts).unwrap()
}

fn owned_by(env: &Env, owner: &Address) -> Vec<u32> {
    env.storage().persistent().get(&Key::Owned(owner.clone())).unwrap_or_else(|| vec![env])
}

/// Which of our pools this is. Refuses pools the market didn't make.
fn place(env: &Env, pool: &Address) -> u32 {
    env.storage()
        .persistent()
        .get(&Key::Place(pool.clone()))
        .unwrap_or_else(|| panic_with_error!(env, MarketError::UnknownPool))
}

fn put<T: IntoVal<Env, Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    env.storage().persistent().extend_ttl(k, 30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
}

fn salt(env: &Env, owner: &Address, n: u32) -> BytesN<32> {
    let mut b: Bytes = owner.to_string().to_bytes();
    b.append(&Bytes::from_array(env, &n.to_be_bytes()));
    env.crypto().sha256(&b).to_bytes()
}

/// One step in a pool, as the crowd. Blend pulls deposits, so allow exactly that.
fn act(env: &Env, pool: &Address, kind: u32, asset: &Address, amount: i128) {
    let me = env.current_contract_address();
    if kind == SUPPLY || kind == COLLATERAL {
        env.authorize_as_current_contract(vec![
            env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: asset.clone(),
                    fn_name: Symbol::new(env, "transfer"),
                    args: (me.clone(), pool.clone(), amount).into_val(env),
                },
                sub_invocations: vec![env],
            }),
        ]);
    }
    let ask = Request { request_type: kind, address: asset.clone(), amount };
    PoolClient::new(env, pool).submit(&me, &me, &me, &vec![env, ask]);
}

// ------------------------------------------------- the contracts we talk to

#[contracttype]
#[derive(Clone)]
pub struct Request {
    pub request_type: u32,
    pub address: Address,
    pub amount: i128,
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

#[contracttype]
#[derive(Clone)]
pub struct Positions {
    pub liabilities: Map<u32, i128>,
    pub collateral: Map<u32, i128>,
    pub supply: Map<u32, i128>,
}

#[contractclient(name = "FactoryClient")]
#[allow(dead_code, clippy::too_many_arguments)]
pub trait Factory {
    fn deploy(
        e: Env,
        admin: Address,
        name: String,
        salt: BytesN<32>,
        oracle: Address,
        backstop_take_rate: u32,
        max_positions: u32,
        min_collateral: i128,
    ) -> Address;
}

#[contractclient(name = "PoolClient")]
#[allow(dead_code)]
pub trait Pool {
    fn queue_set_reserve(e: Env, asset: Address, metadata: ReserveConfig);
    fn set_reserve(e: Env, asset: Address) -> u32;
    fn set_status(e: Env, pool_status: u32);
    fn update_status(e: Env) -> u32;
    fn get_reserve(e: Env, asset: Address) -> Reserve;
    fn get_positions(e: Env, address: Address) -> Positions;
    fn submit(e: Env, from: Address, spender: Address, to: Address, requests: Vec<Request>) -> Positions;
}

#[contractclient(name = "TokenClient")]
#[allow(dead_code)]
pub trait Token {
    fn mint(e: Env, to: Address, amount: i128);
}

#[contractclient(name = "LifelineClient")]
#[allow(dead_code)]
pub trait Life {
    fn list_members(e: Env) -> Vec<Address>;
}
