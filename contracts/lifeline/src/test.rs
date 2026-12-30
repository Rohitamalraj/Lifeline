#![cfg(test)]
extern crate std;
// These tests run against Blend's real pool and pool factory, the same
// compiled files Blend publishes. Only the token, the price feeds and the
// insurance contract are stand-ins.
use super::*;
use demo_insurance::{DemoInsurance, DemoInsuranceClient};
use demo_oracle::{DemoOracle, DemoOracleClient};
use demo_token::{DemoToken, DemoTokenClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    BytesN, IntoVal, String,
};

mod blend {
    soroban_sdk::contractimport!(file = "../../vendor/blend/pool.wasm");
}
mod blend_factory {
    soroban_sdk::contractimport!(file = "../../vendor/blend/pool_factory.wasm");
}

const ONE: i128 = 10_000_000;
const DAY: u64 = 86_400;
const NOTICE: u64 = 7 * DAY;

struct World {
    env: Env,
    usdc: DemoTokenClient<'static>,
    xlm: DemoTokenClient<'static>,
    feed: DemoOracleClient<'static>,
    second: DemoOracleClient<'static>,
    insurance: DemoInsuranceClient<'static>,
    pool: blend::Client<'static>,
    life: LifelineClient<'static>,
    council: Address,
    sponsor: Address,
    asha: Address,
    ben: Address,
    chen: Address,
    dev: Address,
    fay: Address,
}

fn terms() -> Terms {
    Terms {
        limit: 250_000 * ONE,
        pledge: 25_000 * ONE,
        trigger_pct: 9_500_000,
        target_pct: 9_200_000,
        standby_bps: 100,
        use_bps: 500,
        max_gap_bps: 300,
        max_price_age: 3_600,
        term_secs: 30 * DAY,
    }
}

/// Asha 90k, Ben 110k and Chen 800k deposit USDC. Dev borrows 900k of it.
/// Fay puts 500k in the emergency fund.
fn world() -> World {
    let w = bare_world(terms());
    w.pass(2 * NOTICE);
    w
}

fn bare_world(t: Terms) -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_800_000_000);
    let who = || Address::generate(&env);
    let (admin, council, sponsor) = (who(), who(), who());
    let (asha, ben, chen, dev, fay) = (who(), who(), who(), who(), who());

    let coin = |n: &str| {
        let n = String::from_str(&env, n);
        DemoTokenClient::new(&env, &env.register(DemoToken, (&admin, &n, &n)))
    };
    let (usdc, xlm, blnd) = (coin("USDC"), coin("XLM"), coin("BLND"));
    let feed = DemoOracleClient::new(&env, &env.register(DemoOracle, (&admin, 7u32)));
    let second = DemoOracleClient::new(&env, &env.register(DemoOracle, (&admin, 14u32)));
    feed.set_price(&usdc.address, &ONE);
    feed.set_price(&xlm.address, &(ONE * 30 / 100));
    second.set_price(&usdc.address, &100_000_000_000_000);
    second.set_price(&xlm.address, &30_100_000_000_000);
    let insurance = DemoInsuranceClient::new(&env, &env.register(DemoInsurance, (&admin,)));

    let hash = env.deployer().upload_contract_wasm(blend::WASM);
    let meta = blend_factory::PoolInitMeta {
        backstop: insurance.address.clone(),
        blnd_id: blnd.address.clone(),
        pool_hash: hash,
    };
    let factory =
        blend_factory::Client::new(&env, &env.register(blend_factory::WASM, (meta,)));
    let pool = factory.deploy(
        &admin,
        &String::from_str(&env, "Demo"),
        &BytesN::from_array(&env, &[7; 32]),
        &feed.address,
        &1_000_000,
        &4,
        &0,
    );
    let pool = blend::Client::new(&env, &pool);
    let rc = blend::ReserveConfig {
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
    for t in [&usdc.address, &xlm.address] {
        pool.queue_set_reserve(t, &rc);
        pool.set_reserve(t);
    }
    pool.set_status(&3);
    assert_eq!(pool.update_status(), 1);

    let life = LifelineClient::new(
        &env,
        &env.register(Lifeline, (&council, &usdc.address, &factory.address, NOTICE)),
    );
    let w = World {
        env, usdc, xlm, feed, second, insurance, pool, life, council, sponsor, asha, ben, chen,
        dev, fay,
    };
    for (p, n) in [(&w.asha, 90_000), (&w.ben, 110_000), (&w.chen, 800_000)] {
        w.usdc.mint(p, &(n * ONE));
        w.act(p, 0, &w.usdc.address, n * ONE);
    }
    w.xlm.mint(&w.dev, &(5_000_000 * ONE));
    w.act(&w.dev, 2, &w.xlm.address, 5_000_000 * ONE);
    w.act(&w.dev, 4, &w.usdc.address, 900_000 * ONE);
    w.usdc.mint(&w.fay, &(500_000 * ONE));
    w.life.deposit(&w.fay, &(500_000 * ONE), &0);
    w.usdc.mint(&w.sponsor, &(1_000_000 * ONE));
    if t.pledge == 0 {
        w.life.offer(&w.pool.address, &w.insurance.address, &w.second.address, &t);
        return w;
    }
    w.life.invite(&w.pool.address, &w.sponsor, &w.insurance.address, &w.second.address, &t);
    w.life.join(&w.pool.address, &t, &(10_000 * ONE));
    w
}

