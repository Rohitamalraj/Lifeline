# Lifeline

**The emergency fund that keeps withdrawals open.** Lifeline is a shared fund on Stellar that lending pools join before a crisis. When a member pool runs short of cash, Lifeline tops it up in the same transaction, so people can still withdraw.

It is for lending pool owners who want depositors to trust them, and for the people and apps whose money sits in those pools.

> Testnet only. Not audited. The fund can lose money, and it can refuse to help.

## Use it

You need Node 22.18 or newer. No keys and no environment variables.

```bash
cd web && npm ci && npm run dev
```

Open the address it prints, then press **Open the app**. Use a test account, which is made in your browser and comes with test money, or connect the [Freighter](https://www.freighter.app) wallet set to Testnet. Everyone shares the same pools and the same fund.

| You are | Page | What you can do |
|---|---|---|
| A saver or borrower | Pools | Save, withdraw, borrow and repay in Blend pools. If a covered pool runs short, your withdrawal brings Lifeline in. |
| A backer | Fund | Put money into the emergency fund, earn its fees, give notice and take your money out. |
| A pool owner | Protect | Open a Blend pool, put it under cover, add fees, freeze it, leave. A contract with fixed rules decides, not a person. |
| Anyone | Any pool | Call for help when a pool is short, and send the fund's money home when it has recovered. |
| Curious about real money | Checker | See if Blend's live pools on the main network would pass Lifeline's checks today, and what a rush would do to them. Read-only. |

**To see it work in two minutes:** open Harbour, save $10,000, press **Make savers leave**, then withdraw. You are paid in full and the message says how much Lifeline added. Do the same in Summit, which has no Lifeline, and Blend refuses.

The front page also has a guided bank run. It builds two private pools for you, empties both, and lets you fake a price to see Lifeline refuse.

## The problem

A lending pool lends out most of what people deposit. If many people withdraw at once, the cash runs out and everyone else waits for borrowers to repay.

In April 2026, over $6 billion left Aave in a day after the KelpDAO hack. Several of its pools were fully lent out, so the remaining depositors [couldn't withdraw](https://www.coindesk.com/markets/2026/04/20/a-usd300m-borrowing-spike-on-aave-signals-liquidity-crunch-after-exploit). The [rescue](https://www.omarmoonis.com/blog/defi-united-we-stand/) was put together after the damage. That rescue mostly covered money that was lost. Lifeline covers a different part of the problem: money that is lent out but still owed.

## Other ways to run it

| What | Command | Needs |
|---|---|---|
| Contract tests, against Blend's real pool code | `cargo test` | Rust |
| Every action in the app on testnet, checked (about 2 minutes) | `cd web && npm ci && npm run e2e:app` | Node 22.18+ |
| The front page's bank run on testnet, checked (about 2 minutes) | `cd web && npm ci && npm run e2e` | Node 22.18+ |
| The same story from the terminal, deploying everything fresh (about 8 minutes) | `bash scripts/demo.sh` | Rust with `wasm32v1-none`, [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.x, bash 4.4+, OpenSSL |

`demo.sh` keeps its keys in `.demo-keys/` and never touches your own Stellar keys. It stops with an error if any step doesn't do what this README says.

## Proof on testnet

Contract IDs and transaction links from a full run are in [docs/evidence.md](docs/evidence.md). The app's contracts are in [web/src/market.json](web/src/market.json), and the front page's are in [web/src/deployed.json](web/src/deployed.json).

## How it works

```
 Website, bot or anyone            Lifeline contract                Blend (real code)
 withdraw_with_help  ------>  1. check the warning signs  ------>  pool, factory
 help, recover                2. deposit the missing cash ------>  pool
                              3. the user's withdrawal    ------>  pool pays the user
                                       |
                                       +--> two price feeds, the pool's insurance
```

- **Join early.** The pool's sponsor locks a safety deposit and prepays a yearly fee. New members wait before they can get help, so fund depositors who dislike a new pool can leave first.
- **Get help.** Help starts when a pool is 95% lent out and brings it back to 92%. Lifeline deposits like any other saver, so the pool needs no changes.
- **Pay it back.** When borrowers repay, anyone can call `recover`. The money returns with the interest it earned.
- **If it isn't paid back,** the sponsor's safety deposit pays first, then the fund.

No function lets anyone move the fund's cash by hand, and the contract can't be upgraded.

### Who lets pools in

Lifeline has a council that invites pools and can stop new help. In the app, the council is a contract, [`contracts/desk`](contracts/desk/src/lib.rs), so nobody approves pools by hand. A pool's admin applies, and the desk checks the price feed, the borrowing cap and how much the pool lends against collateral. Everyone gets the same terms. Memberships end after two days on testnet, so the eight places free up.

## When it refuses, and why

Lifeline checks these before every top-up. If one fails, no money moves. They are warning signs. They can't prove that a pool is healthy.

| Code | Lifeline refuses when |
|---|---|
| 1 | The pool is still waiting, was stopped or has left |
| 2 | Its prepaid fees ran out |
| 3 | Earlier help hasn't come back in time |
| 4 | Blend shows the pool as on ice or frozen |
| 5 | New borrowers could take the help, because the pool's borrowing cap is above our target |
| 6 | The pool's insurance is holding unpaid debt |
| 7 | 30% or more of the insurance has asked to leave |
| 8 | Any price is missing, old or too far from a second feed |

A pool can never hold more than its agreed limit, or more than half of the fund.

## What's new and what isn't

Central banks have lent to banks in a panic for over a century. That idea isn't ours.

In crypto, [Exeunt](https://github.com/0xanhbuilder/exeunt) and [Selio](https://github.com/shibeedev/selio) buy stuck deposits at a discount, and [FirstOut](https://github.com/Sayangenri/firstout) withdraws for you when cash returns. [Morpho's allocator](https://docs.morpho.org/build/borrow/concepts/public-allocator/) moves cash between Morpho's own markets. We found no standing emergency fund shared by separate lending pools.

## What's real and what's a stand-in

| Real | Stand-in, for the demo |
|---|---|
| Blend's pool and pool factory: the published, unmodified files in `vendor/blend` | USDC and XLM are test tokens |
| Every transaction, on Stellar testnet | Both price feeds, so you can fake a price |
| All of Lifeline's rules | The pool's insurance contract |
| The main-network numbers in the checker | The other savers and borrowers in each pool |
| | Notice periods are minutes in the app and seconds in the bank run. Real ones would be days. |

[`contracts/demo-market`](contracts/demo-market/src/lib.rs) runs the app's faucet and plays the crowd in its pools. [`contracts/demo-stage`](contracts/demo-stage/src/lib.rs) does the same for the front page's bank run. Neither is part of the product.

## Known limits

- **The fund can lose money.** In our worst-case test, XLM halves, a borrower's whole loan goes unpaid and the pool's insurance is empty. Lifeline had put in $179,544. After the $25,000 safety deposit, the fund fell from about $500,000 to $359,819. The test is `a_real_loss_hits_the_safety_deposit_first`.
- **It can't save everyone.** One big panic, or several at once, can use up the fund. Knowing that help is limited could make some people rush.
- **The joining rules can be fooled.** The desk checks what a contract can see. A bad pool could still pass, and the safety deposit covers only a tenth of its limit. The council can't move money.
- **It may refuse pools that are live today.** Several of Blend's older pools are on ice or frozen, and Lifeline would turn those away. The app's checker shows today's state.
- **Stellar's need is smaller than Ethereum's today.** The biggest freezes happened on Ethereum.
- **Someone has to call it.** Users do when they withdraw. Deposits used as collateral can't use `withdraw_with_help`.
- **Bugs can't be patched,** because there are no upgrades. It needs an audit before real money.
- **Real price feeds need an adapter** that answers `lastprice` for a token's address.

## Tests

`cargo test` runs 30 tests against Blend's compiled pool and factory. They cover the main story, signatures, every refusal above, faked prices, late money, a real write-off, a rigged share price, and 40 random panics where the books must match the cash after every step. The app's market and joining desk are tested together with Lifeline.

Not tested yet: signing with Freighter in an automated test, several member pools in trouble at once, Blend's real insurance contract, and real price feeds.

## More

- [Protect your pool](docs/JOIN.md): what joining costs and how it works
- [AGENTS.md](AGENTS.md): layout and commands for developers and coding agents

MIT license. Blend's files in `vendor/blend` are under [their own MIT license](vendor/blend/LICENSE).
