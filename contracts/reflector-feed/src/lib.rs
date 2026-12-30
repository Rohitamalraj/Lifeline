#![no_std]
//! Real prices from Reflector, for contracts that ask by token address.
//!
//! Reflector's market feed names assets by symbol, like "XLM". Lifeline and
//! Blend ask for a token's address. This contract translates, and passes
//! Reflector's own price and time through untouched, so an old price still
//! looks old. The list of names is fixed when it's deployed.
use soroban_sdk::{contract, contractclient, contractimpl, contracttype, Address, Env, Map, Symbol};

const DAY_LEDGERS: u32 = 17_280;

/// SEP-40, as Reflector speaks it.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "SourceClient")]
#[allow(dead_code)]
pub trait Source {
    fn decimals(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}

#[contracttype]
enum Key {
    Source,
    Names,
}

#[contract]
pub struct ReflectorFeed;

#[contractimpl]
impl ReflectorFeed {
    /// `source` is Reflector. `names` says what it calls each token.
    pub fn __constructor(env: Env, source: Address, names: Map<Address, Symbol>) {
        env.storage().instance().set(&Key::Source, &source);
        env.storage().instance().set(&Key::Names, &names);
    }

    pub fn decimals(env: Env) -> u32 {
        source(&env).decimals()
    }

    /// Nothing for a token that isn't on the list.
    pub fn lastprice(env: Env, asset: Asset) -> Option<PriceData> {
        let Asset::Stellar(token) = asset else { return None };
        let names: Map<Address, Symbol> = env.storage().instance().get(&Key::Names).unwrap();
        source(&env).lastprice(&Asset::Other(names.get(token)?))
    }

    pub fn get_source(env: Env) -> Address {
        source(&env).address
    }
}

fn source(env: &Env) -> SourceClient<'_> {
    env.storage().instance().extend_ttl(30 * DAY_LEDGERS, 90 * DAY_LEDGERS);
    SourceClient::new(env, &env.storage().instance().get(&Key::Source).unwrap())
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{map, symbol_short, testutils::Address as _};

    /// Answers by symbol only, like Reflector's market feed.
    #[contract]
    struct FakeReflector;
    #[contractimpl]
    impl FakeReflector {
        pub fn decimals(_env: Env) -> u32 {
            14
        }
        pub fn lastprice(_env: Env, asset: Asset) -> Option<PriceData> {
            (asset == Asset::Other(symbol_short!("XLM")))
                .then_some(PriceData { price: 10_697_836_429_592, timestamp: 1_798_667_100 })
        }
    }

    #[test]
    fn translates_names_and_passes_the_price_through() {
        let env = Env::default();
        let [xlm, eurc, unknown] = [0; 3].map(|_| Address::generate(&env));
        let names = map![&env, (xlm.clone(), symbol_short!("XLM")), (eurc.clone(), symbol_short!("EURC"))];
        let reflector = env.register(FakeReflector, ());
        let feed = ReflectorFeedClient::new(&env, &env.register(ReflectorFeed, (&reflector, names)));
        assert_eq!(feed.decimals(), 14);
        let p = feed.lastprice(&Asset::Stellar(xlm)).unwrap();
        assert_eq!((p.price, p.timestamp), (10_697_836_429_592, 1_798_667_100));
        // Reflector has no price, or we don't know the token.
        assert_eq!(feed.lastprice(&Asset::Stellar(eurc)), None);
        assert_eq!(feed.lastprice(&Asset::Stellar(unknown)), None);
        assert_eq!(feed.lastprice(&Asset::Other(symbol_short!("XLM"))), None);
    }
}