/// The same pool, but its owner did nothing. Ben has bought his own cover.
fn open_world() -> World {
    let w = bare_world(open_terms());
    w.usdc.mint(&w.ben, &(1_000 * ONE));
    w.life.cover(&w.ben, &w.pool.address, &(60_000 * ONE), &(30 * DAY));
    w.pass(NOTICE / 5);
    w
}

fn open_terms() -> Terms {
    Terms { pledge: 0, standby_bps: 200, use_bps: 0, limit: 240_000 * ONE, ..terms() }
}

impl World {
    /// 0 deposit, 1 withdraw, 2 add collateral, 4 borrow, 5 repay
    fn act(&self, who: &Address, kind: u32, asset: &Address, amount: i128) {
        assert!(self.try_act(who, kind, asset, amount), "Blend refused action {kind}");
    }
    fn try_act(&self, who: &Address, kind: u32, asset: &Address, amount: i128) -> bool {
        let r = blend::Request { request_type: kind, address: asset.clone(), amount };
        self.pool.try_submit(who, who, who, &vec![&self.env, r]).is_ok()
    }
    fn pass(&self, secs: u64) {
        let t = self.env.ledger().timestamp() + secs;
        self.env.ledger().set_timestamp(t);
        let s = self.env.ledger().sequence() + (secs / 5) as u32;
        self.env.ledger().set_sequence_number(s);
    }
    fn has(&self, who: &Address) -> i128 {
        self.usdc.balance(who) / ONE
    }
    fn lent_pct(&self) -> i128 {
        let r = self.pool.get_reserve(&self.usdc.address);
        let up = r.data.d_supply * r.data.d_rate / ONE_12;
        up * 1000 / (r.data.b_supply * r.data.b_rate / ONE_12)
    }
    fn m(&self) -> Member {
        self.life.get_member(&self.pool.address)
    }
    fn health(&self) -> Health {
        self.life.health(&self.pool.address)
    }
    /// Asha leaves the normal way and takes most of the spare cash.
    fn panic_starts(&self) {
        self.act(&self.asha, 1, &self.usdc.address, 90_000 * ONE);
    }
    /// The panic goes on, and Ben gets out with Lifeline's help.
    fn ben_leaves(&self) -> i128 {
        self.life.withdraw_with_help(&self.ben, &self.pool.address, &(200_000 * ONE))
    }
    fn repay(&self, whole: i128) {
        self.usdc.mint(&self.dev, &(whole * ONE));
        self.act(&self.dev, 5, &self.usdc.address, whole * ONE);
    }
    /// Cash in the contract must equal what its books say it holds.
    fn books_balance(&self) {
        let (idle, ..) = self.life.fund();
        let m = self.m();
        let prepaid = self.life.unearned();
        assert_eq!(self.usdc.balance(&self.life.address), idle + m.pledge + m.fees + prepaid);
        // Every dollar promised to a saver is here in cash.
        assert!(self.life.promised() <= idle && self.life.promised() >= 0);
    }
}

fn err<T, E>(r: Result<Result<T, E>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>) -> Error {
    let Err(Ok(e)) = r else { std::panic!("expected a contract error") };
    for c in 1..=18u32 {
        if e == soroban_sdk::Error::from_contract_error(c) {
            // Safe: every code from 1 to 18 is listed in `Error`.
            return ALL[(c - 1) as usize];
        }
    }
    std::panic!("unknown error {e:?}")
}
const ALL: [Error; 18] = [
    Error::BadAmount, Error::BadTerms, Error::NotBlendPool, Error::AlreadyMember,
    Error::NotMember, Error::Full, Error::WrongStage, Error::TooEarly, Error::StillOwes,
    Error::NotEnoughCash, Error::BelowMinimum, Error::Refused, Error::NotNeeded,
    Error::NothingToTake, Error::NoExit, Error::AlreadyCovered, Error::NotCovered,
    Error::CoverTooSmall,
];

// ---------------------------------------------------------------- the story

#[test]
fn without_lifeline_ben_is_stuck() {
    let w = world();
    w.panic_starts();
    assert!(!w.try_act(&w.ben, 1, &w.usdc.address, 110_000 * ONE));
    assert_eq!(w.has(&w.ben), 0);
}

#[test]
fn whole_story() {
    let w = world();
    let before = w.life.fund().1;
    w.panic_starts();
    let added = w.ben_leaves();
    std::println!("Lifeline added {} USDC", added / ONE);
    assert!(w.has(&w.ben) >= 110_000);
    assert!((w.lent_pct() - 920).abs() <= 1);
    assert_eq!(w.m().principal, added);

    // Two weeks later Dev repays 300k and the money comes home.
    w.pass(14 * DAY);
    w.repay(300_000);
    let got = w.life.recover(&w.pool.address);
    std::println!("Lifeline got back {} USDC", got / ONE);
    assert!(got > added);
    let m = w.m();
    assert_eq!((m.principal, m.pool_shares, m.covered, m.due), (0, 0, 0, 0));
    assert_eq!(m.pledge, 25_000 * ONE);
    let after = w.life.fund().1;
    std::println!("Fund grew by {} USDC", (after - before) / ONE);
    assert!(after > before);
    w.books_balance();
}

#[test]
fn anyone_can_call_help_with_no_signature() {
    let w = world();
    w.panic_starts();
    // No mocked signatures: this proves Lifeline approves its own transfer.
    w.env.set_auths(&[]);
    let added = w.life.help(&w.pool.address);
    assert!(added > 0);
    assert!((w.lent_pct() - 920).abs() <= 1);
}

