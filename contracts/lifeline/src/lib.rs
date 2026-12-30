#![no_std]
//! Lifeline: a shared emergency fund for lending pools.
//!
//! Pools join before a crisis and pay a standby fee. When a member pool runs
//! short of cash, Lifeline deposits into it so people can still withdraw.
//! It takes the money back, with interest, once borrowers repay.
//!
//! There are two kinds of cover. A pool's owner can pay for everyone in it
//! (`join`). Or the pool is open to savers, and each one pays for their own
//! withdrawal (`cover`). Every dollar promised to a saver is set aside in cash.
//!
//! There is no upgrade function and nobody can move the fund's money by hand.
//! The council can only invite pools and stop new help.
mod outside;
#[cfg(test)]
mod test;

use outside::*;
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    vec, Address, Env, IntoVal, Symbol, Vec,
};

const DAY_LEDGERS: u32 = 17_280;
const YEAR: i128 = 31_536_000;
const BPS: i128 = 10_000;
/// Pools that can be members at once. Keeps every call cheap.
const MAX_MEMBERS: u32 = 8;
/// Assets a member pool may list. We check a price for each.
const MAX_ASSETS: u32 = 8;
/// One pool can never hold more than half of the fund.
const MAX_SHARE_BPS: i128 = 5_000;
/// The safety deposit is at least a tenth of the limit.
const MIN_PLEDGE_BPS: i128 = 1_000;
/// Stop helping when 30% of a pool's insurers have asked to leave.
const MAX_INSURERS_LEAVING: i128 = 3_000_000;
/// Smallest units Blend's rounding can cost us on the way in and out.
const ROUNDING: i128 = 2;
/// Stops the first depositor from distorting the share price.
const EXTRA_SHARES: i128 = 1_000;
const DAY: u64 = 86_400;
/// How long a saver can buy cover for. Backers' cash is tied up that long.
const MAX_COVER: u64 = 90 * DAY;
/// Smallest cover, $10, so nobody can fill the books with dust.
const MIN_COVER: i128 = 100_000_000;
/// One saver can take at most a quarter of what a pool offers.
const MAX_PERSON_BPS: i128 = 2_500;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    BadAmount = 1,
    BadTerms = 2,
    NotBlendPool = 3,
    AlreadyMember = 4,
    NotMember = 5,
    Full = 6,
    WrongStage = 7,
    TooEarly = 8,
    StillOwes = 9,
    NotEnoughCash = 10,
    BelowMinimum = 11,
    Refused = 12,
    NotNeeded = 13,
    NothingToTake = 14,
    NoExit = 15,
    /// They have cover here already. It can be made longer, not bigger.
    AlreadyCovered = 16,
    NotCovered = 17,
    /// The pool is short by more than their cover.
    CoverTooSmall = 18,
}

/// Why a pool can or can't be helped right now.
#[contracttype]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum Health {
    Ok = 0,
    NotActive = 1,
    FeesEmpty = 2,
    Overdue = 3,
    PoolStopped = 4,
    BorrowCapTooHigh = 5,
    BadDebt = 6,
    InsurersLeaving = 7,
    PriceMismatch = 8,
}

#[contracttype]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum Stage {
    Invited = 0,
    Joined = 1,
    Stopped = 2,
    /// Savers buy their own cover. The pool's owner isn't involved.
    Open = 3,
}

/// Percentages called `*_pct` have 7 decimals like Blend: 9200000 is 92%.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Terms {
    /// Most cash this pool can hold at once.
    pub limit: i128,
    /// Safety deposit. Pays for losses before the fund does.
    pub pledge: i128,
    /// Help starts when this share of the pool is lent out.
    pub trigger_pct: i128,
    /// Help brings the pool back to this share.
    pub target_pct: i128,
    /// Yearly fee on the limit, in basis points.
    pub standby_bps: u32,
    /// Extra yearly fee on money in use.
    pub use_bps: u32,
    /// How far the pool's prices may differ from the second feed.
    pub max_gap_bps: u32,
    pub max_price_age: u64,
    /// How long money can stay out before the safety deposit is taken.
    pub term_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Member {
    pub sponsor: Address,
    /// The pool's own insurance contract.
    pub insurance: Address,
    pub second_feed: Address,
    pub terms: Terms,
    pub stage: Stage,
    pub active_from: u64,
    /// Set when the sponsor gives notice. 0 means no notice given.
    pub ends_at: u64,
    pub pledge: i128,
    pub fees: i128,
    pub fees_at: u64,
    /// The fund's cash still out in this pool.
    pub principal: i128,
    /// Safety deposit already used to repay the fund.
    pub covered: i128,
    /// Our deposit in the pool, in the pool's own share units.
    pub pool_shares: i128,
    pub due: u64,
    /// Cash set aside for savers who bought their own cover here.
    pub promised: i128,
}

/// One saver's own cover in one pool.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Cover {
    /// The most Lifeline will still add for them.
    pub amount: i128,
    pub starts_at: u64,
    pub ends_at: u64,
}

