'use client'
import Link from 'next/link'
import { deposit, exitStage, OPEN, redeem, requestExit, worthOf } from '../../market.ts'
import { useAccount, useNow } from './account.tsx'
import { Activity, AmountForm, Badge, freeCash, span, standing, Stat, usd } from './ui.tsx'

export function Fund() {
  const { market: m, act } = useAccount(), now = useNow()
  const members = m?.pools.filter((p) => p.member && p.member.stage > 0) ?? []
  const out = members.reduce((n, p) => n + p.member!.principal, 0n)
  return <>
    <section className="head">
      <h1>The emergency fund</h1>
      <p>Savers and pool owners pay this fund to stand by. You earn those fees, plus interest when the money is used. If a pool never pays back, you can lose money.</p>
    </section>

    <div className="desk">
      <section className="tank">
        <div className="stats">
          <Stat label="Fund size">{m ? usd(m.fund.low) : '…'}</Stat>
          <Stat label="Ready to help">{m ? usd(freeCash(m)) : '…'}</Stat>
          <Stat label="Set aside for savers with cover">{m ? usd(m.promised) : '…'}</Stat>
          <Stat label="Out in pools">{m ? usd(out) : '…'}</Stat>
        </div>
        <h2>Who it covers</h2>
        <ul className="rowsin">
          {members.map((p) => {
            const s = standing(p, now)
            return <li key={p.id}><Link href={`/app/pool/${p.id}`}><b>{p.name}</b><span>{p.member!.stage === OPEN ? `${usd(p.member!.promised, false)} of cover sold` : `everyone, up to ${usd(p.member!.terms.limit, false)}`}</span><Badge tone={s.tone}>{p.member!.principal ? `${usd(p.member!.principal, false)} out now` : s.text}</Badge></Link></li>
          })}
          {m && !members.length && <li className="quiet">No pool is covered right now.</li>}
        </ul>
        <p className="quiet">One pool can never hold more than half the fund. Where the owner pays for cover, their safety deposit pays for losses before you do. Where savers buy their own, there is no deposit, so losses there are yours.</p>
      </section>

      <section className="act" aria-label="Your share">
        <div className="mine">
          <Stat label="Your share is worth">{usd(m?.me.worth ?? 0n)}</Stat>
          <Stat label="In your wallet">{usd(m?.me.usdc ?? 0n)}</Stat>
        </div>
        <h2>Put money in</h2>
        <AmountForm button="Deposit" none="Your wallet is empty. Get test money from the account menu." max={m?.me.usdc ?? 0n}
          note={() => <>To leave, you give notice and wait {span(m!.notice, true)}. Then you have {span(m!.notice / 2, true)} to take the money out.</>}
          go={(n) => act('Deposit', async (w) => ({ hash: (await deposit(w, m!, n)).hash, text: `You put ${usd(n)} into the fund.` }))} />
        {!!m?.me.shares && <Leaving />}
      </section>
    </div>
    <section className="list"><h2>Latest activity</h2><Activity most={14} /></section>
  </>
}

function Leaving() {
  const { market, act, busy } = useAccount(), now = useNow()
  const m = market!, x = exitStage(m, now), shares = m.me.shares
  const part = m.me.exit && m.me.exit.shares < shares ? m.me.exit.shares : shares
  const worth = worthOf(part, m.fund.low, m.fund.shares)
  const free = freeCash(m)
  const notice = () => act('Notice', async (w) => ({ hash: (await requestExit(w, shares)).hash, text: `Notice given. Come back in ${span(m.notice, true)}.` }))
  return <div className="leaving">
    <h2>Take money out</h2>
    {x.stage === 'none' && <p className="quiet">Give notice for your whole share, then wait {span(m.notice, true)}. It keeps earning until you take it.</p>}
    {x.stage === 'missed' && <p className="quiet">Your window to take the money out has closed. Give notice again.</p>}
    {(x.stage === 'none' || x.stage === 'missed') && <button className="btn plain" disabled={busy} onClick={notice}>Give notice</button>}
    {x.stage === 'waiting' && <p className="count" role="timer"><b>{span(x.until - now)}</b> until you can take out {usd(worth)}.</p>}
    {x.stage === 'open' && <>
      <p className="count" role="timer">You have <b>{span(x.until - now)}</b> to take out {usd(worth)}.</p>
      {worth > free && <p className="note wrong">The fund has only {usd(free)} free. The rest is out in pools or set aside for savers.</p>}
      <button className="btn" disabled={busy || worth > free} onClick={() => act('Take out', async (w) => {
        const r = await redeem(w, m, part)
        return { hash: r.hash, text: `You got ${usd(r.value)}.` }
      })}>Take it out</button>
    </>}
  </div>
}
