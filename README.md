# Lifeline

**Cover your savings in a lending pool, and withdraw even when the pool is out of cash.** Lifeline is a shared emergency fund on Stellar. You pay a small fee in advance, and the fund sets cash aside for you. If the pool can't pay you, Lifeline adds what's missing in the same transaction, up to the amount you covered.

It works with [Blend](https://www.blend.capital) pools as they are. The pool's owner doesn't have to do anything. An owner can also cover everyone in their pool instead.

> Testnet only. Not audited. The fund can lose money, and it can refuse to help.

## Check it in two minutes

```bash
cd web && npm ci && npm run judge
```

This starts a bank run on testnet with new accounts and tests 13 claims, with a link to each transaction. The same check has a button at `/judge` on the website. You need Node 22.18 or newer. No keys and no environment variables.

| It shows | Result |
|---|---|
| A saver buys $60,000 of cover for a week. The pool's owner does nothing | Costs $23.01 |
| After a rush, that saver takes $50,000 out of a pool with $10,000 left | Paid in full |
| The same saver, in the same kind of pool without Lifeline | Refused by Blend |
| Someone without cover asks for help | Refused |
| Someone tries to buy cover after the rush has started | Refused |
| The pool's price feed is faked | Refused, because it doesn't match Reflector |
| Borrowers repay | The fund gets its money back |

## Use it

```bash
cd web && npm ci && npm run dev
```

Open the address it prints, then press **Open the app**. Use a test account, which is made in your browser and comes with test money, or connect the [Freighter](https://www.freighter.app) wallet set to Testnet. Everyone shares the same pools and the same fund.

| You are | Page | What you can do |
|---|---|---|
| A saver or borrower | Pools | Save, withdraw, borrow and repay in Blend pools. Buy cover for your own savings. If the pool runs short, your withdrawal brings Lifeline in. |
| A backer | Fund | Put money into the emergency fund, earn its fees, give notice and take your money out. |
| A pool owner | Protect | Open a Blend pool, then cover everyone in it or let savers cover themselves. Add fees, freeze it, leave. A contract with fixed rules decides, not a person. |
| Anyone | Any pool | Call for help when a pool is short, and send the fund's money home when it has recovered. |
| Curious about real money | Checker | See if Blend's live pools on the main network would pass Lifeline's checks today, and what a rush would do to them. Read-only. |

**To see it work in two minutes:** open Meadow, save $10,000 and buy $10,000 of cover. Wait a minute for it to start, press **Make savers leave**, then withdraw. You are paid in full and the message says how much Lifeline added. Do the same in Summit, which has no Lifeline, and Blend refuses. In Harbour the owner has covered everyone, so you don't need to buy anything.

The front page also has a guided bank run. It builds two private pools for you, empties both, and lets you fake a price to see Lifeline refuse.

## The problem

A lending pool lends out most of what people deposit. If many people withdraw at once, the cash runs out and everyone else waits for borrowers to repay.

In April 2026, over $6 billion left Aave in a day after the KelpDAO hack. Several of its pools were fully lent out, so the remaining depositors [couldn't withdraw](https://www.coindesk.com/markets/2026/04/20/a-usd300m-borrowing-spike-on-aave-signals-liquidity-crunch-after-exploit). The [rescue](https://www.omarmoonis.com/blog/defi-united-we-stand/) was put together after the damage. That rescue mostly covered money that was lost. Lifeline covers a different part of the problem: money that is lent out but still owed.

## Other ways to run it

| What | Command | Needs |
|---|---|---|
| Contract tests, against Blend's real pool code | `cargo test` | Rust |
| Every action in the app on testnet, checked (about 2 minutes) | `cd web && npm ci && npm run e2e:app` | Node 22.18+ |
| The rescue bot, which watches the app's pools | `cd web && npm ci && npm run bot` | Node 22.18+ |
| The front page's bank run on testnet, checked (about 2 minutes) | `cd web && npm ci && npm run e2e` | Node 22.18+ |
| The same story from the terminal, deploying everything fresh (about 8 minutes) | `bash scripts/demo.sh` | Rust with `wasm32v1-none`, [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.x, bash 4.4+, OpenSSL |

The bot does the jobs anyone may do: call for help, bring money home, and clear cover that has run out. It has no special rights. `npm run bot -- --dry` only says what it would do. To get Telegram messages, set `TELEGRAM_TOKEN` and `TELEGRAM_CHAT` for a bot you made.

`demo.sh` keeps its keys in `.demo-keys/` and never touches your own Stellar keys. It stops with an error if any step doesn't do what this README says.

## Proof on testnet

From one `npm run judge`: [cover is bought](https://stellar.expert/explorer/testnet/tx/1ff44739a673c37d058daeb2b59bf4fe2e495bc65238b3119ca9dcb2ac91f701), [the pool is emptied](https://stellar.expert/explorer/testnet/tx/4d5badf19d9391144e8c2ef5a33b10cf86915c601d5f7a30e0d088281c20a877), [the saver is paid $50,000 with $40,000.21 from Lifeline](https://stellar.expert/explorer/testnet/tx/5ddfb4bc07916477640f5e606a992301b7fc065956dfbc70449e3e96b706bb8a), [the money comes home](https://stellar.expert/explorer/testnet/tx/b23b662c271bcdbd1d7adee432b21bce31008126d8ac93f94a5cb83b3f285cde).

Contract IDs and transaction links from a full `demo.sh` run, where the owner covers everyone, are in [docs/evidence.md](docs/evidence.md). The app's contracts are in [web/src/market.json](web/src/market.json), and the front page's are in [web/src/deployed.json](web/src/deployed.json).

## How it works

```
 Website, bot or anyone            Lifeline contract                Blend (real code)
 withdraw_with_help  ------>  1. check the warning signs  ------>  pool, factory
 help, recover                2. deposit the missing cash ------>  pool
                              3. the user's withdrawal    ------>  pool pays the user
                                       |
                                       +--> two price feeds, the pool's insurance
```

There are two kinds of cover. A pool has one or the other.

| | You cover yourself | The owner covers everyone |
|---|---|---|
| Who pays | Each saver, in advance | The pool's owner, in advance |
| Price in the app | 2% a year. $10,000 for a week is $3.84 | 1% a year of the limit, plus 5% on money in use |
| What Lifeline adds | Exactly what's missing for your withdrawal, up to your cover | Enough to bring the pool from 95% lent out back to 92% |
| Is cash set aside? | Yes, all of it. Nobody else can use it | No. The first to need it are served first |
| If the pool never pays back | The fund takes the loss | The owner's safety deposit pays first, then the fund |

- **Get cover early.** It takes a while to start, and nobody can buy it once 95% of a pool is lent out. So people can't wait for the panic.
- **Get help.** Lifeline deposits like any other saver, so the pool needs no changes.
- **Pay it back.** When borrowers repay, anyone can call `recover`. The money returns with the interest it earned.
- **The fund earns cover fees bit by bit,** as the time they pay for passes.

No function lets anyone move the fund's cash by hand, and the contract can't be upgraded.

### Who lets pools in

Lifeline has a council that invites pools and can stop new help. In the app, the council is a contract, [`contracts/desk`](contracts/desk/src/lib.rs), so nobody approves pools by hand. A pool's admin applies, and the desk checks the price feed, the borrowing cap and how much the pool lends against collateral. Everyone gets the same terms. Anyone can ask the desk to open a pool to its savers, and the same rules decide. Memberships end after two days on testnet, so the eight places free up.

## When it refuses, and why

Lifeline checks these before every top-up, whoever paid for the cover, and before it sells cover. If one fails, no money moves. They are warning signs. They can't prove that a pool is healthy.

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

A pool can never hold more than its agreed limit, or more than half of the fund. One person can buy at most a quarter of a pool's limit.

## What's new and what isn't

Central banks have lent to banks in a panic for over a century. That idea isn't ours.

In crypto, [Exeunt](https://github.com/0xanhbuilder/exeunt) and [Selio](https://github.com/shibeedev/selio) buy stuck deposits at a discount, and [FirstOut](https://github.com/Sayangenri/firstout) withdraws for you when cash returns. [Morpho's allocator](https://docs.morpho.org/build/borrow/concepts/public-allocator/) moves cash between Morpho's own markets. We found no standing emergency fund shared by separate lending pools.

## What's real and what's a stand-in

| Real | Stand-in, for the demo |
|---|---|
| Blend's pool and pool factory: the published, unmodified files in `vendor/blend` | USDC and XLM are test tokens |
| Every transaction, on Stellar testnet | In the bank run, the pool's own price feed follows Reflector until you fake it |
| Prices, from [Reflector](https://reflector.network)'s testnet feed, through a [small adapter](contracts/reflector-feed/src/lib.rs) | In `demo.sh`, both price feeds |
| All of Lifeline's rules | The pool's insurance contract |
| The main-network numbers in the checker | The other savers and borrowers in each pool |
| | Notice periods are minutes in the app and seconds in the bank run. Real ones would be days. |

[`contracts/demo-market`](contracts/demo-market/src/lib.rs) runs the app's faucet and plays the crowd in its pools. [`contracts/demo-stage`](contracts/demo-stage/src/lib.rs) does the same for the front page's bank run. Neither is part of the product.

## Known limits

- **The fund can lose money.** In our worst-case test, XLM halves, a borrower's whole loan goes unpaid and the pool's insurance is empty. Lifeline had put in $179,544. After the $25,000 safety deposit, the fund fell from about $500,000 to $359,819. The test is `a_real_loss_hits_the_safety_deposit_first`.
- **Cover that savers buy has no safety deposit behind it.** In the same worst case, a saver was paid $49,045 and the fund fell from $499,999 to $450,954. The people backing the fund carry that risk, and we don't know yet if 2% a year is the right price for it.
- **Setting all the cash aside is safe but expensive.** Cash that waits for one saver earns little. A bigger version would need to put idle cash to work.
- **Cover isn't a guarantee.** If one of the eight checks fails, Lifeline refuses, even if you paid. That includes a pool with bad debt, which is when you'd want it most.
- **It can't save everyone.** One big panic, or several at once, can use up the fund. Knowing that help is limited could make some people rush.
- **The joining rules can be fooled.** The desk checks what a contract can see. A bad pool could still pass, and the safety deposit covers only a tenth of its limit. The council can't move money.
- **It may refuse pools that are live today.** Several of Blend's older pools are on ice or frozen, and Lifeline would turn those away. The app's checker shows today's state.
- **Stellar's need is smaller than Ethereum's today.** The biggest freezes happened on Ethereum.
- **Someone has to call it.** Users do when they withdraw. Deposits used as collateral can't use `withdraw_with_help`.
- **Bugs can't be patched,** because there are no upgrades. It needs an audit before real money.
- **We rely on Reflector.** If its price is missing or old, Lifeline refuses until it's back.

## Tests

`cargo test` runs 45 tests against Blend's compiled pool and factory. They cover both kinds of cover, signatures, every refusal above, faked prices, late money, real write-offs, a rigged share price, and random panics where the books must match the cash after every step. One random test checks that savers with cover are always paid up to it while the checks pass. The app's market and joining desk are tested together with Lifeline.

Not tested yet: signing with Freighter in an automated test, several member pools in trouble at once, and Blend's real insurance contract.

## More

- [Protect your pool](docs/JOIN.md): what joining costs and how it works
- [AGENTS.md](AGENTS.md): layout and commands for developers and coding agents

MIT license. Blend's files in `vendor/blend` are under [their own MIT license](vendor/blend/LICENSE).