/// Fees savers paid upfront, moving into the fund as time passes.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Unearned {
    pub left: i128,
    pub at: u64,
    pub ends_at: u64,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub council: Address,
    pub cash: Address,
    pub factory: Address,
    pub notice_secs: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Exit {
    pub shares: i128,
    pub ready_at: u64,
}

#[contracttype]
enum Key {
    Config,
    Idle,
    Shares,
    Members,
    Member(Address),
    Balance(Address),
    Exit(Address),
    /// The pool, then the saver.
    Cover(Address, Address),
    Promised,
    Unearned,
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub from: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent]
pub struct Redeemed {
    #[topic]
    pub to: Address,
    pub amount: i128,
    pub shares: i128,
}

#[contractevent]
pub struct MemberChanged {
    #[topic]
    pub pool: Address,
    pub stage: Stage,
    pub ends_at: u64,
}

#[contractevent]
pub struct Helped {
    #[topic]
    pub pool: Address,
    pub amount: i128,
    pub total_out: i128,
}

#[contractevent]
pub struct Recovered {
    #[topic]
    pub pool: Address,
    pub amount: i128,
    pub still_out: i128,
}

#[contractevent]
pub struct PledgeUsed {
    #[topic]
    pub pool: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Covered {
    #[topic]
    pub who: Address,
    pub pool: Address,
    pub amount: i128,
    pub ends_at: u64,
}

#[contractevent]
pub struct CoverUsed {
    #[topic]
    pub who: Address,
    pub pool: Address,
    pub amount: i128,
}

#[contract]
pub struct Lifeline;

#[contractimpl]
impl Lifeline {
    /// `factory` is Blend's pool factory. `notice_secs` is how long depositors
    /// wait to leave. New members wait twice as long before they can get help,
    /// so a depositor who dislikes a new pool can get out first.
    pub fn __constructor(
        env: Env,
        council: Address,
        cash: Address,
        factory: Address,
        notice_secs: u64,
    ) {
        let s = env.storage().instance();
        s.set(&Key::Config, &Config { council, cash, factory, notice_secs });
        s.set(&Key::Idle, &0i128);
        s.set(&Key::Shares, &0i128);
        s.set(&Key::Members, &Vec::<Address>::new(&env));
    }

    // ---------------------------------------------------------------- fund

    /// Add cash to the fund. Returns the shares received.
    pub fn deposit(env: Env, from: Address, amount: i128, min_shares: i128) -> i128 {
        from.require_auth();
        need(&env, amount > 0, Error::BadAmount);
        settle_all_fees(&env);
        let (_, high) = fund_value(&env);
        let supply = total_shares(&env);
        let shares = amount * (supply + EXTRA_SHARES) / (high + 1);
        need(&env, shares > 0 && shares >= min_shares, Error::BelowMinimum);
        pull(&env, &from, amount);
        add_idle(&env, amount);
        set_shares(&env, supply + shares);
        set_balance(&env, &from, balance_of(&env, &from) + shares);
        Deposited { from, amount, shares }.publish(&env);
        shares
    }

    /// Start leaving the fund. The shares still earn, and still take losses,
    /// until they are redeemed. After the notice there is a window half as long
    /// to redeem in, so nobody can keep a permanent exit ticket.
    /// Calling again replaces the earlier request.
    pub fn request_exit(env: Env, from: Address, shares: i128) -> Exit {
        from.require_auth();
        need(&env, shares > 0 && shares <= balance_of(&env, &from), Error::BadAmount);
        let exit = Exit { shares, ready_at: now(&env) + config(&env).notice_secs };
        put(&env, &Key::Exit(from), &exit);
        exit
    }

    /// Finish leaving after the notice period. Pays from cash on hand.
    pub fn redeem(env: Env, from: Address, shares: i128, min_out: i128) -> i128 {
        from.require_auth();
        let key = Key::Exit(from.clone());
        let mut exit: Exit =
            read(&env, &key).unwrap_or_else(|| panic_with_error!(&env, Error::NoExit));
        need(&env, now(&env) >= exit.ready_at, Error::TooEarly);
        let window = config(&env).notice_secs / 2;
        need(&env, now(&env) <= exit.ready_at + window, Error::NoExit);
        need(&env, shares > 0 && shares <= exit.shares, Error::BadAmount);
        settle_all_fees(&env);
        let (low, _) = fund_value(&env);
        let supply = total_shares(&env);
        let amount = shares * (low + 1) / (supply + EXTRA_SHARES);
        need(&env, amount > 0 && amount >= min_out, Error::BelowMinimum);
        need(&env, amount <= free_cash(&env), Error::NotEnoughCash);
        exit.shares -= shares;
        if exit.shares == 0 {
            env.storage().persistent().remove(&key);
        } else {
            put(&env, &key, &exit);
        }
        set_balance(&env, &from, balance_of(&env, &from) - shares);
        set_shares(&env, supply - shares);
        add_idle(&env, -amount);
        push(&env, &from, amount);
        Redeemed { to: from, amount, shares }.publish(&env);
        amount
    }

    // ------------------------------------------------------------- members

