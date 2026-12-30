'use client'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, type ReactNode } from 'react'
import { Mark } from '../Mark.tsx'
import { EXPLORER } from '../../chain.ts'
import { faucet, ONE } from '../../market.ts'
import { AccountProvider, useAccount } from './account.tsx'
import { short, usd } from './ui.tsx'

const LINKS = [['/app', 'Pools'], ['/app/fund', 'Fund'], ['/app/protect', 'Protect'], ['/app/check', 'Checker']] as const

export const Shell = ({ children }: { children: ReactNode }) => (
  <AccountProvider>
    <div className="app paper">
      <Bar />
      <main>{children}</main>
      <footer className="foot">
        <p>The checker reads the main network. Everything else is test money on Stellar testnet. The code hasn&apos;t been audited.</p>
        <p><Link href="/">What is Lifeline?</Link><Link href="/judge">Check our claims</Link><a href="https://github.com/Rohitamalraj/Lifeline">Source code</a></p>
      </footer>
      <Toast />
    </div>
  </AccountProvider>
)

function Bar() {
  const path = usePathname(), { address, market, panel, setPanel, offline } = useAccount()
  const here = (to: string) => (to === '/app' ? path === '/app' || path.startsWith('/app/pool') : path.startsWith(to))
  return (
    <header className="bar">
      <Link className="logo" href="/" aria-label="Lifeline, front page"><Mark /><span>Lifeline</span></Link>
      <nav aria-label="App">{LINKS.map(([to, text]) => <Link key={to} href={to} aria-current={here(to) ? 'page' : undefined}>{text}</Link>)}</nav>
      <button className="who" aria-expanded={panel} aria-controls="account" onClick={() => setPanel(!panel)}>
        {address ? <>{market ? usd(market.me.usdc, false) : short(address)}<i /></> : 'Connect'}
      </button>
      {panel && <Panel />}
      {offline && <p className="offline" role="status">Testnet isn&apos;t answering. Trying again.</p>}
    </header>
  )
}

function Panel() {
  const { address, kind, market, setPanel, useTest, useFreighter, signOut, act, busy } = useAccount()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    box.current!.querySelector<HTMLElement>('button')?.focus()
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') setPanel(false) }
    const out = (e: PointerEvent) => { if (!(e.target as Element).closest('#account, .who')) setPanel(false) }
    addEventListener('keydown', key); addEventListener('pointerdown', out)
    return () => { removeEventListener('keydown', key); removeEventListener('pointerdown', out) }
  }, [setPanel])
  return (
    <div className="panel" id="account" ref={box} role="dialog" aria-label="Your account">
      {address ? <>
        <p className="label">{kind === 'test' ? 'Test account' : 'Freighter'}</p>
        <p><a href={`${EXPLORER}/account/${address}`} target="_blank" rel="noreferrer">{short(address)}</a></p>
        <dl>
          <div><dt>Test USDC</dt><dd>{market ? usd(market.me.usdc) : '…'}</dd></div>
          <div><dt>Test XLM</dt><dd>{market ? Number(market.me.xlm / ONE).toLocaleString('en-US') : '…'}</dd></div>
        </dl>
        <button className="btn" disabled={busy} onClick={() => { setPanel(false); act('Test money', async (w) => ({ hash: (await faucet(w)).hash, text: 'You got $25,000 and 250,000 test XLM.' })) }}>Get test money</button>
        <button className="link" disabled={busy} onClick={signOut}>Disconnect</button>
        {kind === 'test' && <small>This account&apos;s key is saved in this browser only. Clearing your browsing data deletes it.</small>}
      </> : <>
        <button className="choice" disabled={busy} onClick={useTest}><b>Use a test account</b><span>Nothing to install. It&apos;s made in your browser and comes with test money.</span></button>
        <button className="choice" disabled={busy} onClick={useFreighter}><b>Connect Freighter</b><span>For people with this Stellar wallet. Set it to Testnet first.</span></button>
      </>}
    </div>
  )
}

function Toast() {
  const { job, dismiss } = useAccount()
  useEffect(() => {
    if (job?.state !== 'done') return
    const t = setTimeout(dismiss, 12_000)
    return () => clearTimeout(t)
  }, [job, dismiss])
  return (
    <div className="toasts" role="status" aria-live="polite">
      {job && (
        <div className={`toast ${job.state}`}>
          <i aria-hidden="true" />
          <p><b>{job.label}</b> {job.text}</p>
          {job.hash && <a href={`${EXPLORER}/tx/${job.hash}`} target="_blank" rel="noreferrer">Transaction</a>}
          {job.state !== 'working' && <button onClick={dismiss} aria-label="Close message">×</button>}
        </div>
      )}
    </div>
  )
}