#[test]
fn one_signature_covers_the_whole_exit() {
    ben_signs_for(100_000 * ONE);
}

/// People take everything out by asking for a little more than they have.
/// Interest changes the exact balance between signing and landing, so what
/// they sign can't depend on it.
#[test]
fn signing_for_everything_works_too() {
    ben_signs_for(200_000 * ONE);
}

fn ben_signs_for(amount: i128) {
    let w = world();
    w.panic_starts();
    let at = w.pool.get_reserve(&w.usdc.address).config.index;
    let saved = || w.pool.get_positions(&w.ben).supply.get(at).unwrap_or(0);
    let before = saved();
    let ask = Request { request_type: WITHDRAW, address: w.usdc.address.clone(), amount };
    w.env.mock_auths(&[MockAuth {
        address: &w.ben,
        invoke: &MockAuthInvoke {
            contract: &w.life.address,
            fn_name: "withdraw_with_help",
            args: (&w.ben, &w.pool.address, amount).into_val(&w.env),
            sub_invokes: &[MockAuthInvoke {
                contract: &w.pool.address,
                fn_name: "submit",
                args: (&w.ben, &w.ben, &w.ben, vec![&w.env, ask]).into_val(&w.env),
                sub_invokes: &[],
            }],
        },
    }]);
    w.life.withdraw_with_help(&w.ben, &w.pool.address, &amount);
    // Shares are worth a little more than they cost, because of interest.
    let worth = before * w.pool.get_reserve(&w.usdc.address).data.b_rate / 1_000_000_000_000;
    assert_eq!(w.has(&w.ben), amount.min(worth) / ONE);
    assert_eq!(saved() == 0, amount > worth);
}

#[test]
fn someone_else_cant_withdraw_for_ben() {
    let w = world();
    w.panic_starts();
    w.env.set_auths(&[]);
    assert!(w.life.try_withdraw_with_help(&w.ben, &w.pool.address, &ONE).is_err());
}

// ------------------------------------------------------ when it must refuse

#[test]
fn does_nothing_when_the_pool_is_fine() {
    let w = world();
    assert_eq!(err(w.life.try_help(&w.pool.address)), Error::NotNeeded);
    let added = w.life.withdraw_with_help(&w.asha, &w.pool.address, &(1_000 * ONE));
    assert_eq!(added, 0);
    assert_eq!(w.has(&w.asha), 1_000);
}

#[test]
fn borrowers_cant_take_the_help_money() {
    let w = world();
    w.panic_starts();
    w.life.help(&w.pool.address);
    w.xlm.mint(&w.chen, &(1_000_000 * ONE));
    w.act(&w.chen, 2, &w.xlm.address, 1_000_000 * ONE);
    assert!(!w.try_act(&w.chen, 4, &w.usdc.address, 1_000 * ONE));
}

#[test]
fn refuses_if_the_borrow_cap_is_raised_above_the_target() {
    let w = world();
    let mut c = w.pool.get_reserve(&w.usdc.address).config;
    c.max_util = 9_900_000;
    w.pool.queue_set_reserve(&w.usdc.address, &c);
    w.pass(7 * DAY);
    w.pool.set_reserve(&w.usdc.address);
    w.panic_starts();
    assert_eq!(w.health(), Health::BorrowCapTooHigh);
    assert_eq!(err(w.life.try_help(&w.pool.address)), Error::Refused);
}

/// The kind of attack that drained the YieldBlox pool in February 2026.
#[test]
fn refuses_when_the_pools_price_is_faked() {
    let w = world();
    w.feed.set_price(&w.xlm.address, &(30 * ONE));
    w.panic_starts();
    assert_eq!(w.health(), Health::PriceMismatch);
    assert_eq!(err(w.life.try_help(&w.pool.address)), Error::Refused);
}

#[test]
fn refuses_when_the_second_feed_has_no_price() {
    let w = world();
    w.second.set_price(&w.xlm.address, &0);
    assert_eq!(w.health(), Health::PriceMismatch);
}

#[test]
fn refuses_when_insurers_are_leaving_or_the_pool_is_frozen() {
    let w = world();
    assert_eq!(w.health(), Health::Ok);
    w.insurance.set(&500_000, &3_000_000);
    assert_eq!(w.health(), Health::InsurersLeaving);
    w.pool.set_status(&4);
    assert_eq!(w.health(), Health::PoolStopped);
}

#[test]
fn respects_the_limit_and_half_of_the_fund() {
    // A small limit.
    let mut t = terms();
    t.limit = 10_000 * ONE;
    t.pledge = 1_000 * ONE;
    let w = bare_world(t);
    w.pass(2 * NOTICE);
    w.panic_starts();
    assert_eq!(w.life.help(&w.pool.address), 10_000 * ONE);
    // Not enough for Ben's full amount, so nothing moves.
    let before = w.life.fund();
    assert!(w.life.try_withdraw_with_help(&w.ben, &w.pool.address, &(110_000 * ONE)).is_err());
    assert_eq!(w.life.fund(), before);

    // A huge limit is still held to half of the fund.
    let mut t = terms();
    t.limit = 5_000_000 * ONE;
    t.pledge = 500_000 * ONE;
    let w = bare_world(t);
    w.pass(2 * NOTICE);
    w.panic_starts();
    let r = w.life.try_withdraw_with_help(&w.chen, &w.pool.address, &(400_000 * ONE));
    assert!(r.is_err());
    w.life.withdraw_with_help(&w.chen, &w.pool.address, &(250_000 * ONE));
    let (_, low, ..) = w.life.fund();
    assert!(w.m().principal <= low / 2 + ONE);
}

