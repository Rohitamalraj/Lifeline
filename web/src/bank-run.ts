// The bank run: everything the website does on testnet, with no UI code.
// `npm run e2e` runs this same file against testnet.
import { Keypair, Operation, nativeToScVal } from '@stellar/stellar-sdk'
import { addr, bool, i128, list, read, send, sendClassic, fund, type Sent } from './chain.ts'

export const ONE = 10_000_000n
const ONE_12 = 1_000_000_000_000n
export const PEOPLE = ['asha', 'ben', 'chen', 'dev'] as const
export type Person = (typeof PEOPLE)[number]
export const SAVINGS = { asha: 90_000n * ONE, ben: 110_000n * ONE, chen: 800_000n * ONE }
export const REPAY = 300_000n * ONE
export const CHEN_TRIES = 100_000n * ONE

/** Lifeline's health codes, in the order the contract defines them. */
export const HEALTH = [
  'Ready to help',
  'Waiting to become active, or stopped',
  'Prepaid fees ran out',
  "Earlier help hasn't come back in time",
  'Blend shows the pool as frozen',
  'New borrowers could take the help',
  'The pool has unpaid bad debt',
  "The pool's insurers are leaving",
  'The two price feeds disagree',
] as const

export interface Keys { owner: Keypair; asha: Keypair; ben: Keypair; chen: Keypair; dev: Keypair }
export interface Run { feed: string; second_feed: string; lifeline: string; pools: string[]; joined: boolean }

export interface PoolView { supplied: bigint; borrowed: bigint; cash: bigint; lent: number }
export interface View {
  time: number
  without: PoolView
  with: PoolView
  health: number
  /** Lifeline's money in the pool right now. */
  out: bigint
  pledge: bigint
  limit: bigint
  activeFrom: number
  fundCash: bigint
  fundTotal: bigint
  wallet: Record<Person, bigint>
}

export const newKeys = (): Keys => ({
  owner: Keypair.random(), asha: Keypair.random(), ben: Keypair.random(),
  chen: Keypair.random(), dev: Keypair.random(),
})

export const SETUP_STEPS = [
  'Creating five test accounts',
  'Setting up price feeds and a Lifeline',
  "Opening the first pool, with Blend's code",
  'Opening an identical second pool',
  'Savers deposit, and the second pool joins Lifeline',
  'Dev borrows $900,000 from each pool',
  'Waiting for the membership to start',
] as const

/**
 * Build a private world. `onStep` gets the index of the step that is starting.
 * With `ownCover` the second pool's owner does nothing, and savers can buy cover.
 */
export async function setUp(stage: string, k: Keys, onStep: (i: number) => void, ownCover = false): Promise<Run> {
  const owner = addr(k.owner.publicKey())
  onStep(0)
  await fund(k.owner.publicKey())
  // One transaction creates everyone else, so Friendbot is only asked once.
  await sendClassic(k.owner, PEOPLE.map((p) =>
    Operation.createAccount({ destination: k[p].publicKey(), startingBalance: '100' })))
  onStep(1)
  await send(k.owner, stage, 'begin', [owner])
  onStep(2)
  await send(k.owner, stage, 'add_pool', [owner])
  onStep(3)
  await send(k.owner, stage, 'add_pool', [owner])
  onStep(4)
  const saver = (p: 'asha' | 'ben' | 'chen') =>
    send(k[p], stage, 'save_in_both', [owner, addr(k[p].publicKey()), i128(SAVINGS[p])])
  // allSettled, so a failure can't leave the others running unnoticed.
  const all = await Promise.allSettled([
    send(k.owner, stage, ownCover ? 'open' : 'join', [owner]), saver('asha'), saver('ben'), saver('chen'),
  ])
  for (const r of all) if (r.status === 'rejected') throw r.reason
  onStep(5)
  await send(k.dev, stage, 'borrow_in_both', [owner, addr(k.dev.publicKey())])
  onStep(6)
  for (let i = 0; ; i++) {
    const v = await look(stage, k)
    if (v.health === 0) break
    if (i > 30) throw new Error(`Lifeline didn't become ready (${HEALTH[v.health]}).`)
    await new Promise((r) => setTimeout(r, 1500))
  }
  return read<Run>(stage, 'get_run', [owner])
}

interface RawReserve { data: Record<'b_supply' | 'b_rate' | 'd_supply' | 'd_rate', bigint> }

function poolView({ data: d }: RawReserve): PoolView {
  const supplied = (d.b_supply * d.b_rate) / ONE_12
  const borrowed = (d.d_supply * d.d_rate + ONE_12 - 1n) / ONE_12
  const cash = supplied > borrowed ? supplied - borrowed : 0n
  return { supplied, borrowed, cash, lent: supplied ? Number((borrowed * 100_000n) / supplied) / 1000 : 0 }
}

export async function look(stage: string, k: Keys): Promise<View> {
  const [time, a, b, health, m, fund, cash] = await read<[
    bigint, RawReserve, RawReserve, number,
    { principal: bigint; pledge: bigint; active_from: bigint; terms: { limit: bigint } },
    [bigint, bigint, bigint, bigint], bigint[],
  ]>(stage, 'look', [addr(k.owner.publicKey()), list(PEOPLE.map((p) => addr(k[p].publicKey())))])
  return {
    time: Number(time), without: poolView(a), with: poolView(b), health,
    out: m.principal, pledge: m.pledge, limit: m.terms.limit, activeFrom: Number(m.active_from),
    fundCash: fund[0], fundTotal: fund[1],
    wallet: { asha: cash[0], ben: cash[1], chen: cash[2], dev: cash[3] },
  }
}

/** Talk to Blend directly. 1 is withdraw, 5 is repay. */
function blend(who: Keypair, pool: string, kind: 1 | 5, asset: string, amount: bigint) {
  const me = addr(who.publicKey())
  const ask = nativeToScVal(
    { address: addr(asset), amount: i128(amount), request_type: nativeToScVal(kind, { type: 'u32' }) },
    { type: { address: ['symbol', null], amount: ['symbol', null], request_type: ['symbol', null] } },
  )
  return send(who, pool, 'submit', [me, me, me, list([ask])])
}

export const withdraw = (who: Keypair, pool: string, usdc: string, amount: bigint) =>
  blend(who, pool, 1, usdc, amount)

export const repay = (who: Keypair, pool: string, usdc: string, amount: bigint) =>
  blend(who, pool, 5, usdc, amount)

/** Returns how much Lifeline added. */
export const withdrawWithHelp = (who: Keypair, run: Run, amount: bigint): Promise<Sent<bigint>> =>
  send(who, run.lifeline, 'withdraw_with_help', [addr(who.publicKey()), addr(run.pools[1]), i128(amount)])

export const recover = (who: Keypair, run: Run): Promise<Sent<bigint>> =>
  send(who, run.lifeline, 'recover', [addr(run.pools[1])])

export const fakePrice = (who: Keypair, stage: string, on: boolean) =>
  send(who, stage, 'fake_price', [addr(who.publicKey()), bool(on)])
