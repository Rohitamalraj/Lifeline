'use client'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { EXPLORER } from '../../chain.ts'
import {
  borrow, calm, collateralFor, help, needsHelp, ONE, recover, repay, rush, save, takePledge, withdraw, XLM_PRICE, type MarketPool,
} from '../../market.ts'
import { PhonePool } from '../PhonePool.tsx'
import { useAccount, useNow } from './account.tsx'
import { Activity, AmountForm, Badge, LentBar, room, short, span, standing, Stat, usd, whole } from './ui.tsx'

const TABS = ['Save', 'Withdraw', 'Borrow', 'Repay'] as const
const least = (...n: bigint[]) => n.reduce((a, b) => (a < b ? a : b))

export function Pool() {
  const { id } = useParams<{ id: string }>()
  const { market } = useAccount(), now = useNow()
  const p = market?.pools.find((x) => x.id === id)
  useEffect(() => { if (p) document.title = `${p.name} | Lifeline` }, [p])

  if (!market) return <section className="head"><h1>Pool</h1><p>Reading the pool from testnet.</p></section>
  if (!p) return (
    <section className="head">
      <h1>We can&apos;t find that pool</h1>
      <p>This app lists the first pools, every covered pool and the newest few. <Link href="/app">See all pools</Link></p>
    </section>
  )
  const s = standing(p, now)
  return <>
    <section className="head">
      <Badge tone={s.tone}>{s.text}</Badge>
      <h1>{p.name}</h1>
      <p>
        A Blend lending pool run by <a href={`${EXPLORER}/account/${p.owner}`} target="_blank" rel="noreferrer">{short(p.owner)}</a>.{' '}
        <a href={`${EXPLORER}/contract/${p.id}`} target="_blank" rel="noreferrer">See its contract</a>
      </p>
    </section>

    <div className="desk">
      <section className="tank" aria-label="The pool right now">
        <div className="basin"><PhonePool cash={whole(p.cash)} lent={p.lent} ring={!!p.member?.principal} /></div>
        <div className="stats">
          <Stat label="Ready to withdraw">{usd(p.cash)}</Stat>
          <Stat label="Saved here">{usd(p.supplied, false)}</Stat>
          <Stat label="Lent out">{usd(p.borrowed, false)}</Stat>
        </div>
        <LentBar lent={p.lent} cap={p.cap} help={!!p.member} />
      </section>
      <Actions p={p} />
    </div>

    <div className="two">
      <Crowd p={p} />
      <Cover p={p} />
    </div>
    <section className="list"><h2>Lifeline&apos;s work here</h2><Activity only={p.id} empty="Lifeline hasn't done anything in this pool this week." /></section>
  </>
}