#[test]
fn new_members_wait_and_unpaid_members_get_nothing() {
    let w = bare_world(terms());
    w.panic_starts();
    assert_eq!(w.health(), Health::NotActive);
    assert_eq!(err(w.life.try_help(&w.pool.address)), Error::Refused);
    w.pass(2 * NOTICE);
    assert_eq!(w.health(), Health::Ok);
    // 1% a year of 250,000 is 2,500, so 10,000 lasts four years.
    w.pass(4 * 365 * DAY + DAY);
    assert_eq!(w.health(), Health::FeesEmpty);
    w.life.add_fees(&w.sponsor, &w.pool.address, &(1_000 * ONE));
    assert_eq!(w.health(), Health::Ok);
}

#[test]
fn only_real_blend_pools_with_a_separate_feed() {
    let w = world();
    let invite = |pool: &Address, feed: &Address| {
        err(w.life.try_invite(pool, &w.sponsor, &w.insurance.address, feed, &terms()))
    };
    assert_eq!(invite(&w.usdc.address, &w.second.address), Error::NotBlendPool);
    assert_eq!(invite(&w.pool.address, &w.feed.address), Error::BadTerms);
    assert_eq!(invite(&w.pool.address, &w.second.address), Error::AlreadyMember);
    w.env.set_auths(&[]);
    let r = w.life.try_invite(
        &w.pool.address, &w.sponsor, &w.insurance.address, &w.second.address, &terms(),
    );
    assert!(r.is_err());
}

// ------------------------------------------------------------- when it goes wrong

#[test]
fn late_money_is_covered_by_the_safety_deposit_then_repaid() {
    let w = world();
    w.panic_starts();
    let added = w.ben_leaves();
    assert_eq!(err(w.life.try_take_pledge(&w.pool.address)), Error::TooEarly);
    w.pass(31 * DAY);
    assert_eq!(w.health(), Health::Overdue);
    assert_eq!(w.life.take_pledge(&w.pool.address), 25_000 * ONE);
    assert_eq!(w.m().principal, added - 25_000 * ONE);
    w.books_balance();
    // The pool recovers after all. The sponsor gets the deposit back.
    w.repay(400_000);
    w.life.recover(&w.pool.address);
    let m = w.m();
    assert_eq!((m.principal, m.covered, m.pledge), (0, 0, 25_000 * ONE));
    w.books_balance();
}

/// Blend rounds in its own favour, so money that comes straight back can be a
/// hair short. That isn't a loss, and must not end the pool's membership.
#[test]
fn rounding_is_not_a_loss() {
    let w = world();
    for _ in 0..5 {
        w.panic_starts();
        assert!(w.ben_leaves() > 0);
        w.repay(300_000);
        w.life.recover(&w.pool.address);
        let m = w.m();
        assert_eq!((m.principal, m.covered, m.pledge), (0, 0, 25_000 * ONE));
        assert_eq!(w.health(), Health::Ok);
        w.books_balance();
        // Everyone goes back to where they started.
        w.act(&w.asha, 0, &w.usdc.address, 90_000 * ONE);
        w.act(&w.ben, 0, &w.usdc.address, 110_000 * ONE);
        w.act(&w.dev, 4, &w.usdc.address, 290_000 * ONE);
    }
}

/// XLM crashes, Dev's loan can't be covered, and Blend itself spreads the
/// loss over everyone who deposited, including Lifeline.
#[test]
fn a_real_loss_hits_the_safety_deposit_first() {
    let w = world();
    w.panic_starts();
    let added = w.ben_leaves();
    let before = w.life.fund();

    w.feed.set_price(&w.xlm.address, &(ONE * 15 / 100));
    w.second.set_price(&w.xlm.address, &15_000_000_000_000);
    let (usdc, xlm) = (w.usdc.address.clone(), w.xlm.address.clone());
    w.pool.new_auction(&0, &w.dev, &vec![&w.env, usdc.clone()], &vec![&w.env, xlm], &100);
    let s = w.env.ledger().sequence();
    w.env.ledger().set_sequence_number(s + 450);
    w.act(&w.chen, 6, &w.dev, 100);
    // Dev has debt and no collateral, so it moves to the insurance.
    if w.pool.get_positions(&w.dev).liabilities.len() > 0 {
        w.pool.bad_debt(&w.dev);
    }
    assert!(w.pool.get_positions(&w.insurance.address).liabilities.len() > 0);
    assert_eq!(w.health(), Health::BadDebt);
    // The insurance is empty, so Blend writes the debt off.
    w.insurance.set(&0, &0);
    w.pool.bad_debt(&w.insurance.address);

    assert_eq!(w.life.take_pledge(&w.pool.address), 25_000 * ONE);
    let after = w.life.fund();
    std::println!(
        "helped with {}, fund went from {} to {}",
        added / ONE, before.1 / ONE, after.1 / ONE
    );
    assert!(after.1 < before.1);
    assert!(after.0 >= before.0 + 25_000 * ONE);
    w.books_balance();
}

// ------------------------------------------------------------- depositors

