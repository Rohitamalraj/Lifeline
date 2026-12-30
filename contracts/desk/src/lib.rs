#![no_std]
//! The joining desk: Lifeline's council, run by fixed rules instead of people.
//!
//! Lifeline only lets its council invite pools and stop help. Here the council
//! is this contract. A pool's owner applies, the rules below decide at once,
//! and nobody can be favoured or turned away by hand.
//!
//! A pool can also be opened to its savers, so each can buy their own cover.
//! Anyone may ask for that. The pool's owner isn't needed.
//!
//! Membership through the desk runs out after `stay_secs`. Then anyone can
//! call `close`, which frees the place for another pool.
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, Address, Env, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const ONE_7: i128 = 10_000_000;
const ONE_12: i128 = 1_000_000_000_000;
/// A loan can be at most this share of its collateral.
const MAX_LOAN_PCT: i128 = 8_000_000;
/// The safety deposit, in basis points of the limit.
const PLEDGE_BPS: i128 = 1_000;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum DeskError {
    NotReady = 101,
    AlreadyReady = 102,
    /// Only the pool's own admin can apply.
    NotPoolAdmin = 103,
    /// The limit is outside what the desk offers.
    BadLimit = 104,
    /// The pool uses a price feed the desk doesn't know.
    UnknownFeed = 105,
    /// The pool is on ice or frozen, or the asset is switched off.
    PoolStopped = 106,
    /// Borrowers could take the help.
    BorrowCapTooHigh = 107,
    /// The pool lends too much against its collateral.
    RiskyLoans = 108,
    /// The membership hasn't run out yet.
    TooEarly = 109,
    /// Too little is saved in the pool to be worth a place.
    TooSmall = 110,
}

#[contracttype]
#[derive(Clone)]
pub struct Rules {
    /// Set up the desk. Can't change anything afterwards.
    pub founder: Address,
    pub cash: Address,
    /// The one price feed a pool may use, and the one it's compared with.
    pub feed: Address,
    pub second_feed: Address,
    pub insurance: Address,
    pub min_limit: i128,
    pub max_limit: i128,
    pub stay_secs: u64,
    /// The most cover savers in one open pool can buy between them.
    pub open_limit: i128,
    /// How much must be saved in a pool before it can be opened to savers.
    pub min_saved: i128,
}

/// Same fields as Lifeline's own `Terms`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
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
enum Key {
    Rules,
    Lifeline,
    /// When a pool's membership runs out.
    Until(Address),
}

#[contractevent]
pub struct Approved {
    #[topic]
    pub pool: Address,
    pub sponsor: Address,
    pub limit: i128,
    pub until: u64,
}

#[contract]
pub struct Desk;

#[contractimpl]
impl Desk {
    pub fn __constructor(env: Env, rules: Rules) {
        env.storage().instance().set(&Key::Rules, &rules);
    }

    /// Point the desk at the Lifeline it serves. Works once.
    pub fn open(env: Env, lifeline: Address) {
        rules(&env).founder.require_auth();
        need(&env, !env.storage().instance().has(&Key::Lifeline), DeskError::AlreadyReady);
        env.storage().instance().set(&Key::Lifeline, &lifeline);
    }

    /// The terms every pool gets for a given limit.
    pub fn terms(_env: Env, limit: i128) -> Terms {
        Terms {
            limit,
            pledge: limit * PLEDGE_BPS / 10_000,
            trigger_pct: 9_500_000,
            target_pct: 9_200_000,
            standby_bps: 100,
            use_bps: 500,
            max_gap_bps: 300,
            max_price_age: 3_600,
            term_secs: 7 * 86_400,
        }
    }

    /// The terms for a pool that's open to its savers. `standby_bps` is what
    /// cover costs a year.
    pub fn open_terms(env: Env) -> Terms {
        let limit = rules(&env).open_limit;
        Terms { pledge: 0, standby_bps: 200, use_bps: 0, ..Self::terms(env, limit) }
    }

    /// Anyone can ask to open a pool to its savers. The same rules decide.
    pub fn offer(env: Env, caller: Address, pool: Address) -> Terms {
        caller.require_auth();
        let r = rules(&env);
        let terms = Self::open_terms(env.clone());
        check_pool(&env, &r, &pool, &terms);
        let d = PoolClient::new(&env, &pool).get_reserve(&r.cash).data;
        let saved = d.b_supply * d.b_rate / ONE_12;
        need(&env, saved >= r.min_saved, DeskError::TooSmall);
        life(&env).offer(&pool, &r.insurance, &r.second_feed, &terms);
        approve(&env, &r, pool, caller, &terms);
        terms
    }

