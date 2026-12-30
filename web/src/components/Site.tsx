'use client'
import Link from 'next/link'
import { useRef, useState } from 'react'
import { useBankRun } from '../useBankRun.ts'
import { Mark } from './Mark.tsx'
import { Reel } from './Reel.tsx'
import { Scene } from './Scene.tsx'
import { Run } from './Run.tsx'
import { goTo, useMotion } from './motion.ts'

const REPO = 'https://github.com/Rohitamalraj/Lifeline'

const Words = ({ children }: { children: string }) =>
  <>{children.split(' ').map((w, i) => <span className="w" key={i}>{w} </span>)}</>

const STEPS = [
  { word: 'Cover', shot: 'join', title: 'Get cover before anyone needs it.', text: "A saver covers their own savings for a small fee, or a pool's owner covers everyone and locks a safety deposit. Cover takes a while to start, so nobody can buy it in the middle of a panic." },
  { word: 'Help', shot: 'help', title: 'Fill the gap in the same transaction.', text: "When the pool can't pay you, Lifeline adds what's missing and the pool pays you in full, up to your cover. You sign once." },
  { word: 'Repay', shot: 'repay', title: 'Bring the money home with interest.', text: "When borrowers repay, anyone can send the money back to the fund. If a pool never pays, its owner's safety deposit goes first, where there is one. After that, the fund takes the loss." },
] as const

const ROWS = [
  { title: 'Ready in advance', lead: 'The money is there before the panic.', text: "In April 2026, fourteen teams had to organise Aave's rescue after the damage was done. Lifeline sets the cash aside first.", art: 'mark' },
  { title: 'One signature', lead: 'Top-up and withdrawal are one transaction.', text: 'Lifeline fills the gap, then the pool pays the person leaving. If either part fails, nothing moves.', art: 'sign' },
  { title: 'Eight reasons to say no', lead: 'Checks run before every top-up.', text: 'They cover bad debt, fleeing insurers, frozen pools, late repayments and prices that disagree. They are warning signs, not proof that a pool is healthy.', art: 'eight' },
  { title: 'Nobody holds the keys', lead: "No one can move the fund's cash by hand.", text: 'In the app, a contract with fixed rules decides which pools may join. It can never send money or make an exception.', art: 'ring' },
  { title: 'Honest about losses', lead: 'The fund can lose money.', text: 'In our worst-case test, a whole loan goes unpaid and the fund falls from about $500,000 to $359,819. The test is in the repo.', art: 'loss' },
]

const FAQ = [
  ['Does Lifeline guarantee that I can withdraw?', 'No.', 'The fund sets cash aside for the cover you buy, up to the amount you choose. The safety checks can still refuse, for example when a price looks faked or the pool has bad debt.'],
  ['Who pays for it?', 'Savers, or the owner of the pool.', 'In the app, covering $10,000 for a week costs $3.84. An owner can cover everyone instead. The people who put money in the fund earn those fees.'],
  ["Isn't this just another deposit in the pool?", 'Yes, and that is why no pool has to change.', "What's new is that the money is promised in advance, arrives by fixed rules, and nobody can use it for anything else."],
  ['What stops someone from faking a price to drain it?', 'A second look at the price.', "Lifeline compares the pool's prices with Reflector, a price feed on Stellar. If they disagree by more than the agreed gap, it adds nothing. You can try this in the run above."],
  ['Who do I have to trust?', 'The joining rules.', 'In the app, a contract checks every pool that applies. Nobody approves pools by hand, but a bad pool could still pass. Notice periods, safety deposits and a cap of half the fund per pool limit the damage.'],
  ['Can I use it with real money?', 'Not yet.', "It runs on Stellar testnet only and hasn't been audited. In the app you can use all of it with test money, and check Blend's real pools without moving anything."],
]

