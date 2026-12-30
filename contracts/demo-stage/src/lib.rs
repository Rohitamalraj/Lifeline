#![no_std]
//! Sets up a private bank run for each visitor of the website. Demo only.
//!
//! A visitor gets two fresh lending pools (Blend's real code), two price feeds
//! and their own Lifeline. Doing this from a contract takes a handful of
//! transactions instead of dozens, and the website needs no server or secret.
//!
//! This contract plays the council, the sponsor and the fund's depositor.
//! Asha, Ben, Chen and Dev are ordinary accounts that sign for themselves.
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error,
    token::TokenClient, vec, Address, Bytes, BytesN, ContractExecutable, Env, IntoVal, String, Symbol, Val, Vec,
};

const ONE: i128 = 10_000_000;
const DAY_LEDGERS: u32 = 17_280;
/// Seconds. New members wait twice this long. Real use would be days.
const NOTICE: u64 = 5;
const FUND: i128 = 500_000 * ONE;
const PLEDGE: i128 = 25_000 * ONE;
const FEES: i128 = 10_000 * ONE;
/// Reflector's prices have 14 decimals.
const DECIMALS: u32 = 14;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum StageError {
    AlreadyStarted = 1,
    NoRun = 2,
    WrongStep = 3,
    BadAmount = 4,
}

/// Things every run shares.
#[contracttype]
#[derive(Clone)]
pub struct Parts {
    pub usdc: Address,
    pub xlm: Address,
    pub factory: Address,
    pub insurance: Address,
    /// Real prices, from Reflector. The pools' own feed follows it, until the
    /// visitor fakes a price. Lifeline compares the two.
    pub real_feed: Address,
    pub oracle_wasm: BytesN<32>,
    pub lifeline_wasm: BytesN<32>,
}

/// One visitor's private world.
#[contracttype]
#[derive(Clone)]
pub struct Run {
    pub feed: Address,
    pub second_feed: Address,
    pub lifeline: Address,
    /// First the pool without Lifeline, then the one with it.
    pub pools: Vec<Address>,
    pub joined: bool,
}

#[contracttype]
enum Key {
    Parts,
    Run(Address),
}

#[contract]
pub struct DemoStage;

#[contractimpl]
impl DemoStage {
    pub fn __constructor(env: Env, parts: Parts) {
        env.storage().instance().set(&Key::Parts, &parts);
    }

    /// Step 1: a price feed that can be faked, and a Lifeline.
    pub fn begin(env: Env, owner: Address) -> Run {
        owner.require_auth();
        let key = Key::Run(owner.clone());
        if env.storage().persistent().has(&key) {
            panic_with_error!(&env, StageError::AlreadyStarted);
        }
        let p = parts(&env);
        let me = env.current_contract_address();
        let make = |n: u8, wasm: &BytesN<32>, args: Vec<Val>| {
            env.deployer()
                .with_current_contract(salt(&env, &owner, n))
                .deploy_contract(ContractExecutable::Wasm(wasm.clone()), args)
        };
        let feed = make(0, &p.oracle_wasm, (me.clone(), DECIMALS).into_val(&env));
        OracleClient::new(&env, &feed).follow(&p.real_feed);
        let second_feed = p.real_feed;
        let lifeline =
            make(2, &p.lifeline_wasm, (me, p.usdc, p.factory, NOTICE).into_val(&env));
        let run = Run { feed, second_feed, lifeline, pools: vec![&env], joined: false };
        save(&env, &owner, &run);
        run
    }

    /// Step 2, called twice: a lending pool from Blend's own factory.
    /// The visitor is the pool's admin, so their signature covers its setup.
    pub fn add_pool(env: Env, owner: Address) -> Address {
        owner.require_auth();
        let mut run = get(&env, &owner);
        let n = run.pools.len();
        check(&env, n < 2, StageError::WrongStep);
        let p = parts(&env);
        let name = if n == 0 { "Without Lifeline" } else { "With Lifeline" };
        let pool = FactoryClient::new(&env, &p.factory).deploy(
            &owner,
            &String::from_str(&env, name),
            &salt(&env, &owner, 3 + n as u8),
            &run.feed,
            &1_000_000,
            &4,
            &0,
        );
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
        run.pools.push_back(pool.clone());
        save(&env, &owner, &run);
        pool
    }

