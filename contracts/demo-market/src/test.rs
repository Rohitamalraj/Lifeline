extern crate std;
// The whole app on a test ledger: the market, the joining desk and Lifeline,
// with Blend's real pool and factory.
use super::{DemoMarket, DemoMarketClient, MarketError, Parts, ONE, ONE_12, SUPPLY, WITHDRAW};
use soroban_sdk::{vec, Address, BytesN, Env, IntoVal, String};
use demo_insurance::DemoInsurance;
use demo_oracle::{DemoOracle, DemoOracleClient};
use demo_token::{DemoToken, DemoTokenClient};
use desk::{Desk, DeskClient, DeskError, Rules};
use lifeline::{Health, Lifeline, LifelineClient, Stage};
use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};

mod blend {
    soroban_sdk::contractimport!(file = "../../vendor/blend/pool.wasm");
}
mod blend_factory {
    soroban_sdk::contractimport!(file = "../../vendor/blend/pool_factory.wasm");
}

const NOTICE: u64 = 600;
const STAY: u64 = 2 * 86_400;

struct World {
    env: Env,
    usdc: DemoTokenClient<'static>,
    market: DemoMarketClient<'static>,
    desk: DeskClient<'static>,
    life: LifelineClient<'static>,
    founder: Address,
    other_feed: Address,
}

fn world() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(1_800_000_000);
    let founder = Address::generate(&env);
    let coin = |n: &str| {
        let n = String::from_str(&env, n);
        DemoTokenClient::new(&env, &env.register(DemoToken, (&founder, &n, &n)))
    };
    let (usdc, xlm) = (coin("USDC"), coin("XLM"));
    let feeds = [0; 3].map(|_| {
        let f = DemoOracleClient::new(&env, &env.register(DemoOracle, (&founder, 7u32)));
        f.set_price(&usdc.address, &ONE);
        f.set_price(&xlm.address, &(ONE * 3 / 10));
        f.address
    });
    let insurance = env.register(DemoInsurance, (&founder,));
    let meta = blend_factory::PoolInitMeta {
        backstop: insurance.clone(),
        blnd_id: usdc.address.clone(),
        pool_hash: env.deployer().upload_contract_wasm(blend::WASM),
    };
    let factory = env.register(blend_factory::WASM, (meta,));
    let [feed, second_feed, other_feed] = feeds;
    let parts = Parts {
        usdc: usdc.address.clone(),
        xlm: xlm.address.clone(),
        factory: factory.clone(),
        feed: feed.clone(),
    };
    let market = DemoMarketClient::new(&env, &env.register(DemoMarket, (parts,)));
    let rules = Rules {
        founder: founder.clone(),
        cash: usdc.address.clone(),
        feed,
        second_feed,
        insurance,
        min_limit: 1_000 * ONE,
        max_limit: 100_000 * ONE,
        stay_secs: STAY,
        open_limit: 400_000 * ONE,
        min_saved: 100_000 * ONE,
    };
    let desk = DeskClient::new(&env, &env.register(Desk, (rules,)));
    let life = LifelineClient::new(
        &env,
        &env.register(Lifeline, (&desk.address, &usdc.address, &factory, NOTICE)),
    );
    desk.open(&life.address);
    usdc.mint(&founder, &(1_000_000 * ONE));
    life.deposit(&founder, &(1_000_000 * ONE), &0);
    usdc.set_admin(&market.address);
    xlm.set_admin(&market.address);
    World { env, usdc, market, desk, life, founder, other_feed }
}

impl World {
    fn person(&self) -> Address {
        let p = Address::generate(&self.env);
        self.market.faucet(&p);
        p
    }
    fn pool(&self, owner: &Address) -> blend::Client<'static> {
        let pool = self.market.create(owner, &String::from_str(&self.env, "Harbour"));
        self.market.open(&pool);
        blend::Client::new(&self.env, &pool)
    }
    fn member(&self) -> (Address, blend::Client<'static>) {
        let owner = self.person();
        let pool = self.pool(&owner);
        let terms = self.desk.apply(&owner, &pool.address, &(100_000 * ONE));
        let same = self.life.get_member(&pool.address).terms;
        assert_eq!((terms.limit, terms.pledge), (same.limit, same.pledge));
        self.life.join(&pool.address, &same, &(1_000 * ONE));
        self.pass(2 * NOTICE);
        assert_eq!(self.life.health(&pool.address), Health::Ok);
        (owner, pool)
    }
    fn pass(&self, secs: u64) {
        self.env.ledger().with_mut(|l| {
            l.timestamp += secs;
            l.sequence_number += (secs / 5) as u32;
        });
    }
    fn lent(&self, pool: &blend::Client) -> i128 {
        let d = pool.get_reserve(&self.usdc.address).data;
        d.d_supply * d.d_rate / ONE_12 * 1_000 / (d.b_supply * d.b_rate / ONE_12)
    }
    fn act(&self, who: &Address, pool: &blend::Client, kind: u32, whole: i128) -> bool {
        let r = blend::Request {
            request_type: kind,
            address: self.usdc.address.clone(),
            amount: whole * ONE,
        };
        pool.try_submit(who, who, who, &vec![&self.env, r]).is_ok()
    }
}