    /// Council only. Offer terms to a pool made by Blend's own factory.
    pub fn invite(
        env: Env,
        pool: Address,
        sponsor: Address,
        insurance: Address,
        second_feed: Address,
        terms: Terms,
    ) {
        let cfg = config(&env);
        cfg.council.require_auth();
        check_terms(&env, &terms, MIN_PLEDGE_BPS);
        check_pool(&env, &cfg, &pool, &second_feed);
        let m = new_member(sponsor, insurance, second_feed, terms, Stage::Invited);
        save(&env, &pool, &m);
        MemberChanged { pool, stage: Stage::Invited, ends_at: 0 }.publish(&env);
    }

    /// Council only. Let savers in this pool buy their own cover. The pool's
    /// owner doesn't have to do anything, so there is no safety deposit and the
    /// fund carries the whole risk. `standby_bps` is the yearly price.
    pub fn offer(
        env: Env,
        pool: Address,
        insurance: Address,
        second_feed: Address,
        terms: Terms,
    ) {
        let cfg = config(&env);
        cfg.council.require_auth();
        check_terms(&env, &terms, 0);
        need(&env, terms.pledge == 0 && terms.use_bps == 0, Error::BadTerms);
        check_pool(&env, &cfg, &pool, &second_feed);
        add_member(&env, &pool);
        let m = new_member(cfg.council, insurance, second_feed, terms, Stage::Open);
        save(&env, &pool, &m);
        MemberChanged { pool, stage: Stage::Open, ends_at: 0 }.publish(&env);
    }

    /// The sponsor accepts, locks the safety deposit and prepays fees.
    pub fn join(env: Env, pool: Address, terms: Terms, fees: i128) {
        let mut m = member(&env, &pool);
        m.sponsor.require_auth();
        need(&env, m.stage == Stage::Invited, Error::WrongStage);
        // Signing the terms again stops them changing just before joining.
        need(&env, terms == m.terms, Error::BadTerms);
        need(&env, fees > 0, Error::BadAmount);
        add_member(&env, &pool);
        pull(&env, &m.sponsor, terms.pledge + fees);
        m.stage = Stage::Joined;
        m.active_from = now(&env) + 2 * config(&env).notice_secs;
        m.fees_at = m.active_from;
        m.pledge = terms.pledge;
        m.fees = fees;
        save(&env, &pool, &m);
        MemberChanged { pool, stage: Stage::Joined, ends_at: 0 }.publish(&env);
    }

    /// Anyone can top up a member's fees.
    pub fn add_fees(env: Env, from: Address, pool: Address, amount: i128) {
        from.require_auth();
        need(&env, amount > 0, Error::BadAmount);
        let mut m = member(&env, &pool);
        need(&env, m.stage == Stage::Joined, Error::WrongStage);
        settle_fees(&env, &mut m);
        pull(&env, &from, amount);
        m.fees += amount;
        save(&env, &pool, &m);
    }

    /// Stop new help. The council can do it at once. A sponsor has to give
    /// notice, so users aren't left without cover overnight. Money already out
    /// stays protected by the safety deposit until it is back.
    /// In an open pool this only ends sales. Cover already sold still counts.
    pub fn stop(env: Env, caller: Address, pool: Address) {
        caller.require_auth();
        let mut m = member(&env, &pool);
        need(&env, caller == m.sponsor || caller == config(&env).council, Error::NotMember);
        let open = m.stage == Stage::Open && m.ends_at == 0;
        need(&env, m.stage == Stage::Joined || open, Error::WrongStage);
        settle_fees(&env, &mut m);
        if open {
            m.ends_at = now(&env);
        } else if caller == config(&env).council {
            m.stage = Stage::Stopped;
        } else {
            need(&env, m.ends_at == 0, Error::WrongStage);
            m.ends_at = now(&env) + config(&env).notice_secs;
        }
        save(&env, &pool, &m);
        MemberChanged { pool, stage: m.stage, ends_at: m.ends_at }.publish(&env);
    }

    /// After stopping, once all money is back, return the rest to the sponsor.
    pub fn leave(env: Env, pool: Address) -> i128 {
        let mut m = member(&env, &pool);
        need(&env, m.stage == Stage::Stopped || ended(&env, &m), Error::WrongStage);
        let clear = m.principal == 0 && m.pool_shares == 0 && m.promised == 0;
        need(&env, clear, Error::StillOwes);
        settle_fees(&env, &mut m);
        let back = m.pledge + m.fees;
        let mut list = members(&env);
        if let Some(i) = list.first_index_of(&pool) {
            list.remove(i);
        }
        set_members(&env, &list);
        env.storage().persistent().remove(&Key::Member(pool));
        if back > 0 {
            push(&env, &m.sponsor, back);
        }
        back
    }

    // -------------------------------------------------------- your own cover

