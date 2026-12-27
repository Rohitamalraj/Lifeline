#![no_std]
//! Small SEP-41 token with total_supply(), admin() and set_admin().
//! For the demo only. For anything real, use OpenZeppelin's audited token.
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    token::TokenInterface, Address, Env, MuxedAddress, String,
};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum TokenError {
    BadAmount = 1,
    LowBalance = 2,
    LowAllowance = 3,
}

#[contracttype]
enum Key {
    Admin,
    Name,
    Symbol,
    Supply,
    Balance(Address),
    Allowance(Address, Address),
}

#[contracttype]
#[derive(Clone)]
struct Allowance {
    amount: i128,
    live_until: u32,
}

#[contractevent]
pub struct Transfer {
    #[topic]
    pub from: Address,
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Approve {
    #[topic]
    pub from: Address,
    #[topic]
    pub spender: Address,
    pub amount: i128,
    pub live_until_ledger: u32,
}

#[contractevent]
pub struct Mint {
    #[topic]
    pub to: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Burn {
    #[topic]
    pub from: Address,
    pub amount: i128,
}

const DAY: u32 = 17_280;

fn positive(env: &Env, amount: i128) {
    if amount < 0 {
        panic_with_error!(env, TokenError::BadAmount);
    }
}

fn balance_of(env: &Env, id: &Address) -> i128 {
    env.storage().persistent().get(&Key::Balance(id.clone())).unwrap_or(0)
}

fn set_balance(env: &Env, id: &Address, amount: i128) {
    let k = Key::Balance(id.clone());
    env.storage().persistent().set(&k, &amount);
    env.storage().persistent().extend_ttl(&k, 30 * DAY, 90 * DAY);
}

fn add_supply(env: &Env, delta: i128) {
    let s: i128 = env.storage().instance().get(&Key::Supply).unwrap_or(0);
    env.storage().instance().set(&Key::Supply, &(s + delta));
    env.storage().instance().extend_ttl(30 * DAY, 90 * DAY);
}

fn take(env: &Env, from: &Address, amount: i128) {
    let b = balance_of(env, from);
    if b < amount {
        panic_with_error!(env, TokenError::LowBalance);
    }
    set_balance(env, from, b - amount);
}

fn spend(env: &Env, from: &Address, spender: &Address, amount: i128) {
    let k = Key::Allowance(from.clone(), spender.clone());
    let a: Option<Allowance> = env.storage().temporary().get(&k);
    match a {
        Some(mut a) if a.amount >= amount && a.live_until >= env.ledger().sequence() => {
            a.amount -= amount;
            env.storage().temporary().set(&k, &a);
        }
        _ if amount == 0 => {}
        _ => panic_with_error!(env, TokenError::LowAllowance),
    }
}

#[contract]
pub struct DemoToken;

#[contractimpl]
impl DemoToken {
    pub fn __constructor(env: Env, admin: Address, name: String, symbol: String) {
        let s = env.storage().instance();
        s.set(&Key::Admin, &admin);
        s.set(&Key::Name, &name);
        s.set(&Key::Symbol, &symbol);
        s.set(&Key::Supply, &0i128);
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    pub fn set_admin(env: Env, new_admin: Address) {
        Self::admin(env.clone()).require_auth();
        env.storage().instance().set(&Key::Admin, &new_admin);
    }

    pub fn total_supply(env: Env) -> i128 {
        env.storage().instance().get(&Key::Supply).unwrap_or(0)
    }

    pub fn mint(env: Env, to: Address, amount: i128) {
        Self::admin(env.clone()).require_auth();
        positive(&env, amount);
        set_balance(&env, &to, balance_of(&env, &to) + amount);
        add_supply(&env, amount);
        Mint { to, amount }.publish(&env);
    }
}

#[contractimpl]
impl TokenInterface for DemoToken {
    fn allowance(env: Env, from: Address, spender: Address) -> i128 {
        let a: Option<Allowance> = env.storage().temporary().get(&Key::Allowance(from, spender));
        match a {
            Some(a) if a.live_until >= env.ledger().sequence() => a.amount,
            _ => 0,
        }
    }

    fn approve(env: Env, from: Address, spender: Address, amount: i128, live_until_ledger: u32) {
        from.require_auth();
        positive(&env, amount);
        let now = env.ledger().sequence();
        if amount > 0 && live_until_ledger < now {
            panic_with_error!(&env, TokenError::BadAmount);
        }
        let k = Key::Allowance(from.clone(), spender.clone());
        env.storage().temporary().set(&k, &Allowance { amount, live_until: live_until_ledger });
        if amount > 0 {
            let ttl = live_until_ledger - now;
            env.storage().temporary().extend_ttl(&k, ttl, ttl);
        }
        Approve { from, spender, amount, live_until_ledger }.publish(&env);
    }

    fn balance(env: Env, id: Address) -> i128 {
        balance_of(&env, &id)
    }

    fn transfer(env: Env, from: Address, to: MuxedAddress, amount: i128) {
        from.require_auth();
        positive(&env, amount);
        let to = to.address();
        take(&env, &from, amount);
        set_balance(&env, &to, balance_of(&env, &to) + amount);
        Transfer { from, to, amount }.publish(&env);
    }

    fn transfer_from(env: Env, spender: Address, from: Address, to: Address, amount: i128) {
        spender.require_auth();
        positive(&env, amount);
        spend(&env, &from, &spender, amount);
        take(&env, &from, amount);
        set_balance(&env, &to, balance_of(&env, &to) + amount);
        Transfer { from, to, amount }.publish(&env);
    }

    fn burn(env: Env, from: Address, amount: i128) {
        from.require_auth();
        positive(&env, amount);
        take(&env, &from, amount);
        add_supply(&env, -amount);
        Burn { from, amount }.publish(&env);
    }

    fn burn_from(env: Env, spender: Address, from: Address, amount: i128) {
        spender.require_auth();
        positive(&env, amount);
        spend(&env, &from, &spender, amount);
        take(&env, &from, amount);
        add_supply(&env, -amount);
        Burn { from, amount }.publish(&env);
    }

    fn decimals(_env: Env) -> u32 {
        7
    }

    fn name(env: Env) -> String {
        env.storage().instance().get(&Key::Name).unwrap()
    }

    fn symbol(env: Env) -> String {
        env.storage().instance().get(&Key::Symbol).unwrap()
    }
}
