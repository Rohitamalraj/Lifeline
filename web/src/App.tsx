import { useEffect, useRef, useState } from 'react'
import { Keypair } from '@stellar/stellar-sdk'
import * as b from './bank-run.ts'
import { EXPLORER, Refused } from './chain.ts'
import { Pool, usd } from './Pool.tsx'
import deployed from './deployed.json'

const { stage, usdc } = deployed
type Step = 'idle' | 'setup' | 'asha' | 'ben' | 'attack' | 'chen' | 'fix' | 'repay' | 'recover' | 'done'
interface Tx { text: string; hash: string | null }
interface Saved { keys: Record<keyof b.Keys, string>; run: b.Run; step: Step; log: Tx[]; helped: string }
type Status = { text: string; tone: 'plain' | 'paid' | 'refused' }

const STORE = 'lifeline-run'
const calm: Status = { text: 'Each pool starts like this, with 90% of its money lent out.', tone: 'plain' }

function load(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    return s && s.stage === stage ? s : null
  } catch { return null }
}

const cents = (n: bigint) =>
  '$' + (Number(n) / 1e7).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function App() {
  const [step, setStep] = useState<Step>('idle')
  const [setup, setSetup] = useState(0)
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const [view, setView] = useState<b.View | null>(null)
  const [log, setLog] = useState<Tx[]>([])
  const [left, setLeft] = useState<Status>(calm)
  const [right, setRight] = useState<Status>(calm)
  const [helped, setHelped] = useState(0n)
  const keys = useRef<b.Keys | null>(null)
  const run = useRef<b.Run | null>(null)

  // Pick up an unfinished run after a page reload.
  useEffect(() => {
    const s = load()
    if (!s) return
    keys.current = Object.fromEntries(
      Object.entries(s.keys).map(([n, k]) => [n, Keypair.fromSecret(k)])) as unknown as b.Keys
    run.current = s.run
    setStep(s.step); setLog(s.log); setHelped(BigInt(s.helped))
    setLeft({ text: 'Picked up where you left off.', tone: 'plain' })
    setRight({ text: 'Picked up where you left off.', tone: 'plain' })
  }, [])

  // These keys only ever hold play money on testnet.
  useEffect(() => {
    if (!keys.current || !run.current || step === 'idle' || step === 'setup') return
    const secret = Object.fromEntries(Object.entries(keys.current).map(([n, k]) => [n, k.secret()]))
    localStorage.setItem(STORE, JSON.stringify(
      { stage, keys: secret, run: run.current, step, log, helped: String(helped) }))
  }, [step, log, helped])

  const refresh = async () => { if (keys.current) setView(await b.look(stage, keys.current)) }

  const live = step !== 'idle' && step !== 'setup'
  useEffect(() => {
    if (!live) return
    const tick = () => { if (!document.hidden) refresh().catch(() => {}) }
    tick()
    const t = setInterval(tick, 6000)
    return () => clearInterval(t)
  }, [live])

  const note = (text: string, hash: string | null) => setLog((l) => [...l, { text, hash }])

  async function act(label: string, next: Step, work: () => Promise<void>) {
    setBusy(label); setProblem('')
    try {
      await work()
      await refresh()
      setStep(next)
    } catch (e) {
      console.error(e)
      setProblem(e instanceof Refused
        ? 'The network refused that step. Nothing moved. Please try again.'
        : "Testnet didn't answer in time. Please try that step again.")
    } finally { setBusy('') }
  }

  async function start() {
    localStorage.removeItem(STORE)
    keys.current = b.newKeys(); run.current = null
    setLog([]); setView(null); setHelped(0n); setLeft(calm); setRight(calm)
    setProblem(''); setSetup(0); setStep('setup')
    try {
      run.current = await b.setUp(stage, keys.current, setSetup)
      await refresh()
      setStep('asha')
    } catch (e) {
      console.error(e)
      setProblem("Testnet didn't finish the setup. Please start again.")
      setStep('idle')
    }
  }

  const asha = () => act('Asha is withdrawing from both pools', 'ben', async () => {
    const [k, r] = [keys.current!.asha, run.current!]
    // Skip a pool that already paid, in case the last try stopped halfway.
    const had = (await b.look(stage, keys.current!)).wallet.asha
    if (had < b.SAVINGS.asha) {
      const one = await b.withdraw(k, r.pools[0], usdc, b.SAVINGS.asha)
      note('Asha takes out $90,000, no Lifeline', one.hash)
    }
    setLeft({ text: 'Asha got the full $90,000.', tone: 'paid' })
    if (had < 2n * b.SAVINGS.asha) {
      const two = await b.withdraw(k, r.pools[1], usdc, b.SAVINGS.asha)
      note('Asha takes out $90,000, with Lifeline', two.hash)
    }
    setRight({ text: 'Asha got the full $90,000.', tone: 'paid' })
  })

  const ben = () => act('Ben is trying both pools', 'attack', async () => {
    const [k, r] = [keys.current!.ben, run.current!]
    try {
      const paid = await b.withdraw(k, r.pools[0], usdc, b.SAVINGS.ben)
      // Never pretend: if Blend pays him here, say so.
      note('Ben takes out $110,000, no Lifeline', paid.hash)
      setLeft({ text: 'Ben was paid here too.', tone: 'paid' })
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      setLeft({ text: `Refused. Ben is stuck with $110,000 inside.`, tone: 'refused' })
      note(`Ben refused by the pool without Lifeline (error ${e.code ?? 'unknown'})`, null)
    }
    const done = await b.withdrawWithHelp(k, r, b.SAVINGS.ben)
    setHelped(done.value)
    note(`Lifeline adds ${usd(done.value)} and Ben takes out $110,000, in one transaction`, done.hash)
    setRight({ text: `Paid in full. Lifeline added ${usd(done.value)} in the same transaction.`, tone: 'paid' })
  })

  const attack = () => act('Faking the price of XLM', 'chen', async () => {
    const t = await b.fakePrice(keys.current!.owner, stage, true)
    note("The pool's price feed now says XLM is worth 100 times more", t.hash)
    setRight({ text: 'The price of XLM is now fake.', tone: 'refused' })
  })

  const chen = () => act('Chen is asking for help', 'fix', async () => {
    try {
      const t = await b.withdrawWithHelp(keys.current!.chen, run.current!, b.CHEN_TRIES)
      note('Chen takes out $100,000', t.hash)
      setRight({ text: 'Lifeline paid. It should have refused.', tone: 'refused' })
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      note(`Lifeline refuses to add money (error ${e.code ?? 'unknown'})`, null)
      setRight({ text: "Refused. Lifeline won't put money in while prices disagree.", tone: 'refused' })
    }
  })

  const fix = () => act('Correcting the price', 'repay', async () => {
    const t = await b.fakePrice(keys.current!.owner, stage, false)
    note('The price is corrected', t.hash)
    setRight({ text: 'Prices agree again. Lifeline is ready.', tone: 'plain' })
  })

  const repay = () => act('Dev is repaying', 'recover', async () => {
    const t = await b.repay(keys.current!.dev, run.current!.pools[1], usdc, b.REPAY)
    note('Dev repays $300,000', t.hash)
    setRight({ text: 'Dev repaid $300,000. The pool has spare cash.', tone: 'plain' })
  })

  const recover = () => act('Bringing the money home', 'done', async () => {
    const t = await b.recover(keys.current!.owner, run.current!)
    note(`Lifeline gets back ${cents(t.value)}`, t.hash)
    setRight({ text: `Lifeline put in ${cents(helped)} and got back ${cents(t.value)}.`, tone: 'paid' })
  })

  const ACTIONS: Partial<Record<Step, { say: string; button: string; go: () => void }>> = {
    asha: { say: 'Bad news spreads. Asha wants $90,000 out of both pools.', button: 'Withdraw for Asha', go: asha },
    ben: { say: 'Only about $10,000 is left in each pool. Ben wants $110,000.', button: 'Withdraw for Ben', go: ben },
    attack: { say: 'Same people, same panic. Now try to trick Lifeline: fake the price of XLM, as in the attack that took about $11 million from a Stellar pool in February.', button: 'Fake the price', go: attack },
    chen: { say: "Lifeline checks a second price feed. Chen asks for $100,000, which would need Lifeline's money.", button: 'Withdraw for Chen', go: chen },
    fix: { say: 'No money moved. Put the real price back.', button: 'Correct the price', go: fix },
    repay: { say: 'Weeks later in real life, borrowers repay. Dev pays back $300,000.', button: 'Repay for Dev', go: repay },
    recover: { say: 'The pool has cash to spare, so anyone can send Lifeline its money back.', button: 'Bring the money home', go: recover },
    done: { say: 'The fund is whole again and ready for the next run.', button: 'Run it again', go: start },
  }
  const now = ACTIONS[step]
  const wants = step === 'asha' ? { name: 'Asha', amount: b.SAVINGS.asha }
    : step === 'ben' ? { name: 'Ben', amount: b.SAVINGS.ben } : null

  return (
    <>
      <header className="top">
        <a className="logo" href="/"><img src="/ring.svg" alt="" />Lifeline</a>
        <nav><a href="#how">How it works</a><a href="#refuses">When it refuses</a><a href="#risk">Risks</a></nav>
      </header>

      <main>
        <div className="intro">
          <h1>The emergency fund that keeps withdrawals open</h1>
          <p>When too many people leave a lending pool at once, the cash runs out and everyone else is stuck. Lifeline tops the pool up so they can still withdraw. Try it: two identical pools, one panic.</p>
        </div>

        <div className="control" aria-live="polite">
          {step === 'idle' && <>
            <p>Creates your own two pools on Stellar testnet. No wallet needed. Takes about a minute.</p>
            <button onClick={start}>Start a bank run</button>
          </>}
          {step === 'setup' && <>
            <p><strong>{b.SETUP_STEPS[setup]}</strong><br />Step {setup + 1} of {b.SETUP_STEPS.length}, live on testnet</p>
            <progress max={b.SETUP_STEPS.length} value={setup + 0.5} aria-label="Setup progress" />
          </>}
          {now && <>
            <p>{busy ? <strong>{busy}…</strong> : now.say}</p>
            <button onClick={now.go} disabled={!!busy}>{busy ? 'Waiting for the network' : now.button}</button>
          </>}
          {problem && <p className="problem" role="alert">{problem}</p>}
        </div>

        <div className="pools">
          <Pool title="Without Lifeline" pool={view?.without ?? null} wants={wants} status={left} />
          <Pool title="With Lifeline" pool={view?.with ?? null} out={view?.out ?? 0n} health={view?.health ?? 0}
            limit={view?.limit ?? 250_000n * b.ONE} wants={wants} status={right} />
        </div>
        <p className="stand-in">The pools run Blend's real, published code on testnet. The money, prices and insurance are stand-ins.</p>

        {log.length > 0 && run.current && (
          <section className="proof">
            <h2>Check it yourself</h2>
            <ol>{log.map((t, i) => (
              <li key={i}>{t.text} {t.hash
                ? <a href={`${EXPLORER}/tx/${t.hash}`} target="_blank" rel="noreferrer">See the transaction</a>
                : <span>Refused before sending, so there is no transaction</span>}</li>
            ))}</ol>
            <p>Your contracts: <a href={`${EXPLORER}/contract/${run.current.lifeline}`} target="_blank" rel="noreferrer">Lifeline</a>, <a href={`${EXPLORER}/contract/${run.current.pools[0]}`} target="_blank" rel="noreferrer">pool without it</a>, <a href={`${EXPLORER}/contract/${run.current.pools[1]}`} target="_blank" rel="noreferrer">pool with it</a></p>
          </section>
        )}
      </main>

      <section className="how" id="how">
        <h2>Banks have had this for over a century</h2>
        <ol>
          <li><h3>Join early</h3><p>Before any trouble, a pool's sponsor locks a safety deposit and prepays a small yearly fee.</p></li>
          <li><h3>Get help</h3><p>When the pool is 95% lent out, Lifeline deposits enough to bring it back to 92%. Anyone can trigger it.</p></li>
          <li><h3>Pay it back</h3><p>When borrowers repay, the money returns to the fund with the interest it earned.</p></li>
        </ol>
      </section>

      <section className="refuses" id="refuses">
        <div>
          <h2>When it refuses</h2>
          <p>Lifeline checks for warning signs before every top-up. If one shows, no money moves. It can't prove that a pool is healthy.</p>
        </div>
        <ul>{b.HEALTH.slice(1).map((h) => <li key={h}>{h}</li>)}</ul>
      </section>

      <section className="risk" id="risk">
        <div>
          <h2>The fund can lose money</h2>
          <p>In our worst-case test, XLM halves, a borrower's whole loan goes unpaid and the pool's own insurance is empty. The sponsor's $25,000 goes first. The fund takes the rest.</p>
          <p>Lifeline is on testnet only and hasn't been audited. It can run out, and it can refuse. A council chooses which pools may join, so you have to trust that council.</p>
        </div>
        <div className="loss" role="img" aria-label="The fund fell from about $500,000 to $359,819 in the worst-case test">
          <div><i style={{ width: '100%' }} /><span>About $500,000 before</span></div>
          <div><i style={{ width: '72%' }} /><span>$359,819 after</span></div>
        </div>
      </section>

      <footer>
        <p>Built for Stellar Hacks: Full Orbit. Lending pools by <a href="https://github.com/blend-capital/blend-contracts-v2">Blend</a>.</p>
        <p><a href={`${EXPLORER}/contract/${stage}`}>Demo contract</a></p>
      </footer>
    </>
  )
}
