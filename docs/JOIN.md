# Protect your pool

For people who run a lending pool on Blend. Lifeline is on testnet only and hasn't been audited, so treat this as a description of the terms, not an offer.

## Two ways

**Let savers cover themselves.** This costs you nothing, and you don't have to sign anything. Anyone can call `offer` on the joining desk with your pool. If it fits the rules below and has at least $100,000 saved, savers can buy their own cover. On the **Protect** page, press **Let savers buy cover**.

**Cover everyone yourself.** You pay, and every saver in the pool can get help. The rest of this page is about that.

## What you get

When your pool is short of cash, Lifeline deposits enough for people to keep withdrawing, up to your limit. Your pool's contract doesn't change.

## What it costs

Example for a $250,000 limit, using the desk's terms:

| | Amount |
|---|---|
| Safety deposit, locked while you're a member | $25,000 |
| Yearly fee on the limit | 1%, or $2,500 |
| Extra yearly fee on money in use | 5% |

Fees are prepaid. If they run out, help stops until someone calls `add_fees`. If Lifeline's money isn't back within the agreed term, your safety deposit repays the fund. If your pool pays later, you get it back.

## What your pool needs

- It was created by Blend's own pool factory. To cover everyone, you must be its admin.
- Its loans are at most 80% of their collateral.
- Its borrowing cap (`max_util`) for the asset is at or below Lifeline's target, 92%. Otherwise new borrowers could take the help.
- It lists 8 assets or fewer, each with a price in a second, independent feed.
- Its insurance holds no bad debt, and less than 30% of it is waiting to leave.

## Steps

In the app, the **Protect** page does all of this with buttons.

1. Call `apply` on the joining desk with your pool and the limit you want. If the pool fits the rules, the desk invites it with standard terms. On testnet the limit is $1,000 to $100,000.
2. Call `join` on Lifeline with the same terms and your prepaid fees. This locks the safety deposit.
3. Wait twice the notice period. You're covered once `health` returns `0`.
4. To leave, call `stop`, wait for the notice, then call `leave`. All of Lifeline's money must be back first.
