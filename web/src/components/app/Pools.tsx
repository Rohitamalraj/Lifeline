'use client'
import Link from 'next/link'
import { PhonePool } from '../PhonePool.tsx'
import { useAccount, useNow } from './account.tsx'
import { Activity, Badge, LentBar, standing, Stat, usd, whole } from './ui.tsx'

const WAYS = [
  ['/app#pools', 'Save or borrow', 'Pick a pool below. In a covered pool, you can withdraw even on a bad day.'],
  ['/app/fund', 'Back the fund', 'Lend to the emergency fund and earn the fees pools pay for cover.'],
  ['/app/protect', 'Protect your pool', 'Open a pool, agree on terms and put it under cover.'],
  ['/app/check', 'Check a real pool', "Test Blend's live pools on the main network. No account needed."],
] as const

export function Pools() {
  const { market, address } = useAccount(), now = useNow()
  const first = market?.pools.slice(0, 3), more = market?.pools.slice(3) ?? []
  return <>
    <section className="head">
      <h1>Lending pools</h1>
      <p>Save, borrow, or cause a rush and try to get your money out. It all runs on Stellar testnet with test money.</p>
    </section>

    <ul className="ways">
      {WAYS.map(([to, title, text]) => <li key={to}><Link href={to}><b>{title}</b><span>{text}</span></Link></li>)}
    </ul>

    <section id="pools" aria-label="Pools" className="cards">
      {(first ?? [null, null, null]).map((p, i) => p ? (
        <Link key={p.id} href={`/app/pool/${p.id}`} className="card">
          <div className="basin"><PhonePool cash={whole(p.cash)} lent={p.lent} ring={!!p.member?.principal} /></div>
          <Badge tone={standing(p, now).tone}>{standing(p, now).text}</Badge>
          <h2>{p.name}</h2>
          <p className="split"><span>{usd(p.cash, false)} ready to withdraw</span><span>{usd(p.supplied, false)} saved</span></p>
          <LentBar lent={p.lent} cap={p.cap} marks={false} />
          {address && (p.mine.savings > 0n || p.mine.debt > 0n) && (
            <p className="yours">{p.mine.savings > 0n && <>You saved {usd(p.mine.savings)}. </>}{p.mine.debt > 0n && <>You owe {usd(p.mine.debt)}.</>}</p>
          )}
        </Link>
      ) : <div className="card empty" key={i} aria-hidden="true" />)}
    </section>

    {more.length > 0 && (
      <section className="list">
        <h2>Pools people opened</h2>
        <ul>{more.map((p) => {
          const s = standing(p, now)
          return <li key={p.id}><Link href={`/app/pool/${p.id}`}><b>{p.name}</b><span>{usd(p.cash, false)} ready</span><span>{p.lent.toFixed(1)}% lent out</span><Badge tone={s.tone}>{s.text}</Badge></Link></li>
        })}</ul>
      </section>
    )}

    <section className="two">
      <div>
        <h2>The emergency fund</h2>
        <div className="stats">
          <Stat label="Fund size">{market ? usd(market.fund.low, false) : '…'}</Stat>
          <Stat label="Ready to help">{market ? usd(market.fund.cash, false) : '…'}</Stat>
          <Stat label="Pools covered">{market ? market.pools.filter((p) => p.member?.health === 0).length : '…'}</Stat>
        </div>
        <Link className="btn as" href="/app/fund">Open the fund</Link>
      </div>
      <div><h2>Latest activity</h2><Activity /></div>
    </section>
  </>
}