#[test]
fn leaving_the_fund_needs_notice_and_has_a_window() {
    let w = world();
    let half = w.life.balance(&w.fay) / 2;
    assert_eq!(err(w.life.try_redeem(&w.fay, &half, &0)), Error::NoExit);
    w.life.request_exit(&w.fay, &half);
    assert_eq!(err(w.life.try_redeem(&w.fay, &half, &0)), Error::TooEarly);
    w.pass(NOTICE + NOTICE / 2 + 1);
    assert_eq!(err(w.life.try_redeem(&w.fay, &half, &0)), Error::NoExit);
    w.life.request_exit(&w.fay, &half);
    w.pass(NOTICE);
    let out = w.life.redeem(&w.fay, &half, &0);
    assert!(out >= 250_000 * ONE && out < 250_500 * ONE);
    w.books_balance();
}

#[test]
fn depositors_cant_run_from_late_money() {
    let w = world();
    w.panic_starts();
    let added = w.ben_leaves();
    let all = w.life.balance(&w.fay);
    w.pass(24 * DAY);
    w.life.request_exit(&w.fay, &all);
    w.pass(NOTICE);
    // The money is late, so leaving now pays out only the cash on hand.
    let out = w.life.redeem(&w.fay, &all, &0);
    assert!(out < 500_000 * ONE - added + 1_000 * ONE);
}

#[test]
fn late_joiners_dont_get_earlier_interest() {
    let w = world();
    w.panic_starts();
    w.ben_leaves();
    w.pass(20 * DAY);
    let gia = Address::generate(&w.env);
    w.usdc.mint(&gia, &(100_000 * ONE));
    w.life.deposit(&gia, &(100_000 * ONE), &0);
    w.repay(400_000);
    w.life.recover(&w.pool.address);
    let s = w.life.balance(&gia);
    w.life.request_exit(&gia, &s);
    w.pass(NOTICE);
    let out = w.life.redeem(&gia, &s, &0);
    // Only a week of standby fees on top, about 100,000 x 48 / 600,000.
    assert!(out >= 100_000 * ONE - 2 && out < 100_020 * ONE, "{out}");
}

#[test]
fn first_depositor_cant_rig_the_share_price() {
    let w = bare_world(terms());
    let life = LifelineClient::new(
        &w.env,
        &w.env.register(
            Lifeline,
            (&w.council, &w.usdc.address, &w.life.get_config().factory, NOTICE),
        ),
    );
    let (bad, good) = (Address::generate(&w.env), Address::generate(&w.env));
    w.usdc.mint(&bad, &(10_001 * ONE));
    w.usdc.mint(&good, &(10_000 * ONE));
    life.deposit(&bad, &1, &0);
    w.usdc.transfer(&bad, &life.address, &(10_000 * ONE)); // a "gift"
    life.deposit(&good, &(10_000 * ONE), &0);
    let s = life.balance(&good);
    life.request_exit(&good, &s);
    w.pass(NOTICE);
    assert!(life.redeem(&good, &s, &0) >= 10_000 * ONE - 1);
}

// ---------------------------------------------------------------- members

#[test]
fn sponsor_leaves_with_notice_and_council_stops_at_once() {
    let w = world();
    w.life.stop(&w.sponsor, &w.pool.address);
    assert_eq!(w.health(), Health::Ok); // still covered during the notice
    assert_eq!(err(w.life.try_leave(&w.pool.address)), Error::WrongStage);
    w.pass(NOTICE);
    assert_eq!(w.health(), Health::NotActive);
    let before = w.usdc.balance(&w.sponsor);
    let back = w.life.leave(&w.pool.address);
    assert_eq!(w.usdc.balance(&w.sponsor), before + back);
    assert!(back > 34_900 * ONE);
    assert_eq!(w.life.list_members().len(), 0);

    let w = world();
    w.panic_starts();
    w.ben_leaves();
    assert_eq!(err(w.life.try_stop(&w.asha, &w.pool.address)), Error::NotMember);
    w.life.stop(&w.council, &w.pool.address);
    assert_eq!(w.health(), Health::NotActive);
    assert_eq!(err(w.life.try_leave(&w.pool.address)), Error::StillOwes);
}

// ------------------------------------------------------- a saver's own cover

/// The pool's owner did nothing, and the pool is empty. Ben paid for cover and
/// Asha didn't.
#[test]
fn a_covered_saver_is_paid_when_the_pool_is_empty() {
    let w = open_world();
    let left = w.has(&w.ben);
    assert_eq!(left, 1_000 - 99); // 2% a year of 60,000 for 30 days
    w.act(&w.chen, 1, &w.usdc.address, 99_000 * ONE);
    assert!(!w.try_act(&w.asha, 1, &w.usdc.address, 50_000 * ONE));
    let r = w.life.try_withdraw_with_help(&w.asha, &w.pool.address, &(50_000 * ONE));
    assert_eq!(err(r), Error::NotCovered);

    assert!(!w.try_act(&w.ben, 1, &w.usdc.address, 50_000 * ONE));
    let added = w.life.withdraw_with_help(&w.ben, &w.pool.address, &(50_000 * ONE));
    assert_eq!(w.has(&w.ben), left + 50_000);
    // Only the gap, and only from his own cover.
    assert!(added > 48_000 * ONE && added < 50_000 * ONE, "{added}");
    let c = w.life.get_cover(&w.ben, &w.pool.address).unwrap();
    assert_eq!(c.amount, 60_000 * ONE - added);
    assert_eq!((w.life.promised(), w.m().principal), (c.amount, added));
    w.books_balance();
    // None of it is left lying around for anyone else.
    assert!(!w.try_act(&w.asha, 1, &w.usdc.address, 100 * ONE));

    // Lifeline now waits in Ben's place, and is paid when borrowers repay.
    let before = w.life.fund().2;
    w.pass(5 * DAY);
    w.repay(300_000);
    let got = w.life.recover(&w.pool.address);
    assert!(got > added);
    assert_eq!((w.m().principal, w.m().pool_shares), (0, 0));
    assert!(w.life.fund().2 >= before);
    w.books_balance();
}

