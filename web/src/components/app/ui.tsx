'use client'
import { useId, useState, type ReactNode } from 'react'
import { coverOn, INVITED, JOINED, ONE, OPEN, STOPPED, type Happened, type Market, type MarketPool } from '../../market.ts'
import { EXPLORER } from '../../chain.ts'
import { useAccount } from './account.tsx'

const CENT = ONE / 100n

/** To the nearest cent. Blend's rounding can turn $10,000 into $9,999.9999999. */
export function usd(n: bigint, cents = true) {
  const c = (n + CENT / 2n) / CENT
  return '$' + (Number(c) / 100).toLocaleString('en-US', cents && c % 100n ? { minimumFractionDigits: 2 } : { maximumFractionDigits: 0 })
}
export const whole = (n: bigint) => Number(n / ONE)
export const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`
export const pct = (n: number) => `${n.toFixed(1)}%`

/** `brief` leaves out seconds, for text that doesn't count down. */
export function span(secs: number, brief = false) {
  const s = Math.max(0, Math.round(secs))
  if (s >= 86_400) return `${Math.floor(s / 86_400)}d ${Math.floor((s % 86_400) / 3600)}h`
  if (s >= 3600) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`
  if (brief && s >= 60) return s < 120 ? '1 minute' : `${Math.floor(s / 60)} minutes`
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s` : `${s}s`
}

/** Text to 7-decimal units. Null when it isn't a plain positive amount. */
export function parse(text: string): bigint | null {
  const m = text.trim().replace(/[$,\s]/g, '').match(/^(\d{1,12})?(?:\.(\d{0,7})?)?$/)
  if (!m || (!m[1] && !m[2])) return null
  const n = BigInt(m[1] ?? 0) * ONE + BigInt((m[2] ?? '').padEnd(7, '0'))
  return n > 0n ? n : null
}
const plain = (n: bigint) => {
  const cents = n / (ONE / 100n)
  return cents % 100n ? `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}` : String(cents / 100n)
}

/** Why Lifeline can't help a member right now. The order is the contract's `Health`. */
const HEALTH = ['', 'Not active yet', 'Fees have run out', 'A repayment is overdue', 'The pool is stopped', 'The borrowing cap is too high', 'The pool has bad debt', 'Its insurers are leaving', 'Price feeds disagree']

export type Tone = 'good' | 'warn' | 'off'
/** Where a pool stands with Lifeline, in a few words. */
export function standing(p: MarketPool, now: number): { text: string; tone: Tone } {
  const m = p.member
  if (!m) return { text: 'No Lifeline', tone: 'off' }
  if (m.stage === INVITED) return { text: 'Invited, not joined', tone: 'off' }
  if (m.stage === STOPPED || (m.ends_at && now >= Number(m.ends_at))) return { text: 'Membership ended', tone: 'off' }
  if (m.ends_at && m.ends_at <= m.active_from) return { text: 'Leaving Lifeline', tone: 'off' }
  if (now < Number(m.active_from)) return { text: `Cover starts in ${span(Number(m.active_from) - now)}`, tone: 'warn' }
  if (m.health) return { text: HEALTH[m.health] ?? 'Not ready', tone: 'warn' }
  if (m.stage === OPEN) return coverOn(p.mine.cover, now) ? { text: 'You are covered', tone: 'good' } : { text: 'Savers can buy cover', tone: 'good' }
  return m.ends_at ? { text: `Covered for ${span(Number(m.ends_at) - now)} more`, tone: 'warn' } : { text: 'Everyone is covered', tone: 'good' }
}

/** Cash that isn't set aside for savers who bought cover. */
export const freeCash = (m: Market) => (m.fund.cash > m.promised ? m.fund.cash - m.promised : 0n)

/** The most Lifeline could add to this pool for everyone right now. */
export function room(m: Market, p: MarketPool) {
  if (p.member?.stage !== JOINED || p.member.health !== 0) return 0n
  const { limit } = p.member.terms
  const half = m.fund.low / 2n, cap = limit < half ? limit : half
  const left = cap - p.member.principal, cash = freeCash(m)
  return left < 0n ? 0n : left < cash ? left : cash
}

export const Badge = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`badge ${tone}`}>{children}</span>

/** How much of a pool is lent out, with the marks where borrowing stops and help starts. */
export function LentBar({ lent, cap, marks = true, help = true }: { lent: number; cap: number; marks?: boolean; help?: boolean }) {
  return (
    <div className="lent">
      <div className="track" role="meter" aria-label="Lent out" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(lent * 10) / 10}>
        <i className={lent >= 95 ? 'hot' : ''} style={{ width: `${Math.min(100, lent)}%` }} />
        {marks && <><b style={{ left: `${cap}%` }} />{help && <b style={{ left: '95%' }} />}</>}
      </div>
      {marks && <p><span>{pct(lent)} lent out</span><span>Borrowing stops at {cap}%.{help && ' Help starts at 95%.'}</span></p>}
    </div>
  )
}

export const Stat = ({ label, children, note }: { label: string; children: ReactNode; note?: ReactNode }) => (
  <div className="stat"><span>{label}</span><b>{children}</b>{note && <small>{note}</small>}</div>
)

/** An amount box with a Max button. `note` explains what this amount would do. */
export function AmountForm({ button, max, start = '', unit = 'USDC', note, problem, disabled, none, go }: {
  /** Shown instead of a limit of $0. */
  none?: string
  button: string; max: bigint | null; start?: string; unit?: string; disabled?: boolean
  note?: (amount: bigint) => ReactNode
  /** A reason this amount can't work, shown instead of sending it. */
  problem?: (amount: bigint) => string | null
  go(amount: bigint): Promise<boolean>
}) {
  const { who, busy, market, setPanel } = useAccount()
  const [text, setText] = useState(start), id = useId()
  // People type and see cents, but balances have 7 decimals. Within a cent of everything means everything.
  const typed = parse(text), amount = typed !== null && max !== null && max > 0n && typed <= max + CENT && typed >= max - CENT ? max : typed
  const wrong = !text ? null : amount === null ? 'Enter an amount, like 250 or 99.50.'
    : !who ? null : max === 0n && none ? none : max !== null && amount > max ? `The most you can use here is ${usd(max)}.` : problem?.(amount) ?? null
  return (
    <form className="amount" onSubmit={async (e) => {
      e.preventDefault()
      if (!who) return setPanel(true)
      if (amount !== null && !wrong && await go(amount)) setText('')
    }}>
      <label htmlFor={id}>Amount</label>
      <div>
        <input id={id} inputMode="decimal" autoComplete="off" placeholder="0" value={text} onChange={(e) => setText(e.target.value)} aria-invalid={!!wrong} aria-describedby={`${id}n`} />
        <span>{unit}</span>
        {who && max !== null && <button type="button" onClick={() => setText(plain(max < CENT ? CENT : max))} disabled={max === 0n}>Max</button>}
      </div>
      <div className={`note ${wrong ? 'wrong' : ''}`} id={`${id}n`} aria-live="polite">{wrong ?? (amount !== null ? note?.(amount) : null)}</div>
      <button className="btn" disabled={busy || disabled || (!!who && (!amount || !!wrong || !market))}>{who ? button : 'Connect to start'}</button>
    </form>
  )
}

const STAGES = ['was invited to join', 'joined Lifeline', 'was stopped by the desk', 'opened to savers who want cover']
function sentence(e: Happened, name: (id: string) => string) {
  const amount = e.amount === null ? '' : usd(e.amount)
  switch (e.kind) {
    case 'deposited': return `${short(e.who)} put ${amount} into the fund`
    case 'redeemed': return `${short(e.who)} took ${amount} out of the fund`
    case 'helped': return `Lifeline added ${amount} to ${name(e.who)}`
    case 'covered': return `${short(e.who)} bought ${amount} of cover in ${name(e.pool ?? '')}`
    case 'cover_used': return `${short(e.who)}'s cover paid out ${amount} in ${name(e.pool ?? '')}`
    case 'recovered': return `${amount} came home from ${name(e.who)}`
    case 'pledge_used': return `${name(e.who)}'s safety deposit repaid ${amount}`
    case 'member_changed': return `${name(e.who)} ${e.stage === 1 && e.ends ? 'gave notice to leave' : STAGES[e.stage ?? 0]}`
    default: return e.kind
  }
}

export function Activity({ only, most = 8, empty = 'Nothing has happened here this week.' }: { only?: string; most?: number; empty?: string }) {
  const { events, market } = useAccount()
  const now = Date.now() / 1000
  const name = (id: string) => market?.pools.find((p) => p.id === id)?.name ?? `Pool ${short(id)}`
  // A payout from someone's cover is also logged as help to the pool. Show it once.
  const covers = new Set(events?.filter((e) => e.kind === 'cover_used').map((e) => e.hash))
  const rows = events?.filter((e) => !(e.kind === 'helped' && covers.has(e.hash))).filter((e) => !only || e.who === only || e.pool === only).slice(0, most)
  if (!rows) return <p className="quiet">Reading the latest activity.</p>
  if (!rows.length) return <p className="quiet">{empty}</p>
  return (
    <ol className="activity">
      {rows.map((e) => (
        <li key={e.id}>
          <span>{sentence(e, name)}</span>
          <a href={`${EXPLORER}/tx/${e.hash}`} target="_blank" rel="noreferrer" aria-label={`See the transaction, ${span(now - e.time)} ago`}>{span(now - e.time).split(' ')[0]} ago</a>
        </li>
      ))}
    </ol>
  )
}