macro_rules! refused {
    ($call:expr, $err:expr) => {
        match $call {
            Err(Ok(e)) => assert_eq!(e, soroban_sdk::Error::from_contract_error($err as u32)),
            _ => std::panic!("expected a refusal"),
        }
    };
}

#[test]
fn one_visitor_can_live_the_whole_story() {
    let w = world();
    let (_, pool) = w.member();
    assert_eq!(w.lent(&pool), 850);
    let ben = w.person();
    assert!(w.act(&ben, &pool, SUPPLY, 20_000));
    w.market.rush(&pool.address);
    assert!(w.lent(&pool) >= 989);
    assert!(!w.act(&ben, &pool, WITHDRAW, 20_000), "the pool can't pay Ben by itself");

    let added = w.life.withdraw_with_help(&ben, &pool.address, &(30_000 * ONE));
    assert!(added > 0);
    assert!((w.usdc.balance(&ben) - 25_000 * ONE).abs() < ONE);
    assert!((919..=920).contains(&w.lent(&pool)));

    w.market.calm(&pool.address, &w.life.address);
    w.life.recover(&pool.address);
    assert_eq!(w.life.get_member(&pool.address).principal, 0);
    assert!((849..=851).contains(&w.lent(&pool)));
    // And again, so the shared market never wears out.
    for _ in 0..5 {
        w.market.rush(&pool.address);
        assert!(w.life.help(&pool.address) > 0);
        w.market.calm(&pool.address, &w.life.address);
        w.life.recover(&pool.address);
    }
    assert_eq!(w.life.get_member(&pool.address).principal, 0);
}

#[test]
fn the_desk_only_admits_pools_that_fit_its_rules() {
    let w = world();
    let owner = w.person();
    let pool = w.pool(&owner);
    let ok = 50_000 * ONE;
    refused!(w.desk.try_apply(&w.person(), &pool.address, &ok), DeskError::NotPoolAdmin);
    refused!(w.desk.try_apply(&owner, &pool.address, &(100_001 * ONE)), DeskError::BadLimit);
    refused!(w.desk.try_apply(&owner, &pool.address, &1), DeskError::BadLimit);
    pool.set_status(&4);
    refused!(w.desk.try_apply(&owner, &pool.address, &ok), DeskError::PoolStopped);
    pool.set_status(&3);
    pool.update_status();

    // Pools made elsewhere, by the same factory, with settings we don't accept.
    let parts = w.market.get_parts();
    let make = |n: u8, feed: &Address, c: u32, cap: u32| {
        let p = blend_factory::Client::new(&w.env, &parts.factory).deploy(
            &owner, &String::from_str(&w.env, "x"), &BytesN::from_array(&w.env, &[n; 32]),
            feed, &1_000_000, &4, &0,
        );
        let p = blend::Client::new(&w.env, &p);
        let mut rc = pool.get_reserve(&w.usdc.address).config;
        rc.c_factor = c;
        rc.max_util = cap;
        p.queue_set_reserve(&w.usdc.address, &rc);
        p.set_reserve(&w.usdc.address);
        p.set_status(&3);
        p.update_status();
        p.address
    };
    let bad = [
        (make(1, &w.other_feed, 7_500_000, 9_000_000), DeskError::UnknownFeed),
        (make(2, &parts.feed, 9_500_000, 9_000_000), DeskError::RiskyLoans),
        (make(3, &parts.feed, 7_500_000, 9_500_000), DeskError::BorrowCapTooHigh),
    ];
    for (p, why) in bad {
        refused!(w.desk.try_apply(&owner, &p, &ok), why);
    }
    w.desk.apply(&owner, &pool.address, &ok);
    assert_eq!(w.life.get_member(&pool.address).stage, Stage::Invited);
}

