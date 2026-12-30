'use client'
import Link from 'next/link'
import { useState } from 'react'
import { addFees, apply, close, createPool, freeze, INVITED, join, leave, ONE, OPEN, openPool, stop, STOPPED, type MarketPool, type Terms } from '../../market.ts'
import { useAccount, useNow } from './account.tsx'
import { OpenToSavers } from './Pool.tsx'
import { AmountForm, Badge, parse, span, standing, Stat, usd } from './ui.tsx'

export function Protect() {
  const { market, address, setPanel } = useAccount()
  const mine = market?.pools.filter((p) => p.owner === address) ?? []
  return <>
    <section className="head">
      <h1>Protect your pool</h1>
      <p>Open a lending pool, then cover everyone in it, or let savers cover themselves. Fixed rules in a contract decide who can join, so nobody has to approve you.</p>
    </section>
    {!address && <section className="ask"><p>You need an account to run a pool.</p><button className="btn" onClick={() => setPanel(true)}>Connect</button></section>}
    {mine.map((p) => <Mine key={p.id} p={p} />)}
    <Create first={!mine.length} />
    <section className="rules">
      <h2>The rules for joining</h2>
      <ul>
        <li>Borrowing has to stop at 92% or lower.</li>
        <li>Loans can be at most 80% of their collateral.</li>
        <li>The pool must use a price feed we can compare with a second one.</li>
        <li>To cover everyone, you must be the pool&apos;s admin and lock a safety deposit of 10% of your limit. It comes back when you leave, unless the pool fails to pay.</li>
        <li>To let savers cover themselves, you pay nothing. Anyone can ask, once $100,000 is saved in the pool.</li>
        <li>Memberships last 2 days on testnet, so there is room for others. There are 8 places.</li>
      </ul>
    </section>
  </>
}

function Create({ first }: { first: boolean }) {
  const { act, busy, address, setPanel } = useAccount()
  const [name, setName] = useState('')
  const ok = name.trim().length > 0 && new TextEncoder().encode(name.trim()).length <= 32
  return (
    <section className="step">
      <h2>{first ? 'Open a pool' : 'Open another pool'}</h2>
      <p className="quiet">You become the admin of a real Blend pool on testnet. A crowd then saves $500,000 in it and borrows $425,000, so there is something to protect.</p>
      <form className="amount" onSubmit={async (e) => {
        e.preventDefault()
        if (!address) return setPanel(true)
        if (await act('New pool', async (w, say) => {
          say('Step 1 of 2: making the pool')
          const made = await createPool(w, name.trim())
          say('Step 2 of 2: the crowd moves in')
          return { hash: (await openPool(w, made.value)).hash, text: `${name.trim()} is open. Next, put it under cover.` }
        })) setName('')
      }}>
        <label htmlFor="poolname">Name</label>
        <div><input id="poolname" value={name} maxLength={32} placeholder="Lighthouse" autoComplete="off" onChange={(e) => setName(e.target.value)} /></div>
        <button className="btn" disabled={busy || (!!address && !ok)}>{address ? 'Open the pool' : 'Connect to start'}</button>
      </form>
    </section>
  )
}

function Mine({ p }: { p: MarketPool }) {
  const { act, busy } = useAccount(), now = useNow(), s = standing(p, now)
  return (
    <section className="step own">
      <div className="title"><h2>{p.name}</h2><Badge tone={s.tone}>{s.text}</Badge><Link href={`/app/pool/${p.id}`}>Go to the pool</Link></div>
      {!p.open ? <>
        <p className="quiet">The pool is made, but nobody has moved in yet.</p>
        <button className="btn" disabled={busy} onClick={() => act('Open the pool', async (w) => ({ hash: (await openPool(w, p.id)).hash, text: `${p.name} is open.` }))}>Let the crowd in</button>
      </> : !p.member || p.member.stage === INVITED ? <Join p={p} /> : <Manage p={p} />}
    </section>
  )
}

function Join({ p }: { p: MarketPool }) {
  const { act, busy, market } = useAccount()
  const [limit, setLimit] = useState(50_000), [prepay, setPrepay] = useState('50')
  const units = BigInt(limit) * ONE, pledge = units / 10n, fees = parse(prepay)
  const total = pledge + (fees ?? 0n), short = market!.me.usdc < total
  return <>
    <h3>Cover everyone yourself</h3>
    <p className="quiet">Choose how much Lifeline can add at once. The rest follows from that.</p>
    <div className="join">
      <div>
        <label htmlFor={`l${p.id}`}>Limit <b>{usd(units)}</b></label>
        <input id={`l${p.id}`} type="range" min={1000} max={100_000} step={1000} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
        <label htmlFor={`f${p.id}`}>Fees to prepay, in USDC</label>
        <input id={`f${p.id}`} className="box" inputMode="decimal" value={prepay} onChange={(e) => setPrepay(e.target.value)} />
        <p className="note">{fees ? <>That lasts about {Math.floor((Number(fees) / Number(units)) * 100 * 365).toLocaleString('en-US')} days. You can add more later.</> : 'Enter an amount, like 50.'}</p>
      </div>
      <dl>
        <div><dt>Safety deposit, returned when you leave</dt><dd>{usd(pledge)}</dd></div>
        <div><dt>Standby fee</dt><dd>1% of the limit a year</dd></div>
        <div><dt>Extra fee while money is out</dt><dd>5% a year</dd></div>
        <div><dt>Help starts, and stops</dt><dd>95%, then 92% lent out</dd></div>
        <div><dt>Time to pay back</dt><dd>7 days</dd></div>
        <div><dt>You pay now</dt><dd>{usd(total)}</dd></div>
      </dl>
    </div>
    {short && <p className="note wrong">You have {usd(market!.me.usdc)}. Get more test money from the account menu, or lower the limit.</p>}
    <button className="btn" disabled={busy || !fees || short} onClick={() => act('Join Lifeline', async (w, say) => {
      say('Step 1 of 2: checking the pool against the rules')
      const terms: Terms = (await apply(w, p.id, units)).value
      say('Step 2 of 2: locking your safety deposit')
      const r = await join(w, p.id, terms, fees!)
      return { hash: r.hash, text: `${p.name} joined. Cover starts in ${span(market!.notice * 2, true)}.` }
    })}>Apply and join</button>
    <h3>Or let savers cover themselves</h3>
    <p className="quiet">It costs you nothing. Each saver decides how much of their own savings to cover, and pays for it.</p>
    <OpenToSavers p={p} />
  </>
}