export function Site() {
  const bank = useBankRun()
  const root = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(0)
  useMotion(root)
  const begin = () => { goTo('#run'); if (bank.step === 'idle') bank.start() }
  const link = (id: string) => (e: React.MouseEvent) => { e.preventDefault(); goTo(id) }

  return (
    <div ref={root}>
      <div className="intro" aria-hidden="true">
        <i /><i />
        {[0, 1].map((n) => (
          <div className="stamp" key={n}><Mark /><p>Shared emergency<br />fund</p><p>Estd. 2026<br />Stellar testnet</p></div>
        ))}
      </div>
      <div className="cursor" aria-hidden="true" />

      <nav className="nav" aria-label="Main">
        <a href="#about" onClick={link('#about')}>About</a><a href="#run" onClick={link('#run')}>The run</a>
        <a className="logo" href="#top" onClick={link('#top')}>Lifeline</a>
        <Link href="/app/check">Live pools</Link><Link href="/app">Open app</Link>
      </nav>

      <main className="paper">
        <section className="hero" id="top">
          <div className="pin">
            <div className="fade">
              <h1 className="wordmark"><span>Lifeline<sup>testnet</sup></span></h1>
              <Scene shot="hero" className="pool" label="A concrete pool of money. Coins leave until it runs low, then a life ring lands and coins fill it again" />
              <div className="pitch">
                <p>Cover your savings in a lending pool, and take them out even when the pool runs out of cash.</p>
                <div className="go"><Link className="btn" href="/app">Open the app</Link><button className="btn white" onClick={begin}>Start a bank run</button></div>
              </div>
            </div>
            <div className="reel"><Reel /></div>
          </div>
        </section>

        <section className="about" id="about">
          <h2 className="label">About</h2>
          <div>
            <p className="lead" data-words><Words>Lifeline is a shared emergency fund on Stellar. Savers pay a little to be covered before a crisis. When a pool runs short of cash, the fund steps in so they can still take their money out.</Words></p>
            <ul data-words>
              {['Help arrives in the same transaction', 'Fixed rules decide, not a vote', 'Works with Blend pools as they are', 'Paid back when borrowers repay'].map((t) => <li key={t}><Words>{t}</Words></li>)}
            </ul>
          </div>
        </section>

        <Run bank={bank} />
      </main>

      <section className="steps" id="how">
        <div className="hold">
          <div>
            <h2>{STEPS.map((s) => <span className="slab" key={s.word}>{s.word}</span>)}</h2>
            <p className="tag">Agreed early.<br />Paid <span>on time.<svg viewBox="0 0 140 66" preserveAspectRatio="none" aria-hidden="true"><ellipse cx="70" cy="33" rx="69" ry="32" pathLength="1" /></svg></span></p>
          </div>
        </div>
        {STEPS.map((s) => (
          <article key={s.word}>
            <Scene shot={s.shot} />
            <h3>{s.title}</h3><p>{s.text}</p>
          </article>
        ))}
      </section>

      <section className="orbit">
        <svg viewBox="0 0 600 600" aria-hidden="true"><circle cx="300" cy="300" r="298" pathLength="1" /><circle cx="300" cy="300" r="205" pathLength="1" /><path d="M300 0v600" pathLength="1" /></svg>
        <p data-words><Words>Banks have had this for over a century. In a panic, a central bank lends to them. Crypto had to improvise it. Lifeline is a fund that already exists when the panic starts.</Words></p>
      </section>

      <div className="paper">
        <section className="rows">
          <h2 className="big" data-rise><span>New to crypto</span><span>Not a new idea</span></h2>
          {ROWS.map((r) => (
            <article key={r.title}>
              <h3>{r.title}</h3>
              <div className={`thumb ${r.art}`} aria-hidden="true">
                {r.art === 'mark' && <Scene shot="ready" />}
                {r.art === 'ring' && <Scene shot="lock" />}
                {r.art === 'eight' && <b>8</b>}
                {r.art === 'sign' && <svg viewBox="0 0 170 170"><path d="M22 104c22-54 40-62 38-34-2 26-24 48-26 32-2-18 40-40 48-22 5 13-10 24-6 24 9 0 14-26 22-26 7 0-4 24 4 24 9 0 14-22 21-22 6 0 0 18 8 18 6 0 12-6 18-12M24 130h122" /></svg>}
                {r.art === 'loss' && <Scene shot="loss" />}
              </div>
              <p><b>{r.lead}</b> {r.text}</p>
            </article>
          ))}
        </section>

        <section className="faq" id="faq">
          <h2>Questions worth asking before you trust it.</h2>
          <p>The answers we would want before putting money in.</p>
          {FAQ.map(([q, lead, text], i) => (
            <div className={`q ${open === i ? 'open' : ''}`} key={q}>
              <h3><button aria-expanded={open === i} aria-controls={`a${i}`} onClick={() => setOpen(open === i ? -1 : i)}>{q}<i /></button></h3>
              <div id={`a${i}`} role="region" inert={open !== i}><p><b>{lead}</b> {text}</p></div>
            </div>
          ))}
        </section>
      </div>

      <footer>
        <div className="top">
          <Mark />
          <div data-foot>
            <h2>Ready to cause a panic? Start your own bank run.</h2>
            <p>You get two lending pools on Stellar testnet, with play money and five test accounts. Empty one, then watch what happens to the other.</p>
            <div className="go"><Link className="btn white" href="/app">Open the app</Link><button className="btn line" onClick={begin}>Start a bank run</button></div>
          </div>
        </div>
        <p className="wordmark" data-foot><span>Lifeline<sup>testnet</sup></span></p>
        <div className="legal">
          <p>MIT license | Testnet only. Not audited.</p>
          <p><Link href="/judge">Check our claims</Link><a href="https://github.com/blend-capital/blend-contracts-v2">Pools by Blend</a><a href={REPO}>Source code</a></p>
        </div>
      </footer>
    </div>
  )
}