#[test]
fn cover_isnt_used_when_the_pool_can_pay() {
    let w = open_world();
    let added = w.life.withdraw_with_help(&w.ben, &w.pool.address, &(50_000 * ONE));
    assert_eq!(added, 0);
    assert_eq!(w.life.promised(), 60_000 * ONE);
}

#[test]
fn a_saver_can_take_out_everything_even_from_an_empty_pool() {
    let w = bare_world(open_terms());
    w.usdc.mint(&w.asha, &(1_000 * ONE));
    // The most one saver can have, a quarter of the limit.
    w.life.cover(&w.asha, &w.pool.address, &(60_000 * ONE), &(30 * DAY));
    w.pass(NOTICE / 5);
    w.act(&w.chen, 1, &w.usdc.address, 69_000 * ONE);
    // $31,000 of cash and $60,000 of cover pay out $90,000.
    let had = w.usdc.balance(&w.asha);
    w.life.withdraw_with_help(&w.asha, &w.pool.address, &(200_000 * ONE));
    assert!(w.usdc.balance(&w.asha) >= had + 90_000 * ONE);
    assert!(w.pool.get_positions(&w.asha).supply.is_empty());
    w.books_balance();
}

#[test]
fn cover_has_a_limit_a_wait_and_an_end() {
    let w = bare_world(open_terms());
    w.usdc.mint(&w.ben, &(10_000 * ONE));
    let buy = |n: i128, days: u64| {
        w.life.try_cover(&w.ben, &w.pool.address, &(n * ONE), &(days * DAY))
    };
    assert_eq!(err(buy(9, 30)), Error::BadAmount);
    assert_eq!(err(buy(60_001, 30)), Error::BadAmount);
    assert_eq!(err(buy(20_000, 91)), Error::BadAmount);
    assert!(buy(20_000, 30).is_ok());
    w.act(&w.chen, 1, &w.usdc.address, 99_000 * ONE);
    let out = |n: i128| w.life.try_withdraw_with_help(&w.ben, &w.pool.address, &(n * ONE));
    assert_eq!(err(out(10_000)), Error::NotCovered); // still waiting
    w.pass(NOTICE / 5);
    assert_eq!(err(out(30_000)), Error::CoverTooSmall);
    assert!(out(10_000).is_ok());
    w.pass(30 * DAY);
    assert_eq!(err(out(5_000)), Error::NotCovered); // over
}

#[test]
fn nobody_can_buy_cover_once_the_panic_has_started() {
    let w = bare_world(open_terms());
    w.usdc.mint(&w.ben, &(1_000 * ONE));
    w.act(&w.chen, 1, &w.usdc.address, 90_000 * ONE);
    let buy = || err(w.life.try_cover(&w.ben, &w.pool.address, &(1_000 * ONE), &DAY));
    assert_eq!(buy(), Error::Refused);
    w.repay(100_000);
    w.feed.set_price(&w.xlm.address, &(30 * ONE));
    assert_eq!(buy(), Error::Refused);
}

/// A guard on what cover does NOT do: it can't be used to unload a broken pool
/// on the backers.
#[test]
fn cover_is_refused_when_the_pools_price_is_faked() {
    let w = open_world();
    w.act(&w.chen, 1, &w.usdc.address, 99_000 * ONE);
    w.feed.set_price(&w.xlm.address, &(30 * ONE));
    let out = || w.life.try_withdraw_with_help(&w.ben, &w.pool.address, &(50_000 * ONE));
    assert_eq!(err(out()), Error::Refused);
    w.feed.set_price(&w.xlm.address, &(ONE * 30 / 100));
    assert!(out().is_ok());
}

#[test]
fn money_promised_to_savers_cant_leave_the_fund() {
    let w = open_world();
    let all = w.life.balance(&w.fay);
    w.life.request_exit(&w.fay, &all);
    w.pass(NOTICE);
    assert_eq!(err(w.life.try_redeem(&w.fay, &all, &0)), Error::NotEnoughCash);
    w.life.redeem(&w.fay, &(all * 85 / 100), &0);
    w.books_balance();
    // Ben's cover still works after the backer took all she could.
    w.act(&w.chen, 1, &w.usdc.address, 99_000 * ONE);
    w.life.withdraw_with_help(&w.ben, &w.pool.address, &(50_000 * ONE));
    w.books_balance();
}

#[test]
fn lifeline_never_sells_more_than_it_can_pay() {
    let mut t = open_terms();
    t.limit = 2_000_000 * ONE;
    let w = bare_world(t);
    let mut sold = 0;
    let why = loop {
        let p = Address::generate(&w.env);
        w.usdc.mint(&p, &(1_000 * ONE));
        match w.life.try_cover(&p, &w.pool.address, &(40_000 * ONE), &(7 * DAY)) {
            Ok(_) => sold += 40_000,
            e => break err(e),
        }
        w.books_balance();
    };
    // Half of the $500,000 fund, whatever the pool's own limit says.
    assert_eq!((sold, why), (240_000, Error::Full));
}

