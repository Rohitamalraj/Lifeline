import { EXPLORER } from '../chain.ts'
import { SAVINGS, SETUP_STEPS, type Person } from '../bank-run.ts'
import type { BankRun } from '../useBankRun.ts'
import { Particles } from './Particles.tsx'
import { Phone } from './Phone.tsx'

const Out = ({ href, children }: { href: string; children: React.ReactNode }) =>
  <a href={href} target="_blank" rel="noreferrer">{children}</a>

export function Run({ bank }: { bank: BankRun }) {
  const { step, setup, busy, problem, view, log, left, right, run, action } = bank
  // Wallets tell us who has been paid: Asha by both pools, Ben by one or both.
  const paid = (who: 'asha' | 'ben', times: bigint) => !!view && view.wallet[who] >= times * SAVINGS[who]
  const goneLeft: Person[] = [], goneRight: Person[] = []
  if (paid('asha', 1n)) goneLeft.push('asha')
  if (paid('asha', 2n)) goneRight.push('asha')
  if (paid('ben', 1n)) goneRight.push('ben')
  if (paid('ben', 2n)) goneLeft.push('ben')
  const asking = step === 'asha' || step === 'ben' || step === 'chen' ? step : null

  return (
    <section className="run" id="run">
      <h2 className="huge" data-letters>The Run</h2>
      <div className="stage">
        <div className="control" aria-live="polite">
          {step === 'setup'
            ? <><p><b>{SETUP_STEPS[setup]}</b><br />Step {setup + 1} of {SETUP_STEPS.length}, live on testnet</p>
              <progress max={SETUP_STEPS.length} value={setup + .5} aria-label="Setup progress" /></>
            : <><p>{problem || (busy ? `${busy}...` : action!.say)}</p>
              <button className="btn" onClick={action!.go} disabled={!!busy}>{busy ? 'Waiting' : action!.button}</button></>}
        </div>
        <div className="pair">
          <article>
            <Phone title="Pool A" pool={view?.without ?? null} status={left} gone={goneLeft} asking={step === 'chen' ? null : asking} />
            <h3>Without Lifeline</h3>
            <p>An ordinary lending pool running Blend&apos;s published code. It lends out most of what people deposit. When too many people leave at once, the cash runs out and everyone else waits.</p>
          </article>
          <article>
            <Phone title="Pool B" pool={view?.with ?? null} status={right} gone={goneRight} asking={asking}
              help={{ out: view?.out ?? 0n, limit: view?.limit ?? 2_500_000_000_000n, health: view?.health ?? 0 }} />
            <h3>With Lifeline</h3>
            <p>The same code, the same people and the same panic. This pool joined Lifeline first. When cash runs low, the fund tops it up inside the same transaction, so the next person is still paid.</p>
          </article>
        </div>
      </div>
      <Particles />
      <div className="proof">
        <h3>Check it yourself</h3>
        <div>
          {log.length === 0
            ? <p>Every step of your run is a real transaction on Stellar testnet. The links appear here as you go. The pools are Blend&apos;s real code. The price of XLM is Reflector&apos;s. The money and insurance are stand-ins. <a href="/judge">Or check every claim at once</a>.</p>
            : <ol>{log.map((t, i) => <li key={i}>{t.text}. {t.hash
              ? <Out href={`${EXPLORER}/tx/${t.hash}`}>See the transaction</Out>
              : <span>Refused before sending, so there is no transaction.</span>}</li>)}</ol>}
          {run && log.length > 0 && <p>Your contracts: <Out href={`${EXPLORER}/contract/${run.lifeline}`}>Lifeline</Out>, <Out href={`${EXPLORER}/contract/${run.pools[0]}`}>Pool A</Out>, <Out href={`${EXPLORER}/contract/${run.pools[1]}`}>Pool B</Out></p>}
        </div>
      </div>
      <div className="dusk" aria-hidden="true" />
    </section>
  )
}