    /// Step 3: fund the visitor's Lifeline, and let the second pool join it.
    pub fn join(env: Env, owner: Address) {
        Self::fund(env, owner, false)
    }

    /// Or, instead of step 3: the pool's owner does nothing, and the savers in
    /// the second pool can buy their own cover.
    pub fn open(env: Env, owner: Address) {
        Self::fund(env, owner, true)
    }

    fn fund(env: Env, owner: Address, own_cover: bool) {
        let mut run = get(&env, &owner);
        check(&env, run.pools.len() == 2 && !run.joined, StageError::WrongStep);
        let p = parts(&env);
        let me = env.current_contract_address();
        TokenAdminClient::new(&env, &p.usdc).mint(&me, &(FUND + PLEDGE + FEES));
        let life = LifelineClient::new(&env, &run.lifeline);
        let pool = run.pools.get_unchecked(1);
        let terms = Terms {
            limit: 250_000 * ONE,
            pledge: PLEDGE,
            trigger_pct: 9_500_000,
            target_pct: 9_200_000,
            standby_bps: 100,
            use_bps: 500,
            max_gap_bps: 300,
            max_price_age: 3_600,
            term_secs: 86_400,
        };
        allow_transfer(&env, &p.usdc, &run.lifeline, FUND);
        life.deposit(&me, &FUND, &0);
        run.joined = true;
        save(&env, &owner, &run);
        if own_cover {
            let terms =
                Terms { limit: 240_000 * ONE, pledge: 0, standby_bps: 200, use_bps: 0, ..terms };
            life.offer(&pool, &p.insurance, &run.second_feed, &terms);
            return;
        }
        life.invite(&pool, &me, &p.insurance, &run.second_feed, &terms);
        allow_transfer(&env, &p.usdc, &run.lifeline, PLEDGE + FEES);
        life.join(&pool, &terms, &FEES);
    }

    /// A saver gets test USDC and deposits `amount` in each pool.
    pub fn save_in_both(env: Env, owner: Address, who: Address, amount: i128) {
        who.require_auth();
        check(&env, amount > 0 && amount <= 1_000_000 * ONE, StageError::BadAmount);
        let run = get(&env, &owner);
        let usdc = parts(&env).usdc;
        TokenAdminClient::new(&env, &usdc).mint(&who, &(2 * amount));
        for pool in run.pools.iter() {
            let ask = vec![&env, Request { request_type: 0, address: usdc.clone(), amount }];
            PoolClient::new(&env, &pool).submit(&who, &who, &who, &ask);
        }
    }

    /// Spending money, to pay for cover with.
    pub fn pocket_money(env: Env, who: Address) {
        who.require_auth();
        TokenAdminClient::new(&env, &parts(&env).usdc).mint(&who, &(1_000 * ONE));
    }

    /// Dev puts up 30,000,000 test XLM and borrows 900,000 USDC in each pool.
    /// Dev also gets 300,000 USDC to repay with later.
    pub fn borrow_in_both(env: Env, owner: Address, who: Address) {
        who.require_auth();
        let run = get(&env, &owner);
        let p = parts(&env);
        TokenAdminClient::new(&env, &p.xlm).mint(&who, &(60_000_000 * ONE));
        for pool in run.pools.iter() {
            let ask = vec![
                &env,
                Request { request_type: 2, address: p.xlm.clone(), amount: 30_000_000 * ONE },
                Request { request_type: 4, address: p.usdc.clone(), amount: 900_000 * ONE },
            ];
            PoolClient::new(&env, &pool).submit(&who, &who, &who, &ask);
        }
        TokenAdminClient::new(&env, &p.usdc).mint(&who, &(300_000 * ONE));
    }

    /// The attack button: make the pools' own feed say XLM is worth 100x.
    pub fn fake_price(env: Env, owner: Address, on: bool) {
        owner.require_auth();
        let xlm = parts(&env).xlm;
        let run = get(&env, &owner);
        let feed = OracleClient::new(&env, &run.feed);
        if on {
            let real = OracleClient::new(&env, &run.second_feed);
            let price = real.lastprice(&Asset::Stellar(xlm.clone())).unwrap().price;
            feed.set_price(&xlm, &(price * 100));
        } else {
            feed.clear_price(&xlm);
        }
    }