    /// Buy cover for yourself in an open pool, paid upfront. If the pool is
    /// short when you withdraw, Lifeline adds up to `amount`. It starts after
    /// a short wait, so nobody can buy it once a panic has begun.
    /// Calling again with the same amount makes it last `secs` longer.
    pub fn cover(env: Env, who: Address, pool: Address, amount: i128, secs: u64) -> Cover {
        who.require_auth();
        let mut m = member(&env, &pool);
        need(&env, m.stage == Stage::Open && m.ends_at == 0, Error::WrongStage);
        let most = m.terms.limit * MAX_PERSON_BPS / BPS;
        need(&env, amount >= MIN_COVER && amount <= most, Error::BadAmount);
        need(&env, secs >= DAY && secs <= MAX_COVER, Error::BadAmount);
        let r = reserve(&env, &pool);
        let calm = r.borrowed() * ONE_7 < r.supplied() * m.terms.trigger_pct;
        need(&env, calm && health_of(&env, &pool, &m, &r) == Health::Ok, Error::Refused);

        settle_unearned(&env);
        let t = now(&env);
        let key = Key::Cover(pool.clone(), who.clone());
        let c = match read::<Cover>(&env, &key) {
            Some(old) if t < old.ends_at => {
                need(&env, amount == old.amount, Error::AlreadyCovered);
                let ends_at = old.ends_at + secs;
                need(&env, ends_at - t <= MAX_COVER, Error::BadAmount);
                Cover { ends_at, ..old }
            }
            old => {
                promise(&env, &mut m, -old.map_or(0, |c| c.amount));
                // Only promise cash that is really here and not promised yet.
                need(&env, amount <= free_cash(&env), Error::NotEnoughCash);
                promise(&env, &mut m, amount);
                let (low, _) = fund_value(&env);
                let held = m.promised + m.principal;
                need(&env, held <= m.terms.limit, Error::Full);
                need(&env, held <= low * MAX_SHARE_BPS / BPS, Error::Full);
                let starts_at = t + cover_wait(&env);
                Cover { amount, starts_at, ends_at: starts_at + secs }
            }
        };
        let price = cover_price(&m, amount, secs);
        pull(&env, &who, price);
        let mut u = unearned(&env);
        u = Unearned { left: u.left + price, at: t, ends_at: u.ends_at.max(c.ends_at) };
        env.storage().instance().set(&Key::Unearned, &u);
        put(&env, &key, &c);
        save(&env, &pool, &m);
        Covered { who, pool, amount, ends_at: c.ends_at }.publish(&env);
        c
    }

    /// Give up your cover early, without a refund. Once it has run out, anyone
    /// can do this, which frees the cash that was set aside.
    pub fn end_cover(env: Env, who: Address, pool: Address) {
        let key = Key::Cover(pool.clone(), who.clone());
        let c: Cover =
            read(&env, &key).unwrap_or_else(|| panic_with_error!(&env, Error::NotCovered));
        if now(&env) < c.ends_at {
            who.require_auth();
        }
        let mut m = member(&env, &pool);
        promise(&env, &mut m, -c.amount);
        save(&env, &pool, &m);
        env.storage().persistent().remove(&key);
    }

    /// What `cover` would cost.
    pub fn price(env: Env, pool: Address, amount: i128, secs: u64) -> i128 {
        cover_price(&member(&env, &pool), amount, secs)
    }

    pub fn get_cover(env: Env, who: Address, pool: Address) -> Option<Cover> {
        read(&env, &Key::Cover(pool, who))
    }

    /// Cash set aside for everyone who bought cover. Never more than the cash
    /// on hand.
    pub fn promised(env: Env) -> i128 {
        promised(&env)
    }

    /// Prepaid cover fees that aren't the fund's yet.
    pub fn unearned(env: Env) -> i128 {
        unearned(&env).left
    }

    // ---------------------------------------------------------------- help

    /// Anyone can call this when a member pool is short of cash.
    pub fn help(env: Env, pool: Address) -> i128 {
        let mut m = member(&env, &pool);
        let amount = add_cash(&env, &pool, &mut m, 0);
        need(&env, amount > 0, Error::NotNeeded);
        save(&env, &pool, &m);
        amount
    }

    /// Withdraw your own deposit from a pool, with Lifeline filling the gap
    /// in the same transaction. Returns how much Lifeline added.
    /// In an open pool this uses your own cover, and only when it's needed.
    /// Works for deposits that aren't being used as collateral.
    pub fn withdraw_with_help(env: Env, user: Address, pool: Address, amount: i128) -> i128 {
        user.require_auth();
        need(&env, amount > 0, Error::BadAmount);
        let mut m = member(&env, &pool);
        // Never add cash for more than this person really has in the pool.
        let r = reserve(&env, &pool);
        let theirs = PoolClient::new(&env, &pool)
            .get_positions(&user)
            .supply
            .get(r.config.index)
            .unwrap_or(0);
        let real = amount.min(r.value_of(theirs));
        need(&env, real > 0, Error::NothingToTake);
        let added = if m.stage == Stage::Open {
            use_cover(&env, &pool, &mut m, &r, &user, real)
        } else {
            add_cash(&env, &pool, &mut m, real)
        };
        save(&env, &pool, &m);
        // Pass on the amount they signed for, not `real`. That one grows with
        // interest every second, so their signature would no longer match.
        // Blend stops at their real balance by itself.
        let ask = Request { request_type: WITHDRAW, address: config(&env).cash, amount };
        PoolClient::new(&env, &pool).submit(&user, &user, &user, &vec![&env, ask]);
        added
    }

