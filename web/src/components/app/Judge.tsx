'use client'
import { useState } from 'react'
import { EXPLORER } from '../../chain.ts'
import { judge, TOTAL, type Result } from '../../judge.ts'

export function Judge() {
  const [all, setAll] = useState<Result[]>([]), [doing, setDoing] = useState('')
  const [state, setState] = useState<'ready' | 'running' | 'done' | 'stopped'>('ready')
  const good = all.filter((r) => r.ok).length

  const start = async () => {
    setAll([]); setDoing('Starting'); setState('running')
    try { await judge(setDoing, (r) => setAll((l) => [...l, r])); setState('done') } catch (e) { console.warn(e); setState('stopped') }
  }

  return <>
    <section className="head">
      <h1>Check our claims</h1>
      <p>One button starts a bank run on Stellar testnet, with new accounts and test money. It tests {TOTAL} claims as it goes and links to the transactions. You don&apos;t need a wallet.</p>
    </section>
    <section className="step judge">
      <div className="buttons">
        <button className="btn" disabled={state === 'running'} onClick={start}>{state === 'running' ? 'Running' : state === 'ready' ? 'Run the checks' : 'Run them again'}</button>
        <p className="quiet" role="status">
          {state === 'ready' && 'Takes about two minutes. Keep this page open.'}
          {state === 'running' && `${doing}…`}
        </p>
      </div>
      {state === 'running' && <progress max={TOTAL} value={all.length || undefined} aria-label="Checks finished" />}
      {state === 'done' && <p className={`verdict ${good === TOTAL ? 'yes' : 'no'}`}>{good} of {TOTAL} checks passed.</p>}
      {state === 'stopped' && <p className="verdict no">Testnet stopped answering after {all.length} checks. Please run them again.</p>}
      {all.length > 0 && <ul className="checks">
        {all.map((r) => <li key={r.claim} className={r.ok ? 'pass' : 'fail'}><i aria-hidden="true" /><p>
          <b>{r.claim}<span className="sr">{r.ok ? ': pass' : ': fail'}</span></b><br />{r.found}.{' '}
          {r.hash && <a href={`${EXPLORER}/tx/${r.hash}`} target="_blank" rel="noreferrer">See the transaction</a>}
        </p></li>)}
      </ul>}
    </section>
    <section>
      <h2>Prefer a terminal?</h2>
      <p className="quiet">Run <code>npm run judge</code> in the <code>web</code> folder. It runs the same file. A refusal has no transaction, because the network turns it down before anything is sent.</p>
    </section>
  </>
}