function Manage({ p }: { p: MarketPool }) {
  const { act, busy } = useAccount(), now = useNow()
  const m = p.member!, frozen = p.status > 1
  const own = m.stage === OPEN
  const ended = m.stage === STOPPED || (m.ends_at > 0n && now >= Number(m.ends_at))
  const expired = m.until !== null && now >= m.until
  return <>
    <div className="stats">
      <Stat label="Limit">{usd(m.terms.limit, false)}</Stat>
      {own ? <Stat label="Cover savers bought">{usd(m.promised)}</Stat> : <>
        <Stat label="Safety deposit">{usd(m.pledge)}</Stat>
        <Stat label="Fees left">{usd(m.fees)}</Stat>
      </>}
      <Stat label="Lifeline's money in the pool">{usd(m.principal)}</Stat>
      <Stat label="Membership">{ended ? 'Ended' : m.until === null ? 'Stays' : expired ? 'Ran out' : `${span(m.until - now)} left`}</Stat>
    </div>
    {ended && own ? <>
      <p className="quiet">{m.principal || m.promised ? "It can leave once Lifeline has its money back and savers' cover has run out." : 'Nothing is owed. It can leave now, and then you can choose again.'}</p>
      <button className="btn" disabled={busy || m.principal > 0n || m.promised > 0n} onClick={() => act('Leave', async (w) => ({ hash: (await leave(w, p.id)).hash, text: `${p.name} left Lifeline.` }))}>Leave Lifeline</button>
    </> : ended ? <>
      <p className="quiet">{m.principal > 0n ? 'You can collect your safety deposit once Lifeline has its money back.' : 'Your safety deposit and unused fees are ready.'}</p>
      <button className="btn" disabled={busy || m.principal > 0n} onClick={() => act('Leave', async (w) => {
        const r = await leave(w, p.id)
        return { hash: r.hash, text: `You left and got ${usd(r.value)} back.` }
      })}>Collect my deposit</button>
    </> : <div className="two">
      <div>
        {own ? <>
          <h3>Savers cover themselves</h3>
          <p className="quiet">They buy it on the <Link href={`/app/pool/${p.id}`}>pool&apos;s page</Link>. You don&apos;t have to do anything.</p>
        </> : <>
          <h3>Add fees</h3>
          <AmountForm button="Add fees" max={null} go={(n) => act('Fees', async (w) => ({ hash: (await addFees(w, p.id, n)).hash, text: `You added ${usd(n)} in fees.` }))} />
        </>}
      </div>
      <div>
        <h3>Test the safety rules</h3>
        <p className="quiet">{frozen ? 'The pool is frozen, so Lifeline refuses to add money to it.' : 'Freeze the pool, cause a rush, and see Lifeline refuse to add money.'}</p>
        <button className="btn plain" disabled={busy} onClick={() => act(frozen ? 'Reopen' : 'Freeze', async (w) => ({ hash: (await freeze(w, p.id, !frozen)).hash, text: frozen ? `${p.name} is active again.` : `${p.name} is frozen.` }))}>{frozen ? 'Reopen the pool' : 'Freeze the pool'}</button>
        <h3>Leave Lifeline</h3>
        {m.ends_at > 0n ? <p className="quiet">{own ? 'New cover has stopped. The pool leaves' : 'Cover ends'} in {span(Number(m.ends_at) - now)}.{!own && ' Then you can collect your deposit.'}</p>
          : expired ? <button className="btn plain" disabled={busy} onClick={() => act('End membership', async (w) => ({ hash: (await close(w, p.id)).hash, text: own ? 'No new cover is sold here.' : 'Membership ended. You can collect your deposit.' }))}>End membership</button>
            : own ? <p className="quiet">It stays open to savers until its time runs out.</p> : <><p className="quiet">You give notice first, so savers aren&apos;t left without cover at once.</p>
              <button className="btn plain" disabled={busy} onClick={() => act('Notice', async (w) => ({ hash: (await stop(w, p.id)).hash, text: 'Notice given. Cover continues until it ends.' }))}>Give notice</button></>}
      </div>
    </div>}
  </>
}