function Actions({ p }: { p: MarketPool }) {
  const { market, act, address } = useAccount()
  const [tab, setTab] = useState<(typeof TABS)[number]>('Save')
  const m = market!, stopped = p.status > 1
  const spare = room(m, p)

  // Lifeline fills up to its target, so the part it can cover is what the pool has plus its room.
  const reach = p.cash + spare
  const canBorrow = (() => {
    const left = (p.supplied * BigInt(Math.round(p.cap * 1e5))) / ONE - p.borrowed
    const backed = BigInt(Math.floor(Number(m.me.xlm) * XLM_PRICE * 0.7125 / 1.25))
    const most = least(left, backed) - ONE / 100n
    return most > 0n ? most : 0n
  })()

  return (
    <section className="act" aria-label="Your money in this pool">
      <div className="tabs" role="tablist">
        {TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      <div className="mine">
        <Stat label="Your savings">{usd(p.mine.savings)}</Stat>
        <Stat label="You owe">{usd(p.mine.debt)}</Stat>
        <Stat label="In your wallet">{address ? usd(m.me.usdc) : '$0'}</Stat>
      </div>

      {tab === 'Save' && <AmountForm key="s" button="Save" none="Your wallet is empty. Get test money from the account menu." max={m.me.usdc} disabled={stopped}
        note={() => <>You earn interest from borrowers. {p.member?.health === 0 ? 'If the pool runs short when you leave, Lifeline can step in.' : 'No Lifeline here right now. If the pool runs short, you wait.'}</>}
        go={(n) => act('Save', async (w) => ({ hash: (await save(w, p, n)).hash, text: `You saved ${usd(n)} in ${p.name}.` }))} />}

      {tab === 'Withdraw' && <AmountForm key="w" button="Withdraw" none="You have no savings here yet." max={p.mine.savings}
        note={(n) => {
          if (needsHelp(p, n)) return n > reach
            ? <>That is more than the pool and Lifeline have together. Up to {usd(reach)} should go through.</>
            : <>The pool is short of cash. Lifeline adds what&apos;s missing in the same transaction.</>
          return n > p.cash
            ? <>The pool has only {usd(p.cash)}{p.member ? ", and Lifeline can't help it right now" : ' and no Lifeline'}. Blend will refuse this. You can try it.</>
            : <>The pool has enough cash for this.</>
        }}
        go={(n) => act('Withdraw', async (w) => {
          const r = await withdraw(w, p, n)
          return { hash: r.hash, text: r.added ? `You got ${usd(n)}. Lifeline added ${usd(r.added)} to make it possible.` : `You got ${usd(n)}.` }
        })} />}

      {tab === 'Borrow' && <AmountForm key="b" button="Borrow" max={canBorrow} disabled={stopped}
        problem={() => (p.lent >= p.cap ? `Borrowing is closed while more than ${p.cap}% is lent out.` : null)}
        note={(n) => <>This locks {Number(collateralFor(n) / ONE).toLocaleString('en-US')} test XLM until you repay.</>}
        go={(n) => act('Borrow', async (w) => ({ hash: (await borrow(w, p, n)).hash, text: `You borrowed ${usd(n)}.` }))} />}

      {tab === 'Repay' && <AmountForm key="r" button="Repay" none={p.mine.debt ? 'Your wallet is empty. Get test money from the account menu.' : "You don't owe anything here."} max={least(p.mine.debt, m.me.usdc)}
        note={(n) => (n >= p.mine.debt ? 'This clears your loan and returns your XLM.' : 'Your XLM stays locked until the whole loan is repaid.')}
        go={(n) => act('Repay', async (w) => ({ hash: (await repay(w, p, n, m.me.usdc)).hash, text: n >= p.mine.debt ? 'Loan repaid. Your XLM is back.' : `You repaid ${usd(n)}.` }))} />}
      {stopped && <p className="note wrong">This pool is stopped. You can still withdraw if it has cash, and repay.</p>}
    </section>
  )
}

/** Testnet only: stands in for everyone else in the pool. */
function Crowd({ p }: { p: MarketPool }) {
  const { act, busy } = useAccount()
  const dry = p.lent > 98
  return (
    <section>
      <h2>Cause a rush</h2>
      <p className="quiet">These buttons play the other savers, so you can see a bad day. Save something first, then make the crowd leave and try to withdraw.</p>
      <div className="buttons">
        <button className="btn" disabled={busy || dry} onClick={() => act('The rush', async (w) => {
          const r = await rush(w, p.id)
          return { hash: r.hash, text: `Savers took out ${usd(r.value, false)}. Now try to withdraw.` }
        })}>Make savers leave</button>
        <button className="btn plain" disabled={busy || p.lent < 86} onClick={() => act('Calm', async (w) => {
          const r = await calm(w, p.id)
          return { hash: r.hash, text: `Savers brought back ${usd(r.value, false)}.` }
        })}>Bring them back</button>
      </div>
    </section>
  )
}

function Cover({ p }: { p: MarketPool }) {
  const { act, busy, market } = useAccount(), now = useNow()
  const m = p.member
  if (!m || m.stage === 0) return (
    <section>
      <h2>No Lifeline here</h2>
      <p className="quiet">If savers rush out of this pool, the last ones have to wait for borrowers to repay. Its owner can fix that on the <Link href="/app/protect">Protect page</Link>.</p>
    </section>
  )
  const spare = p.supplied - (p.borrowed * ONE) / m.terms.target_pct
  const late = m.due > 0n && now > Number(m.due)
  return (
    <section>
      <h2>Lifeline here</h2>
      <div className="stats">
        <Stat label="Lifeline's money in the pool">{usd(m.principal)}</Stat>
        <Stat label="It can still add">{usd(room(market!, p), false)}</Stat>
        <Stat label="Owner's safety deposit">{usd(m.pledge, false)}</Stat>
      </div>
      <p className="quiet">
        Anyone can press these. They follow the contract&apos;s rules, and the money can only move between the fund and the pool.
        {m.principal > 0n && !late && <> The pool has {span(Number(m.due) - now)} to pay it back.</>}
      </p>
      <div className="buttons">
        <button className="btn" disabled={busy || !needsHelp(p, 0n)} onClick={() => act('Help', async (w) => {
          const r = await help(w, p.id)
          return { hash: r.hash, text: `Lifeline added ${usd(r.value)} to ${p.name}.` }
        })}>Call for help</button>
        <button className="btn plain" disabled={busy || m.principal === 0n || spare < ONE} onClick={() => act('Bring it home', async (w) => {
          const r = await recover(w, p.id)
          return { hash: r.hash, text: `${usd(r.value)} went back to the fund.` }
        })}>Bring the money home</button>
        {late && m.principal > 0n && m.pledge > 0n && <button className="btn plain" disabled={busy} onClick={() => act('Safety deposit', async (w) => {
          const r = await takePledge(w, p.id)
          return { hash: r.hash, text: `The safety deposit repaid ${usd(r.value)}.` }
        })}>Use the safety deposit</button>}
      </div>
    </section>
  )
}
