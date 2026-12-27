'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { StrKey } from '@stellar/stellar-sdk'
import { checkPool, checksFor, findPools, LIVE_EXPLORER, STATUS, whatIf, type LivePool } from '../../live-pools.ts'
import { Badge, LentBar, short, Stat } from './ui.tsx'

const big = (n: number) => n.toLocaleString('en-US', { notation: n >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: n >= 10_000 ? 2 : 0 })
type Entry = LivePool | 'reading' | 'failed'

export function Check() {
  const [found, setFound] = useState<Record<string, Entry>>({}), [ids, setIds] = useState<string[]>([])
  const [open, setOpen] = useState<string | null>(null), [text, setText] = useState(''), [wrong, setWrong] = useState('')
  const [looking, setLooking] = useState(false), [failed, setFailed] = useState(false), picked = useRef(false)

  const put = (id: string, e: Entry) => setFound((f) => ({ ...f, [id]: e }))
  const pick = useCallback((id: string) => {
    picked.current = true; setOpen(id)
    history.replaceState(null, '', `?pool=${id}`)
  }, [])

  const load = useCallback(async (id: string) => {
    put(id, 'reading')
    try { const p = await checkPool(id); put(id, p); return p } catch (e) { put(id, 'failed'); throw e }
  }, [])

  const add = useCallback(async (raw: string) => {
    const id = raw.trim()
    if (!StrKey.isValidContract(id)) return setWrong('A pool address starts with C and has 56 characters.')
    setWrong(''); setLooking(true)
    try { await load(id); setIds((l) => (l.includes(id) ? l : [id, ...l])); pick(id); setText('') } catch (e) {
      setWrong(e instanceof Error && e.message.startsWith('That address') ? e.message : "We couldn't read that address on the main network.")
    } finally { setLooking(false) }
  }, [load, pick])

  const all = useCallback(async () => {
    setFailed(false)
    try {
      const list = await findPools()
      setIds((l) => [...new Set([...l, ...list])])
      const read = await Promise.allSettled(list.map(load))
      const good = read.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
      if (!good.length) return setFailed(true)
      // Start on the busiest active pool.
      const size = (p: LivePool) => (p.status <= 1 ? 1e12 : 0) + Math.max(0, ...p.assets.map((a) => a.supplied))
      if (!picked.current) setOpen(good.sort((a, b) => size(b) - size(a))[0].id)
    } catch { setFailed(true) }
  }, [load])

  useEffect(() => {
    all()
    const asked = new URLSearchParams(location.search).get('pool')
    if (asked) add(asked)
  }, [all, add])

  const p = open ? found[open] : null
  return <>
    <section className="head">
      <Badge tone="good">Main network, read-only</Badge>
      <h1>Live pool checker</h1>
      <p>Would Lifeline protect this pool today? This reads Blend&apos;s real pools and runs the checks our contract makes. It can&apos;t move money, and it isn&apos;t financial advice.</p>
    </section>

    <form className="find" onSubmit={(e) => { e.preventDefault(); add(text) }}>
      <label htmlFor="pooladdress">Check any Blend pool</label>
      <div><input id="pooladdress" value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste a pool address" autoComplete="off" spellCheck={false} aria-invalid={!!wrong} aria-describedby="findnote" /><button className="btn" disabled={looking || !text}>{looking ? 'Checking' : 'Check'}</button></div>
      <p className="note wrong" id="findnote" aria-live="polite">{wrong}</p>
    </form>

    <div className="checker">
      <ul className="picks" aria-label="Pools">
        {!ids.length && !failed && <li className="quiet">Finding pools.</li>}
        {failed && <li className="quiet">The main network isn&apos;t answering. <button className="link" onClick={all}>Try again</button></li>}
        {ids.map((id) => {
          const e = found[id]
          return <li key={id}><button aria-pressed={open === id} onClick={() => (e === 'failed' ? add(id) : pick(id))}>
            {typeof e === 'object' ? <><b>{e.name}</b><span>{STATUS[e.status]}, {e.assets.length} assets</span></> : <><b>{short(id)}</b><span>{e === 'failed' ? "Couldn't read it. Try again." : 'Reading'}</span></>}
          </button></li>
        })}
      </ul>
      {typeof p === 'object' && p ? <Report key={p.id} p={p} /> : <section className="report"><p className="quiet">{failed ? 'Nothing to show yet.' : 'Reading the pool from the main network.'}</p></section>}
    </div>
  </>
}

function Report({ p }: { p: LivePool }) {
  // Dollars first, because that is what Lifeline holds.
  const [asset, setAsset] = useState(() => p.assets.find((a) => a.symbol === 'USDC')?.id ?? p.assets[0]?.id)
  const a = p.assets.find((x) => x.id === asset)
  const [part, setPart] = useState(20)
  if (!a) return <section className="report"><h2>{p.name}</h2><p className="quiet">This pool has no assets yet.</p></section>
  const checks = checksFor(p, a), bad = checks.filter((c) => c.ok === false).length
  const leaving = (a.supplied * part) / 100, w = whatIf(a, leaving)
  const amount = (n: number) => `${big(n)} ${a.symbol}`
  return (
    <section className="report">
      <div className="title"><h2>{p.name}</h2><a href={`${LIVE_EXPLORER}/contract/${p.id}`} target="_blank" rel="noreferrer">{short(p.id)}</a><span className="quiet">Blend {p.version}</span></div>
      <p className={`verdict ${bad ? 'no' : 'yes'}`}>{bad ? `Lifeline would refuse this pool. ${bad} of 5 checks fail.` : 'It passes the 5 checks we can run from here.'}</p>
      <div className="chips" role="group" aria-label="Asset">{p.assets.map((x) => <button key={x.id} aria-pressed={x.id === a.id} onClick={() => setAsset(x.id)}>{x.symbol}</button>)}</div>
      <div className="stats">
        <Stat label="Saved">{amount(a.supplied)}</Stat>
        <Stat label="Ready to withdraw">{amount(a.cash)}</Stat>
        <Stat label="Insurance">{p.insurance === null ? 'Not priced' : `$${big(p.insurance)}`}</Stat>
      </div>
      <LentBar lent={a.lent} cap={a.cap} />
      <ul className="checks">
        {checks.map((c) => <li key={c.text} className={c.ok === null ? 'unknown' : c.ok ? 'pass' : 'fail'}><i aria-hidden="true" /><p><b>{c.text}<span className="sr">{c.ok === null ? ': not checked' : c.ok ? ': pass' : ': fail'}</span></b> {c.why}</p></li>)}
      </ul>
      {a.supplied > 0 && <div className="whatif">
        <h3>What if savers rush out?</h3>
        <label htmlFor="part">{part}% of savers&apos; money leaves at once: <b>{amount(leaving)}</b></label>
        <input id="part" type="range" min={1} max={60} value={part} onChange={(e) => setPart(Number(e.target.value))} />
        <LentBar lent={w.lent} cap={a.cap} marks={false} />
        <p>{w.stuck > 0
          ? <><b>{amount(w.stuck)}</b> couldn&apos;t get out until borrowers repay. </>
          : 'Everyone who wants out gets paid. '}
        {w.help > 0 && <>An emergency fund would need <b>{amount(w.help)}</b> to pay them and bring the pool back to 92%.</>}</p>
      </div>}
    </section>
  )
}