#[test]
fn cover_can_be_made_longer_or_given_up() {
    let w = open_world();
    let at = |who: &Address| w.life.get_cover(who, &w.pool.address);
    let first = at(&w.ben).unwrap();
    let buy = |n: i128, d: u64| w.life.try_cover(&w.ben, &w.pool.address, &(n * ONE), &(d * DAY));
    assert_eq!(err(buy(50_000, 10)), Error::AlreadyCovered);
    assert_eq!(err(buy(60_000, 70)), Error::BadAmount); // 90 days is the most
    assert!(buy(60_000, 10).is_ok());
    let c = at(&w.ben).unwrap();
    // No new wait, and nothing is counted twice.
    assert_eq!((c.starts_at, c.ends_at), (first.starts_at, first.ends_at + 10 * DAY));
    assert_eq!(w.life.promised(), 60_000 * ONE);

    // Strangers can only clear it away once it's over.
    w.env.set_auths(&[]);
    assert!(w.life.try_end_cover(&w.ben, &w.pool.address).is_err());
    w.pass(40 * DAY);
    w.life.end_cover(&w.ben, &w.pool.address);
    assert_eq!((w.life.promised(), at(&w.ben)), (0, None));
    w.books_balance();
}

#[test]
fn cover_fees_are_earned_over_time() {
    let w = open_world();
    let paid = w.life.unearned();
    let gia = Address::generate(&w.env);
    w.usdc.mint(&gia, &(500_000 * ONE));
    // Someone who joins and leaves can't take the fees paid for later weeks.
    w.life.deposit(&gia, &(500_000 * ONE), &0);
    let s = w.life.balance(&gia);
    w.life.request_exit(&gia, &s);
    w.pass(NOTICE);
    let gain = w.life.redeem(&gia, &s, &0) - 500_000 * ONE;
    assert!(gain > 0 && gain < paid * 7 / 30, "{gain} of {paid}");
    w.pass(30 * DAY);
    w.life.deposit(&gia, &ONE, &0);
    assert_eq!(w.life.unearned(), 0);
    w.books_balance();
}

#[test]
fn closing_an_open_pool_keeps_cover_that_was_sold() {
    let w = open_world();
    assert_eq!(err(w.life.try_help(&w.pool.address)), Error::WrongStage);
    assert_eq!(err(w.life.try_stop(&w.sponsor, &w.pool.address)), Error::NotMember);
    w.life.stop(&w.council, &w.pool.address);
    let r = w.life.try_cover(&w.ben, &w.pool.address, &(60_000 * ONE), &DAY);
    assert_eq!(err(r), Error::WrongStage);
    assert_eq!(err(w.life.try_leave(&w.pool.address)), Error::StillOwes);
    w.act(&w.chen, 1, &w.usdc.address, 99_000 * ONE);
    w.life.withdraw_with_help(&w.ben, &w.pool.address, &(50_000 * ONE));
    w.repay(300_000);
    w.life.recover(&w.pool.address);
    w.pass(40 * DAY);
    w.life.end_cover(&w.ben, &w.pool.address);
    w.life.leave(&w.pool.address);
    assert_eq!(w.life.list_members().len(), 0);
}

/// Nobody's safety deposit stands in front of the fund here, so this is what
/// an open pool can really cost the backers.
#[test]
fn a_real_loss_in_an_open_pool_falls_on_the_backers() {
    let w = open_world();
    w.act(&w.chen, 1, &w.usdc.address, 99_000 * ONE);
    let added = w.life.withdraw_with_help(&w.ben, &w.pool.address, &(50_000 * ONE));
    let before = w.life.fund().1;
    w.feed.set_price(&w.xlm.address, &(ONE * 15 / 100));
    w.second.set_price(&w.xlm.address, &15_000_000_000_000);
    let (usdc, xlm) = (w.usdc.address.clone(), w.xlm.address.clone());
    w.pool.new_auction(&0, &w.dev, &vec![&w.env, usdc], &vec![&w.env, xlm], &100);
    let s = w.env.ledger().sequence();
    w.env.ledger().set_sequence_number(s + 450);
    w.act(&w.chen, 6, &w.dev, 100);
    if w.pool.get_positions(&w.dev).liabilities.len() > 0 {
        w.pool.bad_debt(&w.dev);
    }
    // Savers can't push a pool with bad debt onto the backers.
    let r = w.life.try_withdraw_with_help(&w.ben, &w.pool.address, &(5_000 * ONE));
    assert_eq!(err(r), Error::Refused);
    w.insurance.set(&0, &0);
    w.pool.bad_debt(&w.insurance.address);
    let after = w.life.fund().1;
    std::println!("paid {}, fund went from {} to {}", added / ONE, before / ONE, after / ONE);
    assert!(after < before && before - after <= added);
    w.books_balance();
}

// ------------------------------------------------------------- random runs

