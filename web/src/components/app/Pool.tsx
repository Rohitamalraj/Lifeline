'use client'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import { EXPLORER } from '../../chain.ts'
import {
  borrow, buyCover, calm, canPay, collateralFor, COVER, coverOn, coverPrice, coverRoom, coverWait, endCover, help, INVITED, JOINED, loanFor, needsHelp, offer, ONE,
  OPEN, recover, repay, rush, save, takePledge, withdraw, type Market, type MarketPool,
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
        <LentBar lent={p.lent} cap={p.cap} help={p.member?.stage === JOINED} />
      </section>
      <Actions p={p} />
    </div>

    <div className="two">
      {p.member?.stage === OPEN ? <OwnCover p={p} /> : <Cover p={p} />}
      <Crowd p={p} />
    </div>
    <section className="list"><h2>Lifeline&apos;s work here</h2><Activity only={p.id} empty="Lifeline hasn't done anything in this pool this week." /></section>
  </>
}

function Actions({ p }: { p: MarketPool }) {
  const { market, act, address } = useAccount(), now = useNow()
  const [tab, setTab] = useState<(typeof TABS)[number]>('Save')
  const m = market!, stopped = p.status > 1
  const own = p.member?.stage === OPEN, covered = own && coverOn(p.mine.cover, now) && p.member!.health === 0
  // What the pool has, plus what Lifeline may add for this person.
  const reach = own ? canPay(p) + (covered ? p.mine.cover!.amount : 0n) : p.cash + room(m, p)
  const canBorrow = (() => {
    const left = (p.supplied * BigInt(Math.round(p.cap * 1e5))) / ONE - p.borrowed
    const most = least(left, loanFor(m, m.me.xlm)) - ONE / 100n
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
        note={() => <>You earn interest from borrowers. {covered ? `Your cover pays up to ${usd(p.mine.cover!.amount)} if the pool runs short.`
          : own ? 'If the pool runs short, you wait, unless you buy cover below.'
            : p.member?.health === 0 ? 'If the pool runs short when you leave, Lifeline can step in.' : 'No Lifeline here right now. If the pool runs short, you wait.'}</>}
        go={(n) => act('Save', async (w) => ({ hash: (await save(w, p, n)).hash, text: `You saved ${usd(n)} in ${p.name}.` }))} />}

      {tab === 'Withdraw' && <AmountForm key="w" button="Withdraw" none="You have no savings here yet." max={p.mine.savings}
        note={(n) => {
          if (own && n > canPay(p) && !covered) return <>The pool can pay only {usd(canPay(p))}, and you have no cover working here. This will be refused. You can try it.</>
          if (needsHelp(p, n)) return n > reach
            ? <>That is more than the pool and {own ? 'your cover' : 'Lifeline'} have together. Up to {usd(reach)} should go through.</>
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
        note={(n) => <>This locks {Number(collateralFor(m, n) / ONE).toLocaleString('en-US')} test XLM until you repay. One XLM is ${m.xlmPrice.toFixed(4)} today, from Reflector.</>}
        go={(n) => act('Borrow', async (w) => ({ hash: (await borrow(w, m, p, n)).hash, text: `You borrowed ${usd(n)}.` }))} />}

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

export function OpenToSavers({ p }: { p: MarketPool }) {
  const { act, busy } = useAccount()
  return <button className="btn plain" disabled={busy} onClick={() => act('Open to savers', async (w) => ({ hash: (await offer(w, p.id)).hash, text: `Savers in ${p.name} can now buy cover.` }))}>Let savers buy cover</button>
}

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`)
const ends = (t: number) => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

/** In an open pool, each saver looks after their own savings. */
function OwnCover({ p }: { p: MarketPool }) {
  const { act, busy, market } = useAccount(), now = useNow()
  const m = market!, k = p.member!, c = p.mine.cover, live = !!c && now < c.ends_at
  const [term, setTerm] = useState<number>(COVER.days[1])
  const spare = p.supplied - (p.borrowed * ONE) / k.terms.target_pct
  const closed = k.ends_at > 0n ? 'This pool is leaving Lifeline, so no new cover is sold. Cover people already bought still counts.'
    : k.health ? "One of Lifeline's checks fails right now, so no cover is sold."
      : p.lent * 1e5 >= Number(k.terms.trigger_pct) ? "It's too late to buy cover. The rush is already on." : null
  const terms = (
    <div className="chips" role="group" aria-label="How long">{COVER.days.map((d) => <button key={d} type="button" aria-pressed={term === d} onClick={() => setTerm(d)}>{days(d)}</button>)}</div>
  )
  return (
    <section className="owncover">
      <h2>{live ? 'Your cover' : 'Cover your savings'}</h2>
      {live ? <>
        <div className="stats">
          <Stat label="If the pool runs short">up to {usd(c.amount)}</Stat>
          <Stat label={now < c.starts_at ? 'Starts in' : 'Lasts until'}>{now < c.starts_at ? span(c.starts_at - now) : ends(c.ends_at)}</Stat>
        </div>
        <p className="quiet">The fund has set this cash aside for you. If the pool can&apos;t pay you in full, Lifeline adds what&apos;s missing when you withdraw. It still refuses if a safety check fails.</p>
        {!closed && <>{terms}
          <div className="buttons">
            <button className="btn" disabled={busy || c.ends_at + term * 86_400 - now > COVER.most * 86_400} onClick={() => act('Longer cover', async (w) => ({ hash: (await buyCover(w, p.id, c.amount, term)).hash, text: `Your cover lasts ${days(term)} longer.` }))}>Add {days(term)} for {usd(coverPrice(p, c.amount, term))}</button>
          </div></>}
        <p><button className="link" disabled={busy} onClick={() => act('Give up cover', async (w) => ({ hash: (await endCover(w, p.id)).hash, text: 'Your cover has ended. There is no refund.' }))}>Give up my cover, without a refund</button></p>
      </> : <>
        <p className="quiet">Pay a small fee now. If the pool runs out of cash, Lifeline adds what&apos;s missing so you can still withdraw, up to the amount you choose. Your savings stay in the pool and keep earning.</p>
        {closed ? <p className="note wrong">{closed}</p> : <>{terms}<CoverForm p={p} m={m} term={term} /></>}
      </>}
      {k.principal > 0n && <>
        <p className="quiet">Lifeline has {usd(k.principal)} in this pool. Once borrowers repay, anyone can send it back to the fund.</p>
        <div className="buttons"><Home p={p} off={spare < ONE} /></div>
      </>}
    </section>
  )
}

const CoverForm = ({ p, m, term }: { p: MarketPool; m: Market; term: number }) => {
  const { act } = useAccount()
  return <AmountForm button="Buy cover" none="All the cover in this pool is taken right now." max={coverRoom(m, p)} start={p.mine.savings >= COVER.least && p.mine.savings <= coverRoom(m, p) ? String(whole(p.mine.savings)) : ''}
    problem={(n) => (n < COVER.least ? `The smallest cover is ${usd(COVER.least)}.` : coverPrice(p, n, term) > m.me.usdc ? `That costs ${usd(coverPrice(p, n, term))}, which is more than you have.` : null)}
    note={(n) => <>{days(term)} costs <b>{usd(coverPrice(p, n, term))}</b>. It starts working {span(coverWait(m), true)} after you buy it.{n > p.mine.savings + ONE && <> You have {usd(p.mine.savings)} saved here, so you may not need this much.</>}</>}
    go={(n) => act('Cover', async (w) => ({ hash: (await buyCover(w, p.id, n, term)).hash, text: `You bought ${usd(n)} of cover in ${p.name}. It starts in ${span(coverWait(m), true)}.` }))} />
}

function Home({ p, off }: { p: MarketPool; off: boolean }) {
  const { act, busy } = useAccount()
  return <button className="btn plain" disabled={busy || off} onClick={() => act('Bring it home', async (w) => {
    const r = await recover(w, p.id)
    return { hash: r.hash, text: `${usd(r.value)} went back to the fund.` }
  })}>Bring the money home</button>
}

function Cover({ p }: { p: MarketPool }) {
  const { act, busy, market } = useAccount(), now = useNow()
  const m = p.member
  // The app's own first three pools stay as they are, so people can compare them.
  const mayOpen = market!.pools.indexOf(p) > 2
  if (!m || m.stage === INVITED) return (
    <section>
      <h2>No Lifeline here</h2>
      <p className="quiet">If savers rush out of this pool, the last ones have to wait for borrowers to repay. Its owner can fix that on the <Link href="/app/protect">Protect page</Link>.</p>
      {mayOpen && <>
        <p className="quiet">Or anyone can open it to savers, who then buy cover for themselves. Fixed rules decide.</p>
        <div className="buttons"><OpenToSavers p={p} /></div>
      </>}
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
        <Home p={p} off={m.principal === 0n || spare < ONE} />
        {late && m.principal > 0n && m.pledge > 0n && <button className="btn plain" disabled={busy} onClick={() => act('Safety deposit', async (w) => {
          const r = await takePledge(w, p.id)
          return { hash: r.hash, text: `The safety deposit repaid ${usd(r.value)}.` }
        })}>Use the safety deposit</button>}
      </div>
    </section>
  )
}