    pub fn get_parts(env: Env) -> Parts {
        parts(&env)
    }

    pub fn get_run(env: Env, owner: Address) -> Option<Run> {
        env.storage().persistent().get(&Key::Run(owner))
    }

    /// Everything the website shows, in one read:
    /// [time, reserve without, reserve with, health, member, fund, balances].
    pub fn look(env: Env, owner: Address, people: Vec<Address>) -> Vec<Val> {
        let run = get(&env, &owner);
        let usdc = parts(&env).usdc;
        let pool = run.pools.get_unchecked(1);
        let ask = |to: &Address, f: &str, args: Vec<Val>| -> Val {
            env.invoke_contract(to, &Symbol::new(&env, f), args)
        };
        let mut out: Vec<Val> = vec![&env, env.ledger().timestamp().into_val(&env)];
        for p in run.pools.iter() {
            out.push_back(ask(&p, "get_reserve", vec![&env, usdc.to_val()]));
        }
        out.push_back(ask(&run.lifeline, "health", vec![&env, pool.to_val()]));
        out.push_back(ask(&run.lifeline, "get_member", vec![&env, pool.to_val()]));
        out.push_back(ask(&run.lifeline, "fund", vec![&env]));
        let mut cash: Vec<i128> = vec![&env];
        for who in people.iter() {
            cash.push_back(TokenClient::new(&env, &usdc).balance(&who));
        }
        out.push_back(cash.to_val());
        out
    }
}

fn check(env: &Env, ok: bool, e: StageError) {
    if !ok {
        panic_with_error!(env, e);
    }
}

fn parts(env: &Env) -> Parts {
    env.storage().instance().extend_ttl(30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
    env.storage().instance().get(&Key::Parts).unwrap()
}

fn get(env: &Env, owner: &Address) -> Run {
    env.storage()
        .persistent()
        .get(&Key::Run(owner.clone()))
        .unwrap_or_else(|| panic_with_error!(env, StageError::NoRun))
}

fn save(env: &Env, owner: &Address, run: &Run) {
    env.storage().persistent().set(&Key::Run(owner.clone()), run);
}

/// A different salt for every contract of every visitor.
fn salt(env: &Env, owner: &Address, n: u8) -> BytesN<32> {
    let mut b: Bytes = owner.to_string().to_bytes();
    b.push_back(n);
    env.crypto().sha256(&b).to_bytes()
}

/// Let Lifeline pull `amount` from this contract, once.
fn allow_transfer(env: &Env, token: &Address, to: &Address, amount: i128) {
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: token.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (env.current_contract_address(), to.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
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

/// Same fields as Lifeline's own `Terms`.
#[contracttype]
#[derive(Clone)]
pub struct Terms {
    pub limit: i128,
    pub pledge: i128,
    pub trigger_pct: i128,
    pub target_pct: i128,
    pub standby_bps: u32,
    pub use_bps: u32,
    pub max_gap_bps: u32,
    pub max_price_age: u64,
    pub term_secs: u64,
}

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
    fn submit(e: Env, from: Address, spender: Address, to: Address, requests: Vec<Request>) -> Val;
}

#[contractclient(name = "LifelineClient")]
#[allow(dead_code)]
pub trait Life {
    fn deposit(e: Env, from: Address, amount: i128, min_shares: i128) -> i128;
    fn invite(
        e: Env,
        pool: Address,
        sponsor: Address,
        insurance: Address,
        second_feed: Address,
        terms: Terms,
    );
    fn join(e: Env, pool: Address, terms: Terms, fees: i128);
    fn offer(e: Env, pool: Address, insurance: Address, second_feed: Address, terms: Terms);
}

#[contractclient(name = "OracleClient")]
#[allow(dead_code)]
pub trait Oracle {
    fn set_price(e: Env, asset: Address, price: i128);
    fn clear_price(e: Env, asset: Address);
    fn follow(e: Env, source: Address);
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}

#[contractclient(name = "TokenAdminClient")]
#[allow(dead_code)]
pub trait TokenAdmin {
    fn mint(e: Env, to: Address, amount: i128);
}