/// A small repeatable random number generator.
struct Dice(u64);
impl Dice {
    fn roll(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

#[test]
fn random_panics_money_always_adds_up() {
    let mut dice = Dice(20_261_227);
    let (mut helped, mut recovered, mut taken) = (0, 0, 0);
    for _ in 0..40 {
        let w = world();
        for _ in 0..25 {
            let n = (1 + dice.roll(120_000)) as i128 * ONE + dice.roll(9_999_999) as i128;
            let who = [&w.asha, &w.ben, &w.chen][dice.roll(3) as usize];
            match dice.roll(8) {
                0 | 1 => {
                    if let Ok(Ok(a)) =
                        w.life.try_withdraw_with_help(who, &w.pool.address, &n)
                    {
                        helped += (a > 0) as u32;
                    }
                }
                2 => helped += w.life.try_help(&w.pool.address).is_ok() as u32,
                3 => {
                    w.usdc.mint(&w.dev, &n);
                    w.try_act(&w.dev, 5, &w.usdc.address, n);
                }
                4 => {
                    w.try_act(&w.dev, 4, &w.usdc.address, n);
                }
                5 => recovered += w.life.try_recover(&w.pool.address).is_ok() as u32,
                6 => taken += w.life.try_take_pledge(&w.pool.address).is_ok() as u32,
                _ => w.pass(dice.roll(12 * DAY)),
            }
            w.books_balance();
            let m = w.m();
            assert!(m.principal >= 0 && m.fees >= 0 && m.covered >= 0);
            assert_eq!(m.pledge + m.covered, 25_000 * ONE);
            assert!(m.principal + m.covered <= 250_000 * ONE);
            let on_blend =
                w.pool.get_positions(&w.life.address).supply.get(0).unwrap_or(0);
            assert_eq!(m.pool_shares, on_blend);
            // No bad debt here, so depositors never lose.
            let (_, _, high, shares) = w.life.fund();
            assert!((high + 2) * 1_000 >= shares, "{high} {shares}");
        }
    }
    std::println!("helped {helped}, recovered {recovered}, safety deposit used {taken}");
    assert!(helped > 40 && recovered > 20 && taken > 0);
}

#[test]
fn random_savers_with_cover_are_always_paid_up_to_it() {
    let mut dice = Dice(20_270_101);
    let (mut paid, mut sold, mut back) = (0, 0, 0);
    for _ in 0..30 {
        let w = bare_world(open_terms());
        for p in [&w.asha, &w.ben, &w.chen] {
            w.usdc.mint(p, &(10_000 * ONE));
        }
        for _ in 0..30 {
            let n = (10 + dice.roll(60_000)) as i128 * ONE + dice.roll(9_999_999) as i128;
            let who = [&w.asha, &w.ben, &w.chen][dice.roll(3) as usize];
            let pool = &w.pool.address;
            // Chen takes nearly all the cash there is.
            let drain = || {
                let r = w.pool.get_reserve(&w.usdc.address);
                let cash = r.data.b_supply * r.data.b_rate / ONE_12
                    - r.data.d_supply * r.data.d_rate / ONE_12;
                w.try_act(&w.chen, 1, &w.usdc.address, cash * 99 / 100);
            };
            match dice.roll(9) {
                0 | 1 => {
                    let days = 1 + dice.roll(40);
                    sold += w.life.try_cover(who, pool, &n, &(days * DAY)).is_ok() as u32;
                }
                2 | 3 => {
                    if dice.roll(2) == 0 {
                        drain();
                    }
                    let r = w.pool.get_reserve(&w.usdc.address);
                    let up = r.data.d_supply * r.data.d_rate / ONE_12;
                    let cash = r.data.b_supply * r.data.b_rate / ONE_12 - up;
                    let has = w.pool.get_positions(who).supply.get(0).unwrap_or(0)
                        * r.data.b_rate
                        / ONE_12;
                    let t = w.env.ledger().timestamp();
                    let cover = w.life.get_cover(who, pool).filter(|c| {
                        t >= c.starts_at && t < c.ends_at
                    });
                    let ok = w.life.try_withdraw_with_help(who, pool, &n).is_ok();
                    // The promise itself: a gap inside the cover is always paid.
                    let gap = n.min(has) - (cash - up / 1_000_000);
                    if gap > 0 && has > 0 {
                        let owed = cover.is_some_and(|c| gap + 10 <= c.amount);
                        assert!(ok || !owed, "gap {gap}");
                        paid += ok as u32;
                    }
                }
                4 => {
                    w.usdc.mint(&w.dev, &(6 * n));
                    w.try_act(&w.dev, 5, &w.usdc.address, 6 * n);
                }
                5 => drain(),
                6 => {
                    if w.m().principal > 0 {
                        // Enough borrowers repay for Lifeline to be paid back.
                        w.usdc.mint(&w.dev, &(400_000 * ONE));
                        w.try_act(&w.dev, 5, &w.usdc.address, 400_000 * ONE);
                    }
                    back += w.life.try_recover(pool).is_ok() as u32;
                    let _ = w.life.try_end_cover(who, pool);
                }
                7 => {
                    let s = w.life.balance(&w.fay);
                    let _ = w.life.try_request_exit(&w.fay, &s);
                    w.pass(NOTICE);
                    let _ = w.life.try_redeem(&w.fay, &(s / 3), &0);
                }
                _ => w.pass(dice.roll(6 * DAY)),
            }
            w.books_balance();
            let m = w.m();
            assert_eq!(m.promised, w.life.promised());
            let each: i128 = [&w.asha, &w.ben, &w.chen]
                .iter()
                .map(|p| w.life.get_cover(p, pool).map_or(0, |c| c.amount))
                .sum();
            assert_eq!(each, m.promised);
        }
    }
    std::println!("sold {sold}, paid {paid}, brought home {back}");
    assert!(sold > 40 && paid >= 10 && back >= 5);
}
