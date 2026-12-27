// A lending pool drawn as a real pool. The water is the cash people can take out.
import { HEALTH, type PoolView } from './bank-run.ts'

export const usd = (n: bigint) => '$' + ((n + 5_000_000n) / 10_000_000n).toLocaleString('en-US')

const FULL = 240_000 // dollars of cash at the brim
const level = (n: bigint) => Math.min(100, (Number(n / 10_000_000n) / FULL) * 100)

interface Props {
  title: string
  pool: PoolView | null
  /** Lifeline's money in this pool. Only for the protected one. */
  out?: bigint
  health?: number
  limit?: bigint
  /** What the next person wants to take out. */
  wants: { name: string; amount: bigint } | null
  status: { text: string; tone: 'plain' | 'paid' | 'refused' }
}

export function Pool({ title, pool, out, health, limit, wants, status }: Props) {
  const cash = pool?.cash ?? 100_000n * 10_000_000n
  const lent = pool?.lent ?? 90
  const protectedPool = health !== undefined
  return (
    <section className={`pool ${protectedPool ? 'safe' : 'bare'}`} aria-label={title}>
      <header>
        <h3>{title}</h3>
        {protectedPool && (health === 0
          ? <p className="badge ok">Lifeline ready, up to {usd((limit ?? 0n) - (out ?? 0n))}</p>
          : <p className="badge no">Lifeline can't help right now: {HEALTH[health].toLowerCase()}</p>)}
        {!protectedPool && <p className="badge none">No emergency fund</p>}
      </header>
      <div className="basin">
        {wants && (
          <div className="mark" style={{ bottom: `${level(wants.amount)}%` }}>
            <span>{wants.name} wants {usd(wants.amount)}</span>
          </div>
        )}
        <div className="water" style={{ height: `${level(cash)}%` }} />
        {!!out && out > 0n && <img className="ring" src="/ring.svg" alt="" style={{ bottom: `${level(cash)}%` }} />}
        <div className="cash"><b>{usd(cash)}</b><span>cash left to take out</span></div>
      </div>
      <div className="lent">
        <div className="bar" role="img" aria-label={`${lent.toFixed(1)}% lent out`}><i style={{ width: `${lent}%` }} /></div>
        <p>{lent.toFixed(1)}% is lent out{!!out && out > 0n && <>. <strong>{usd(out)} came from Lifeline</strong></>}</p>
      </div>
      <p className={`status ${status.tone}`} role="status">{status.text}</p>
    </section>
  )
}