/// Nobody asked the pool's owner. A visitor opens it, buys cover and gets out.
#[test]
fn a_visitor_can_open_a_pool_to_savers_and_cover_themselves() {
    let w = world();
    let pool = w.pool(&w.person());
    let (ben, amy) = (w.person(), w.person());
    let empty = w.market.create(&ben, &String::from_str(&w.env, "Empty"));
    refused!(w.desk.try_offer(&ben, &empty), DeskError::TooSmall);
    w.desk.offer(&ben, &pool.address);
    assert_eq!(w.life.get_member(&pool.address).stage, Stage::Open);
    for p in [&ben, &amy] {
        assert!(w.act(p, &pool, SUPPLY, 20_000));
    }
    w.life.cover(&ben, &pool.address, &(20_000 * ONE), &(7 * 86_400));
    w.pass(NOTICE / 5);
    w.market.rush(&pool.address);
    refused!(
        w.life.try_withdraw_with_help(&amy, &pool.address, &(20_000 * ONE)),
        lifeline::Error::NotCovered
    );
    assert!(w.life.withdraw_with_help(&ben, &pool.address, &(30_000 * ONE)) > 0);
    // 2% a year on $20,000 for a week is $7.67.
    assert!(w.usdc.balance(&ben) > 24_992 * ONE);
    w.market.calm(&pool.address, &w.life.address);
    w.life.recover(&pool.address);
    assert_eq!(w.life.get_member(&pool.address).principal, 0);
    // It runs out like any other place, once the cover sold has ended.
    w.pass(STAY);
    w.desk.close(&pool.address);
    w.pass(7 * 86_400);
    w.life.end_cover(&ben, &pool.address);
    w.life.leave(&pool.address);
    assert_eq!(w.life.list_members().len(), 0);
}

#[test]
fn membership_runs_out_and_the_sponsor_gets_the_deposit_back() {
    let w = world();
    let (owner, pool) = w.member();
    refused!(w.desk.try_close(&pool.address), DeskError::TooEarly);
    w.pass(STAY);
    w.desk.close(&pool.address);
    assert_eq!(w.life.health(&pool.address), Health::NotActive);
    let before = w.usdc.balance(&owner);
    let back = w.life.leave(&pool.address);
    assert!(back > 10_990 * ONE);
    assert_eq!(w.usdc.balance(&owner), before + back);
    assert_eq!(w.life.list_members().len(), 0);
    // The founder's own pools don't run out.
    let house = w.pool(&w.founder);
    w.desk.apply(&w.founder, &house.address, &(100_000 * ONE));
    w.pass(100 * STAY);
    refused!(w.desk.try_close(&house.address), DeskError::TooEarly);
}

#[test]
fn nobody_can_join_the_market_or_the_desk_through_the_back_door() {
    let w = world();
    let owner = w.person();
    let pool = w.pool(&owner);
    refused!(w.desk.try_open(&owner), DeskError::AlreadyReady);
    refused!(w.market.try_open(&pool.address), MarketError::AlreadyOpen);
    refused!(w.market.try_rush(&owner), MarketError::UnknownPool);
    // Someone else's signature doesn't open the desk for a pool's owner.
    let stranger = w.person();
    w.env.set_auths(&[]);
    let limit = 50_000 * ONE;
    let r = w.desk.mock_auths(&[MockAuth {
        address: &stranger,
        invoke: &MockAuthInvoke {
            contract: &w.desk.address,
            fn_name: "apply",
            args: (&owner, &pool.address, limit).into_val(&w.env),
            sub_invokes: &[],
        },
    }]).try_apply(&owner, &pool.address, &limit);
    assert!(r.is_err());
}

#[test]
fn one_read_shows_members_and_other_pools() {
    let w = world();
    let (owner, pool) = w.member();
    for _ in 0..9 {
        w.market.create(&owner, &String::from_str(&w.env, "More"));
    }
    let v = w.market.look(&w.life.address, &w.desk.address, &owner, &0, &30);
    assert_eq!(v.len(), 7);
    let pools: soroban_sdk::Vec<soroban_sdk::Vec<soroban_sdk::Val>> = v.get_unchecked(3).into_val(&w.env);
    assert_eq!(pools.len(), 7, "the first three and the newest four");
    // Pages add up to the same list.
    let page = |skip: u32| -> soroban_sdk::Vec<soroban_sdk::Vec<soroban_sdk::Val>> {
        w.market.look(&w.life.address, &w.desk.address, &owner, &skip, &4).get_unchecked(3).into_val(&w.env)
    };
    assert_eq!((page(0).len(), page(4).len(), page(8).len()), (4, 3, 0));
    let first: super::Listing = pools.get_unchecked(0).get_unchecked(0).into_val(&w.env);
    assert_eq!(first.pool, pool.address);
}

#[test]
fn owners_can_always_find_their_newest_pools() {
    let w = world();
    let (me, other) = (w.person(), w.person());
    let name = String::from_str(&w.env, "Pool");
    let make = |who: &Address, n: u32| (0..n).for_each(|_| drop(w.market.create(who, &name)));
    make(&other, 3);
    make(&me, 1);
    make(&other, 5);
    let seen = |who: &Address| {
        let v = w.market.look(&w.life.address, &w.desk.address, who, &0, &1);
        let total: u32 = v.get_unchecked(5).into_val(&w.env);
        total
    };
    // Three first pools and the newest four, plus my own older one.
    assert_eq!((seen(&other), seen(&me)), (7, 8));
    // It keeps the newest four, so the read stays small.
    make(&me, 6);
    make(&other, 4);
    assert_eq!(seen(&me), 11);
}