    /// Anyone can bring money home once the pool can spare it.
    pub fn recover(env: Env, pool: Address) -> i128 {
        let mut m = member(&env, &pool);
        need(&env, m.pool_shares > 0, Error::NothingToTake);
        settle_fees(&env, &mut m);
        let r = reserve(&env, &pool);
        let mine = r.value_of(m.pool_shares);
        // Leave the pool no fuller than the target.
        let must_stay = ceil_div(r.borrowed() * ONE_7, m.terms.target_pct);
        let amount = mine.min(r.supplied() - must_stay);
        need(&env, amount > 0, Error::NothingToTake);

        let me = env.current_contract_address();
        let cash = token::TokenClient::new(&env, &config(&env).cash);
        let before = cash.balance(&me);
        // Asking for more than we hold makes Blend close the position fully.
        let ask_for = if amount == mine { mine + 2 } else { amount };
        let ask =
            Request { request_type: WITHDRAW, address: cash.address.clone(), amount: ask_for };
        let p = PoolClient::new(&env, &pool).submit(&me, &me, &me, &vec![&env, ask]);
        m.pool_shares = p.supply.get(r.config.index).unwrap_or(0);
        let got = cash.balance(&me) - before;

        // First the fund's own money, then the sponsor's, then interest.
        let to_fund = got.min(m.principal);
        m.principal -= to_fund;
        let to_sponsor = (got - to_fund).min(m.covered);
        m.covered -= to_sponsor;
        m.pledge += to_sponsor;
        add_idle(&env, got - to_sponsor);
        if m.pool_shares == 0 && m.principal <= ROUNDING {
            // Blend rounds in its own favour. That isn't a loss.
            m.principal = 0;
        }
        if m.pool_shares == 0 && m.principal > 0 {
            // The pool lost money. The safety deposit pays what it can.
            use_pledge(&env, &pool, &mut m);
            m.principal = 0;
        }
        if m.principal == 0 {
            m.due = 0;
        }
        save(&env, &pool, &m);
        Recovered { pool, amount: got, still_out: m.principal }.publish(&env);
        got
    }

    /// Take the safety deposit when money is late or the pool lost some of it.
    pub fn take_pledge(env: Env, pool: Address) -> i128 {
        let mut m = member(&env, &pool);
        settle_fees(&env, &mut m);
        let lost = reserve(&env, &pool).value_of(m.pool_shares) + ROUNDING < m.principal;
        need(&env, overdue(&env, &m) || lost, Error::TooEarly);
        let paid = use_pledge(&env, &pool, &mut m);
        need(&env, paid > 0, Error::NothingToTake);
        save(&env, &pool, &m);
        paid
    }

    // --------------------------------------------------------------- views

    /// Would Lifeline help this pool right now, and if not, why not?
    pub fn health(env: Env, pool: Address) -> Health {
        let mut m = member(&env, &pool);
        settle_fees_only(&env, &mut m);
        health_of(&env, &pool, &m, &reserve(&env, &pool))
    }

    pub fn get_config(env: Env) -> Config {
        config(&env)
    }

    pub fn get_member(env: Env, pool: Address) -> Member {
        member(&env, &pool)
    }

    pub fn list_members(env: Env) -> Vec<Address> {
        members(&env)
    }

    /// Cash on hand, cautious total, full total, and number of shares.
    pub fn fund(env: Env) -> (i128, i128, i128, i128) {
        let (low, high) = fund_value(&env);
        (idle(&env), low, high, total_shares(&env))
    }

    pub fn balance(env: Env, who: Address) -> i128 {
        balance_of(&env, &who)
    }