    /// A pool's admin asks to join. If the rules allow it, Lifeline's invitation
    /// goes out in the same call. The admin then calls `join` on Lifeline.
    pub fn apply(env: Env, sponsor: Address, pool: Address, limit: i128) -> Terms {
        sponsor.require_auth();
        let r = rules(&env);
        need(&env, limit >= r.min_limit && limit <= r.max_limit, DeskError::BadLimit);
        let blend = PoolClient::new(&env, &pool);
        need(&env, blend.get_admin() == sponsor, DeskError::NotPoolAdmin);
        let terms = Self::terms(env.clone(), limit);
        check_pool(&env, &r, &pool, &terms);
        // Lifeline itself checks that Blend's factory made the pool.
        life(&env).invite(&pool, &sponsor, &r.insurance, &r.second_feed, &terms);
        approve(&env, &r, pool, sponsor, &terms);
        terms
    }

    /// Anyone can end a membership that has run out. The sponsor gets their
    /// deposit back through Lifeline's `leave` once all money is home.
    pub fn close(env: Env, pool: Address) {
        need(&env, env.ledger().timestamp() >= Self::until(env.clone(), pool.clone()), DeskError::TooEarly);
        life(&env).stop(&env.current_contract_address(), &pool);
    }

    /// When a pool's membership runs out, in Unix seconds.
    pub fn until(env: Env, pool: Address) -> u64 {
        env.storage().persistent().get(&Key::Until(pool)).unwrap_or(u64::MAX)
    }

    pub fn get_rules(env: Env) -> Rules {
        rules(&env)
    }
}

fn need(env: &Env, ok: bool, e: DeskError) {
    if !ok {
        panic_with_error!(env, e);
    }
}

/// What every pool must pass, whoever pays for the cover.
fn check_pool(env: &Env, r: &Rules, pool: &Address, terms: &Terms) {
    let blend = PoolClient::new(env, pool);
    let cfg = blend.get_config();
    need(env, cfg.oracle == r.feed, DeskError::UnknownFeed);
    need(env, cfg.status <= 1, DeskError::PoolStopped);
    for asset in blend.get_reserve_list().iter() {
        let c = blend.get_reserve(&asset).config;
        let loan = c.c_factor as i128 * c.l_factor as i128 / ONE_7;
        need(env, loan <= MAX_LOAN_PCT, DeskError::RiskyLoans);
        if asset == r.cash {
            need(env, c.enabled, DeskError::PoolStopped);
            need(env, c.max_util as i128 <= terms.target_pct, DeskError::BorrowCapTooHigh);
        }
    }
}

fn approve(env: &Env, r: &Rules, pool: Address, sponsor: Address, terms: &Terms) {
    let until = if sponsor == r.founder {
        u64::MAX
    } else {
        env.ledger().timestamp() + r.stay_secs
    };
    let key = Key::Until(pool.clone());
    env.storage().persistent().set(&key, &until);
    env.storage().persistent().extend_ttl(&key, 30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
    Approved { pool, sponsor, limit: terms.limit, until }.publish(env);
}

fn rules(env: &Env) -> Rules {
    env.storage().instance().extend_ttl(30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
    env.storage().instance().get(&Key::Rules).unwrap()
}

fn life(env: &Env) -> LifelineClient<'_> {
    let at: Address = env
        .storage()
        .instance()
        .get(&Key::Lifeline)
        .unwrap_or_else(|| panic_with_error!(env, DeskError::NotReady));
    LifelineClient::new(env, &at)
}

// ------------------------------------------------- the contracts we talk to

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

#[contractclient(name = "PoolClient")]
#[allow(dead_code)]
pub trait Pool {
    fn get_admin(e: Env) -> Address;
    fn get_config(e: Env) -> PoolConfig;
    fn get_reserve_list(e: Env) -> Vec<Address>;
    fn get_reserve(e: Env, asset: Address) -> Reserve;
}

#[contractclient(name = "LifelineClient")]
#[allow(dead_code)]
pub trait Life {
    fn invite(
        e: Env,
        pool: Address,
        sponsor: Address,
        insurance: Address,
        second_feed: Address,
        terms: Terms,
    );
    fn offer(e: Env, pool: Address, insurance: Address, second_feed: Address, terms: Terms);
    fn stop(e: Env, caller: Address, pool: Address);
}
