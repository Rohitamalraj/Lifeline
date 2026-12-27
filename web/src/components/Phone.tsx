// One lending pool, shown as an app on a phone. Every figure is read from testnet.
import { HEALTH, type Person, type PoolView } from '../bank-run.ts'
import { PhonePool } from './PhonePool.tsx'
import { usd, type Status } from '../useBankRun.ts'

interface Props {
  title: string
  pool: PoolView | null
  status: Status
  /** Who has already taken their money out of this pool. */
  gone: Person[]
  /** Who is asking for money now. */
  asking: Person | null
  help?: { out: bigint; limit: bigint; health: number }
}

const PEOPLE: [Person, string, string][] = [
  ['asha', '$90k', '#8f7bf0'], ['ben', '$110k', '#f03a2e'], ['chen', '$800k', '#0200e8'], ['dev', 'owes $900k', '#1d3533'],
]

export function Phone({ title, pool, status, gone, asking, help }: Props) {
  const lent = pool?.lent ?? 90
  return (
    <div className={`tile ${help ? 'mint' : 'coral'}`}>
      <div className="phone">
        <div className="bar"><span>{title}</span><span>{lent.toFixed(1)}% lent</span></div>
        <div className="dial" role="img" aria-label={`${lent.toFixed(1)}% of the pool is lent out`}>
          <PhonePool cash={Number((pool?.cash ?? 1_000_000_000_000n) / 10_000_000n)} lent={lent} ring={(help?.out ?? 0n) > 0n} />
        </div>
        <div className="cash"><b>{usd(pool?.cash ?? 1_000_000_000_000n)}</b><span>cash left to take out</span></div>
        <div className="fund">{help
          ? help.health === 0
            ? <><span>Lifeline</span>{help.out > 0n ? `${usd(help.out)} lent in` : `Ready, up to ${usd(help.limit)}`}</>
            : <><span>Lifeline can&apos;t help</span>{HEALTH[help.health]}</>
          : <><span>Emergency fund</span>None</>}</div>
        <p className={`say ${status.tone}`} role="status">{status.text}</p>
      </div>
      {PEOPLE.map(([who, amount, color]) => (
        <div key={who} className={`person ${who} ${gone.includes(who) ? 'gone' : ''} ${asking === who ? 'asking' : ''}`}>
          <i style={{ background: color }}>{who[0].toUpperCase()}</i>
          <span>{gone.includes(who) ? 'paid' : amount}</span>
        </div>
      ))}
    </div>
  )
}