    pub fn get_exit(env: Env, who: Address) -> Option<Exit> {
        read(&env, &Key::Exit(who))
    }
}

// ------------------------------------------------------------ help: the core

/// Deposit enough into `pool` that, after `leaving` is withdrawn, it is back
/// at the target. Does nothing if the pool has enough cash already.
fn add_cash(env: &Env, pool: &Address, m: &mut Member, leaving: i128) -> i128 {
    // Cash in an open pool is only for the savers who bought cover.
    need(env, m.stage != Stage::Open, Error::WrongStage);
    settle_fees(env, m);
    let r = reserve(env, pool);
    let left = r.supplied() - leaving;
    let borrowed = r.borrowed();
    if borrowed == 0 || borrowed * ONE_7 < left * m.terms.trigger_pct {
        return 0;
    }
    need(env, health_of(env, pool, m, &r) == Health::Ok, Error::Refused);

    let wanted = ceil_div(borrowed * ONE_7, m.terms.target_pct) - left;
    let (low, _) = fund_value_with(env, pool, m);
    let fund_cap = low * MAX_SHARE_BPS / BPS - m.principal;
    let amount = wanted
        .min(m.terms.limit - m.principal - m.covered)
        .min(fund_cap)
        .min(free_cash(env))
        .min(r.config.supply_cap - r.supplied());
    if amount <= 0 {
        return 0;
    }
    put_in(env, pool, m, &r, amount);
    amount
}

/// Fill the gap for one saver who bought cover: exactly what the pool can't
/// pay them itself, up to their own limit.
fn use_cover(
    env: &Env,
    pool: &Address,
    m: &mut Member,
    r: &Reserve,
    who: &Address,
    leaving: i128,
) -> i128 {
    // Blend refuses to be lent out completely, so a sliver has to stay behind.
    let must_stay = ceil_div(r.borrowed() * ONE_7, ONE_7 - 2);
    let cash = r.supplied() - must_stay;
    if leaving <= cash {
        return 0;
    }
    let gap = leaving - cash + ROUNDING;
    let key = Key::Cover(pool.clone(), who.clone());
    let Some(mut c) = read::<Cover>(env, &key) else {
        panic_with_error!(env, Error::NotCovered)
    };
    let t = now(env);
    need(env, t >= c.starts_at && t < c.ends_at, Error::NotCovered);
    need(env, gap <= c.amount, Error::CoverTooSmall);
    need(env, health_of(env, pool, m, r) == Health::Ok, Error::Refused);
    need(env, gap <= r.config.supply_cap - r.supplied(), Error::Refused);
    c.amount -= gap;
    promise(env, m, -gap);
    if c.amount == 0 {
        env.storage().persistent().remove(&key);
    } else {
        put(env, &key, &c);
    }
    put_in(env, pool, m, r, gap);
    CoverUsed { who: who.clone(), pool: pool.clone(), amount: gap }.publish(env);
    gap
}

/// Move the fund's cash into a pool, as an ordinary deposit.
fn put_in(env: &Env, pool: &Address, m: &mut Member, r: &Reserve, amount: i128) {
    let me = env.current_contract_address();
    let cash = config(env).cash;
    // Blend pulls the cash from us, so approve exactly that one transfer.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: cash.clone(),
                fn_name: Symbol::new(env, "transfer"),
                args: (me.clone(), pool.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
    let ask = Request { request_type: SUPPLY, address: cash, amount };
    let p = PoolClient::new(env, pool).submit(&me, &me, &me, &vec![env, ask]);
    m.pool_shares = p.supply.get(r.config.index).unwrap_or(0);
    if m.principal == 0 {
        m.due = now(env) + m.terms.term_secs;
    }
    m.principal += amount;
    add_idle(env, -amount);
    Helped { pool: pool.clone(), amount, total_out: m.principal }.publish(env);
}

/// Checks what the chain can show. It can't prove that a pool is solvent.
fn health_of(env: &Env, pool: &Address, m: &Member, r: &Reserve) -> Health {
    // Savers in an open pool paid upfront and their cash is set aside, so
    // neither the end of sales nor someone else's late money cancels it.
    if m.stage != Stage::Open {
        if m.stage != Stage::Joined || now(env) < m.active_from || ended(env, m) {
            return Health::NotActive;
        }
        if m.fees == 0 {
            return Health::FeesEmpty;
        }
        if overdue(env, m) || m.covered > 0 {
            return Health::Overdue;
        }
    }
    let blend = PoolClient::new(env, pool);
    let cfg = blend.get_config();
    // 0 and 1 are Blend's two "active" states.
    if cfg.status > 1 || !r.config.enabled {
        return Health::PoolStopped;
    }
    // Blend blocks borrowing above max_util. Keeping our target at or above it
    // means help goes to people leaving, not to new borrowers.
    if r.config.max_util as i128 > m.terms.target_pct {
        return Health::BorrowCapTooHigh;
    }
    if !blend.get_positions(&m.insurance).liabilities.is_empty() {
        return Health::BadDebt;
    }
    if InsuranceClient::new(env, &m.insurance).pool_data(pool).q4w_pct >= MAX_INSURERS_LEAVING {
        return Health::InsurersLeaving;
    }
    let assets = blend.get_reserve_list();
    if assets.len() > MAX_ASSETS {
        return Health::PriceMismatch;
    }
    let a = FeedClient::new(env, &cfg.oracle);
    let b = FeedClient::new(env, &m.second_feed);
    let (da, db) = (a.decimals(), b.decimals());
    if da > 18 || db > 18 {
        return Health::PriceMismatch;
    }
    for asset in assets.iter() {
        let pa = fresh_price(env, &a, &asset, da, m.terms.max_price_age);
        let pb = fresh_price(env, &b, &asset, db, m.terms.max_price_age);
        let (Some(pa), Some(pb)) = (pa, pb) else { return Health::PriceMismatch };
        if (pa - pb).abs() * BPS > pb * m.terms.max_gap_bps as i128 {
            return Health::PriceMismatch;
        }
    }
    Health::Ok
}

/// A recent price, scaled to 18 decimals. None if missing, old or absurd.
fn fresh_price(
    env: &Env,
    feed: &FeedClient,
    asset: &Address,
    decimals: u32,
    max_age: u64,
) -> Option<i128> {
    let p = match feed.try_lastprice(&Asset::Stellar(asset.clone())) {
        Ok(Ok(Some(p))) => p,
        _ => return None,
    };
    let old = p.timestamp.saturating_add(max_age) < now(env);
    let from_future = p.timestamp > now(env) + 300;
    if p.price <= 0 || old || from_future {
        return None;
    }
    let scaled = p.price.checked_mul(10i128.pow(18 - decimals))?;
    // Keeps the comparison above from overflowing.
    (scaled < i128::MAX / 100_000).then_some(scaled)
}

fn ended(env: &Env, m: &Member) -> bool {
    m.ends_at > 0 && now(env) >= m.ends_at
}

fn overdue(env: &Env, m: &Member) -> bool {
    m.principal > 0 && now(env) >= m.due
}

fn use_pledge(env: &Env, pool: &Address, m: &mut Member) -> i128 {
    let paid = m.pledge.min(m.principal);
    m.pledge -= paid;
    m.principal -= paid;
    m.covered += paid;
    add_idle(env, paid);
    if paid > 0 {
        PledgeUsed { pool: pool.clone(), amount: paid }.publish(env);
    }
    paid
}

// ------------------------------------------------------------------ promises

/// Change how much cash is set aside for savers in this pool.
fn promise(env: &Env, m: &mut Member, delta: i128) {
    m.promised += delta;
    env.storage().instance().set(&Key::Promised, &(promised(env) + delta));
}

fn promised(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Promised).unwrap_or(0)
}

/// Cash nobody has been promised.
fn free_cash(env: &Env) -> i128 {
    idle(env) - promised(env)
}

/// A fifth of the notice backers give.
fn cover_wait(env: &Env) -> u64 {
    config(env).notice_secs / 5
}

fn cover_price(m: &Member, amount: i128, secs: u64) -> i128 {
    ceil_div(amount * m.terms.standby_bps as i128 * secs as i128, YEAR * BPS)
}

fn unearned(env: &Env) -> Unearned {
    let none = Unearned { left: 0, at: now(env), ends_at: 0 };
    env.storage().instance().get(&Key::Unearned).unwrap_or(none)
}

/// Move the part of the prepaid fees that time has earned into the fund.
fn settle_unearned(env: &Env) {
    let mut u = unearned(env);
    let t = now(env);
    if u.left == 0 || t <= u.at {
        return;
    }
    let earned = if t >= u.ends_at {
        u.left
    } else {
        u.left * (t - u.at) as i128 / (u.ends_at - u.at) as i128
    };
    if earned == 0 {
        // Too little time has passed. Keep counting.
        return;
    }
    u.left -= earned;
    u.at = t;
    env.storage().instance().set(&Key::Unearned, &u);
    add_idle(env, earned);
}

// --------------------------------------------------------- value of the fund

/// (cautious value, full value). People leaving get the cautious one, people
/// joining pay the full one, so neither can take money from those who stay.
fn fund_value(env: &Env) -> (i128, i128) {
    let (mut low, mut high) = (idle(env), idle(env));
    for pool in members(env).iter() {
        let m = member(env, &pool);
        let (l, h) = position_value(env, &pool, &m);
        low += l;
        high += h;
    }
    (low, high)
}

/// Same, but using a member record that hasn't been saved yet.
fn fund_value_with(env: &Env, changed: &Address, now_m: &Member) -> (i128, i128) {
    let (mut low, mut high) = (idle(env), idle(env));
    for pool in members(env).iter() {
        let m = if pool == *changed { now_m.clone() } else { member(env, &pool) };
        let (l, h) = position_value(env, &pool, &m);
        low += l;
        high += h;
    }
    (low, high)
}

fn position_value(env: &Env, pool: &Address, m: &Member) -> (i128, i128) {
    if m.pool_shares == 0 {
        return (0, 0);
    }
    let cash = config(env).cash;
    let worth = match PoolClient::new(env, pool).try_get_reserve(&cash) {
        Ok(Ok(r)) => r.value_of(m.pool_shares),
        // If the pool can't answer, assume the worst and the best.
        _ => return (0, m.principal),
    };
    let high = m.principal.max(worth - m.covered);
    // Late money counts as nothing for anyone leaving.
    let low = if overdue(env, m) { 0 } else { m.principal.min(worth) };
    (low, high)
}

// ---------------------------------------------------------------------- fees

/// Move earned fees from the member's prepaid balance into the fund.
fn settle_fees(env: &Env, m: &mut Member) {
    let paid = settle_fees_only(env, m);
    add_idle(env, paid);
}

fn settle_fees_only(env: &Env, m: &mut Member) -> i128 {
    let t = now(env);
    let charging = m.stage == Stage::Joined || m.principal > 0;
    if !charging || t <= m.fees_at {
        return 0;
    }
    let secs = (t - m.fees_at) as i128;
    let standby = if m.stage == Stage::Joined { m.terms.limit } else { 0 };
    let yearly = standby * m.terms.standby_bps as i128 + m.principal * m.terms.use_bps as i128;
    let owed = (yearly * secs / (YEAR * BPS)).min(m.fees);
    if owed == 0 && m.fees > 0 {
        // Too little time has passed to charge anything. Keep counting.
        return 0;
    }
    m.fees -= owed;
    m.fees_at = t;
    owed
}

fn settle_all_fees(env: &Env) {
    settle_unearned(env);
    for pool in members(env).iter() {
        let mut m = member(env, &pool);
        settle_fees(env, &mut m);
        save(env, &pool, &m);
    }
}

/// Only pools from Blend's factory, with a second feed that isn't their own.
fn check_pool(env: &Env, cfg: &Config, pool: &Address, second_feed: &Address) {
    need(env, FactoryClient::new(env, &cfg.factory).is_pool(pool), Error::NotBlendPool);
    // A second feed that is the pool's own feed would check nothing.
    let blend = PoolClient::new(env, pool);
    need(env, blend.get_config().oracle != *second_feed, Error::BadTerms);
    need(env, blend.get_reserve_list().len() <= MAX_ASSETS, Error::BadTerms);
    if let Some(old) = read::<Member>(env, &Key::Member(pool.clone())) {
        need(env, old.stage == Stage::Invited, Error::AlreadyMember);
    }
}

fn new_member(
    sponsor: Address,
    insurance: Address,
    second_feed: Address,
    terms: Terms,
    stage: Stage,
) -> Member {
    Member {
        sponsor,
        insurance,
        second_feed,
        terms,
        stage,
        active_from: 0,
        ends_at: 0,
        pledge: 0,
        fees: 0,
        fees_at: 0,
        principal: 0,
        covered: 0,
        pool_shares: 0,
        due: 0,
        promised: 0,
    }
}

fn add_member(env: &Env, pool: &Address) {
    let mut list = members(env);
    need(env, list.len() < MAX_MEMBERS, Error::Full);
    list.push_back(pool.clone());
    set_members(env, &list);
}

fn check_terms(env: &Env, t: &Terms, min_pledge_bps: i128) {
    let ok = t.limit > 0
        && t.pledge * BPS >= t.limit * min_pledge_bps
        && t.pledge <= t.limit
        && t.target_pct >= ONE_7 / 2
        && t.trigger_pct > t.target_pct
        && t.trigger_pct < ONE_7
        && t.standby_bps > 0
        && t.standby_bps <= 2_000
        && t.use_bps <= 5_000
        && t.max_gap_bps > 0
        && t.max_gap_bps <= 1_000
        && t.max_price_age > 0
        && t.max_price_age <= 86_400
        && t.term_secs > 0;
    need(env, ok, Error::BadTerms);
}

// ------------------------------------------------------------------- storage

fn need(env: &Env, ok: bool, e: Error) {
    if !ok {
        panic_with_error!(env, e);
    }
}

fn now(env: &Env) -> u64 {
    env.ledger().timestamp()
}

fn config(env: &Env) -> Config {
    env.storage().instance().extend_ttl(30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
    env.storage().instance().get(&Key::Config).unwrap()
}

fn reserve(env: &Env, pool: &Address) -> Reserve {
    PoolClient::new(env, pool).get_reserve(&config(env).cash)
}

fn read<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key) -> Option<T> {
    env.storage().persistent().get(k)
}

fn put<T: IntoVal<Env, soroban_sdk::Val>>(env: &Env, k: &Key, v: &T) {
    env.storage().persistent().set(k, v);
    env.storage().persistent().extend_ttl(k, 30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
}

fn member(env: &Env, pool: &Address) -> Member {
    read(env, &Key::Member(pool.clone()))
        .unwrap_or_else(|| panic_with_error!(env, Error::NotMember))
}

fn save(env: &Env, pool: &Address, m: &Member) {
    put(env, &Key::Member(pool.clone()), m);
}

fn members(env: &Env) -> Vec<Address> {
    env.storage().instance().get(&Key::Members).unwrap()
}

fn set_members(env: &Env, list: &Vec<Address>) {
    env.storage().instance().set(&Key::Members, list);
}

fn idle(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Idle).unwrap()
}

fn add_idle(env: &Env, delta: i128) {
    env.storage().instance().set(&Key::Idle, &(idle(env) + delta));
}

fn total_shares(env: &Env) -> i128 {
    env.storage().instance().get(&Key::Shares).unwrap()
}

fn set_shares(env: &Env, n: i128) {
    env.storage().instance().set(&Key::Shares, &n);
}

fn balance_of(env: &Env, who: &Address) -> i128 {
    read(env, &Key::Balance(who.clone())).unwrap_or(0)
}

fn set_balance(env: &Env, who: &Address, n: i128) {
    put(env, &Key::Balance(who.clone()), &n);
}

fn pull(env: &Env, from: &Address, amount: i128) {
    let me = env.current_contract_address();
    token::TokenClient::new(env, &config(env).cash).transfer(from, &me, &amount);
}

fn push(env: &Env, to: &Address, amount: i128) {
    let me = env.current_contract_address();
    token::TokenClient::new(env, &config(env).cash).transfer(&me, to, &amount);
}
