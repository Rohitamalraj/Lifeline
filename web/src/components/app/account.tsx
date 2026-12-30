'use client'
// Who is using the app, what they have, and one place that runs every action.
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Keypair, Networks } from '@stellar/stellar-sdk'
import { fromKey, type Signer } from '../../chain.ts'
import { activity, explain, faucet, look, wake, type Happened, type Market } from '../../market.ts'

export interface Job { label: string; state: 'working' | 'done' | 'failed'; text: string; hash?: string }
export interface Done { hash: string; text: string }
type Work = (who: Signer, say: (text: string) => void) => Promise<Done>
type Kind = 'test' | 'freighter'

interface Account {
  market: Market | null
  /** When `market` was read, by this computer's clock. */
  readAt: number
  events: Happened[] | null
  offline: boolean
  who: Signer | null; kind: Kind | null; address: string | null
  job: Job | null; busy: boolean
  panel: boolean; setPanel(open: boolean): void
  useTest(): Promise<void>; useFreighter(): Promise<void>; signOut(): void
  act(label: string, work: Work): Promise<boolean>
  dismiss(): void
}

const Ctx = createContext<Account | null>(null)
export const useAccount = () => useContext(Ctx)!

/** The network's time in seconds, ticking. */
export function useNow() {
  const { market, readAt } = useAccount()
  const [, tick] = useState(0)
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(t) }, [])
  return market ? market.time + Math.floor((Date.now() - readAt) / 1000) : 0
}

// The test account's key stays in this browser. It only ever holds test money.
const KEY = 'lifeline-test-key', KIND = 'lifeline-account'
const saved = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const keep = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v) } catch { /* private window */ } }

async function freighter(ask: boolean): Promise<Signer> {
  const f = await import('@stellar/freighter-api')
  if (!(await f.isConnected()).isConnected) throw new Error("Freighter isn't installed in this browser. A test account works without it.")
  const { address, error } = await (ask ? f.requestAccess() : f.getAddress())
  if (error || !address) throw new Error("Freighter didn't share an address.")
  const net = await f.getNetworkDetails()
  if (net.networkPassphrase !== Networks.TESTNET) throw new Error('Freighter is on another network. Switch it to Testnet, then try again.')
  return {
    publicKey: () => address,
    async signXdr(xdr) {
      const r = await f.signTransaction(xdr, { networkPassphrase: Networks.TESTNET, address })
      if (r.error || !r.signedTxXdr) throw new Error(r.error?.message || 'User declined')
      return r.signedTxXdr
    },
  }
}

export function AccountProvider({ children }: { children: ReactNode }) {
  const [market, setMarket] = useState<Market | null>(null), [readAt, setReadAt] = useState(0)
  const [events, setEvents] = useState<Happened[] | null>(null), [offline, setOffline] = useState(false)
  const [who, setWho] = useState<Signer | null>(null), [kind, setKind] = useState<Kind | null>(null)
  const [job, setJob] = useState<Job | null>(null), [panel, setPanel] = useState(false)
  // `running` stops a second click at once. `active` is the same thing for the screen.
  const [active, setActive] = useState(false)
  const running = useRef(false), asked = useRef(0), current = useRef<string | null>(null)

  const refresh = useCallback(async () => {
    const n = ++asked.current, person = current.current
    try {
      const [m, e] = await Promise.all([look(person), activity().catch(() => null)])
      // A newer read, or another account, makes this one stale.
      if (n !== asked.current || person !== current.current) return
      setMarket(m); setReadAt(Date.now()); setOffline(false)
      if (e) setEvents(e)
    } catch { if (n === asked.current) setOffline(true) }
  }, [])

  const become = useCallback((s: Signer | null, k: Kind | null) => {
    current.current = s?.publicKey() ?? null
    setWho(s); setKind(k); keep(KIND, k)
  }, [])

  useEffect(() => {
    const was = saved(KIND), key = saved(KEY)
    if (was === 'test' && key) become(fromKey(Keypair.fromSecret(key)), 'test')
    if (was === 'freighter') freighter(false).then((s) => { become(s, 'freighter'); refresh() }, () => {})
    refresh()
    const t = setInterval(() => { if (!document.hidden && !running.current) refresh() }, 9000)
    const back = () => { if (!document.hidden && !running.current) refresh() }
    document.addEventListener('visibilitychange', back)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', back) }
  }, [become, refresh])

  /** One action at a time, so nobody pays twice by clicking twice. */
  const perform = async (label: string, work: (say: (t: string) => void) => Promise<Done>) => {
    if (running.current) return false
    running.current = true; setActive(true)
    const say = (text: string) => setJob({ label, state: 'working', text })
    say('Waiting for Stellar testnet')
    let ok = false
    try {
      const { hash, text } = await work(say)
      setJob({ label, state: 'done', text, hash }); ok = true
    } catch (e) {
      console.warn(label, e)
      setJob({ label, state: 'failed', text: e instanceof Plain ? e.message : explain(e) })
    }
    await refresh()
    running.current = false; setActive(false)
    return ok
  }

  const act = (label: string, work: Work) => {
    if (!who) { setPanel(true); return Promise.resolve(false) }
    return perform(label, (say) => work(who, say))
  }

  const useTest = async () => {
    const old = saved(KEY), key = old ? Keypair.fromSecret(old) : Keypair.random(), s = fromKey(key)
    if (!old) keep(KEY, key.secret())
    setPanel(false)
    await perform('Test account', async (say) => {
      say('Setting up your account')
      await wake(s.publicKey())
      become(s, 'test')
      const m = await look(s.publicKey())
      const empty = !m.me.usdc && !m.me.shares && !m.pools.some((p) => p.mine.savings || p.mine.collateral)
      if (!empty) return { hash: '', text: 'Welcome back.' }
      say('Sending you test money')
      return { hash: (await faucet(s)).hash, text: 'Your account is ready, with $25,000 of test money.' }
    })
  }

  const useFreighter = async () => {
    setPanel(false)
    await perform('Freighter', async (say) => {
      say('Open Freighter to allow this site')
      let s: Signer
      try { s = await freighter(true) } catch (e) { throw new Plain((e as Error).message) }
      say('Checking your testnet account')
      await wake(s.publicKey())
      become(s, 'freighter')
      return { hash: '', text: 'Connected. Get test money from the account menu.' }
    })
  }

  const signOut = () => { become(null, null); setPanel(false); setJob(null); refresh() }

  return (
    <Ctx value={{
      market, readAt, events, offline, who, kind, address: who?.publicKey() ?? null, job, busy: active,
      panel, setPanel, useTest, useFreighter, signOut, act, dismiss: () => setJob(null),
    }}>{children}</Ctx>
  )
}

/** A message that is already in plain words. */
class Plain extends Error {}
