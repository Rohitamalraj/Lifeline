// The shared testnet market: reads it, and does everything the app can do.
// No UI code. `npm run e2e:app` runs this same file against testnet.
import { nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk'
import { addr, Failed, fund, i128, list, read, Refused, send, server, type Signer } from './chain.ts'
import ids from './market.json' with { type: 'json' }

export { ids }
export const ONE = 10_000_000n
const ONE_12 = 1_000_000_000_000n
const NOBODY = 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF'
/** Blend lends up to 75% of collateral, counted at 95%. We ask for a quarter more. */
const LOAN_SHARE = 0.75 * 0.95
const SAFETY = 1.25

interface RawReserve {
  config: { index: number; max_util: number }
  data: Record<'b_supply' | 'b_rate' | 'd_supply' | 'd_rate', bigint>
}
export interface Terms {
  limit: bigint; pledge: bigint; trigger_pct: bigint; target_pct: bigint
  standby_bps: number; use_bps: number; max_gap_bps: number; max_price_age: bigint; term_secs: bigint
}
interface RawMember {
  sponsor: string; terms: Terms; stage: number; active_from: bigint; ends_at: bigint
  pledge: bigint; fees: bigint; principal: bigint; covered: bigint; due: bigint; promised: bigint
}
/** One saver's own cover in one pool. */
export interface Cover { amount: bigint; starts_at: number; ends_at: number }
/** The contract's stages of a pool. */
export const INVITED = 0, JOINED = 1, STOPPED = 2, OPEN = 3
interface RawPositions { liabilities: Record<number, bigint>; collateral: Record<number, bigint>; supply: Record<number, bigint> }

export interface Member extends RawMember {
  /** The contract's own answer. 0 means ready to help. */
  health: number
  /** When the desk may close it. Null for pools that stay. */
  until: number | null
}
export interface MarketPool {
  id: string; name: string; owner: string; open: boolean; status: number
  supplied: bigint; borrowed: bigint; cash: bigint; lent: number; cap: number
  member: Member | null
  mine: { savings: bigint; debt: bigint; collateral: bigint; cover: Cover | null }
}
export interface Market {
  time: number; notice: number
  /** What one XLM is worth, from Reflector. */
  xlmPrice: number
  /** Cash set aside for savers who bought cover. Nobody else can use it. */
  promised: bigint
  fund: { cash: bigint; low: bigint; high: bigint; shares: bigint }
  pools: MarketPool[]
  me: { usdc: bigint; xlm: bigint; shares: bigint; worth: bigint; exit: { shares: bigint; ready_at: number } | null }
}

const FOREVER = 18446744073709551615n

type Page = [
  bigint, { notice_secs: bigint }, bigint[],
  [{ pool: string; name: string; owner: string; open: boolean }, RawReserve, RawReserve, { status: number }, RawPositions, RawMember | null, number | null, bigint, { amount: bigint; starts_at: bigint; ends_at: bigint } | null][],
  [bigint, bigint, bigint, { shares: bigint; ready_at: bigint } | null],
  number, bigint,
]
/** One call can only read a few pools before it hits the network's memory limit. */
const PAGE = 4
let expected = 1

let lastPrice = { at: 0, price: 0 }
/** Reflector's price of XLM, at most a minute old here. */
async function xlmPrice() {
  if (Date.now() - lastPrice.at > 60_000) {
    const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(ids.xlm)])
    const p = await read<{ price: bigint } | null>(ids.prices, 'lastprice', [asset])
    if (!p) throw new Error('Reflector has no price for XLM right now.')
    lastPrice = { at: Date.now(), price: Number(p.price) / 1e14 }
  }
  return lastPrice.price
}

export async function look(who: string | null): Promise<Market> {
  const page = (n: number) => read<Page>(ids.market, 'look', [
    addr(ids.lifeline), addr(ids.desk), addr(who ?? NOBODY), nativeToScVal(n * PAGE, { type: 'u32' }), nativeToScVal(PAGE, { type: 'u32' }),
  ])
  // Ask for as many pages as last time, all at once, then for any new ones.
  const [price, ...pages] = await Promise.all([xlmPrice(), ...Array.from({ length: expected }, (_, n) => page(n))])
  const need = Math.max(1, Math.ceil(pages[0][5] / PAGE))
  if (need > pages.length) pages.push(...await Promise.all(Array.from({ length: need - pages.length }, (_, i) => page(pages.length + i))))
  expected = need
  const [time, config, fund, , me, , promised] = pages[0]
  const pools = [...new Map(pages.flatMap((p) => p[3]).map((p) => [p[0].pool, p])).values()]
  const [cash, low, high, shares] = fund
  return {
    time: Number(time), notice: Number(config.notice_secs),
    xlmPrice: price, promised,
    fund: { cash, low, high, shares },
    pools: pools.map(([l, usdc, xlm, c, p, m, health, until, own]) => {
      const u = usdc.data, supplied = (u.b_supply * u.b_rate) / ONE_12, borrowed = (u.d_supply * u.d_rate + ONE_12 - 1n) / ONE_12
      const spare = supplied > borrowed ? supplied - borrowed : 0n
      return {
        id: l.pool, name: l.name, owner: l.owner, open: l.open, status: c.status, supplied, borrowed, cash: spare,
        lent: supplied ? Number((borrowed * 100_000n) / supplied) / 1000 : 0, cap: usdc.config.max_util / 1e5,
        member: m && { ...m, health: health ?? 1, until: until === FOREVER ? null : Number(until) },
        mine: {
          savings: ((p.supply[usdc.config.index] ?? 0n) * u.b_rate) / ONE_12,
          debt: ((p.liabilities[usdc.config.index] ?? 0n) * u.d_rate + ONE_12 - 1n) / ONE_12,
          collateral: ((p.collateral[xlm.config.index] ?? 0n) * xlm.data.b_rate) / ONE_12,
          cover: own && { amount: own.amount, starts_at: Number(own.starts_at), ends_at: Number(own.ends_at) },
        },
      }
    }),
    me: {
      usdc: me[0], xlm: me[1], shares: me[2], worth: worthOf(me[2], low, shares),
      exit: me[3] && { shares: me[3].shares, ready_at: Number(me[3].ready_at) },
    },
  }
}

/** What fund shares pay out, by the contract's own sum. */
export const worthOf = (shares: bigint, low: bigint, supply: bigint) => (shares * (low + 1n)) / (supply + 1000n)

// ------------------------------------------------------------- lending pools

const SAVE = 0, TAKE = 1, PLEDGE = 2, UNPLEDGE = 3, BORROW = 4, REPAY = 5

function blend(who: Signer, pool: string, asks: [kind: number, asset: string, amount: bigint][]) {
  const me = addr(who.publicKey())
  return send(who, pool, 'submit', [me, me, me, list(asks.map(([kind, asset, amount]) => nativeToScVal(
    { address: addr(asset), amount: i128(amount), request_type: nativeToScVal(kind, { type: 'u32' }) },
    { type: { address: ['symbol', null], amount: ['symbol', null], request_type: ['symbol', null] } },
  )))])
}

export const save = (who: Signer, p: MarketPool, amount: bigint) => blend(who, p.id, [[SAVE, ids.usdc, amount]])

/** What the pool can pay out by itself. Blend won't be lent out completely, so a sliver stays. */
export const canPay = (p: MarketPool) => { const n = p.cash - p.borrowed / 1_000_000n; return n > 0n ? n : 0n }

/** Is this person's own cover working right now? */
export const coverOn = (c: Cover | null, now: number): c is Cover => !!c && now >= c.starts_at && now < c.ends_at

/** Would this withdrawal bring Lifeline in? Same test as the contract. */
export function needsHelp(p: MarketPool, amount: bigint) {
  if (p.member?.stage === OPEN) return amount > canPay(p) && !!p.mine.cover && p.member.health === 0
  return !!p.member && p.member.health === 0 && p.borrowed * ONE >= (p.supplied - amount) * p.member.terms.trigger_pct
}

/** Withdraw savings. Uses Lifeline only when the pool is short. `added` is what Lifeline put in. */
export async function withdraw(who: Signer, p: MarketPool, amount: bigint): Promise<{ hash: string; added: bigint }> {
  // Ask for a little more when taking everything, so interest doesn't leave dust behind. Both contracts cap it.
  const ask = amount >= p.mine.savings ? amount + amount / 1000n + 1n : amount
  if (!needsHelp(p, amount)) return { hash: (await blend(who, p.id, [[TAKE, ids.usdc, ask]])).hash, added: 0n }
  const t = await send<bigint>(who, ids.lifeline, 'withdraw_with_help', [addr(who.publicKey()), addr(p.id), i128(ask)])
  return { hash: t.hash, added: t.value }
}

/** Test XLM needed for a loan. */
export const collateralFor = (m: Market, amount: bigint) => BigInt(Math.ceil((Number(amount) / m.xlmPrice / LOAN_SHARE) * SAFETY))
/** The biggest loan this much XLM can back. */
export const loanFor = (m: Market, xlm: bigint) => BigInt(Math.floor((Number(xlm) * m.xlmPrice * LOAN_SHARE) / SAFETY))

export const borrow = (who: Signer, m: Market, p: MarketPool, amount: bigint) =>
  blend(who, p.id, [[PLEDGE, ids.xlm, collateralFor(m, amount)], [BORROW, ids.usdc, amount]])

/** Repaying everything also returns the collateral. */
export function repay(who: Signer, p: MarketPool, amount: bigint, wallet: bigint) {
  if (amount < p.mine.debt) return blend(who, p.id, [[REPAY, ids.usdc, amount]])
  const bit = p.mine.debt + p.mine.debt / 1000n + 1n
  return blend(who, p.id, [[REPAY, ids.usdc, bit < wallet ? bit : wallet], [UNPLEDGE, ids.xlm, p.mine.collateral * 2n]])
}

// --------------------------------------------------------- your own cover

const DAY = 86_400, YEAR = 31_536_000n
/** What the contract accepts: at least $10, at most a quarter of the pool's limit, for 1 to 90 days. */
export const COVER = { least: 10n * ONE, days: [1, 7, 30] as const, most: 90 }

/** The most cover this person could buy here now. */
export function coverRoom(m: Market, p: MarketPool) {
  if (p.member?.stage !== OPEN || p.member.ends_at) return 0n
  const { limit } = p.member.terms, held = p.member.promised + p.member.principal
  const all = [limit / 4n, limit - held, m.fund.low / 2n - held, m.fund.cash - m.promised]
  const n = all.reduce((a, b) => (a < b ? a : b))
  return n > 0n ? n : 0n
}
/** The contract's own sum, rounded up. */
export const coverPrice = (p: MarketPool, amount: bigint, days: number) => {
  const top = amount * BigInt(p.member!.terms.standby_bps) * BigInt(days * DAY), under = YEAR * 10_000n
  return (top + under - 1n) / under
}
export const coverWait = (m: Market) => Math.floor(m.notice / 5)
export const buyCover = (who: Signer, pool: string, amount: bigint, days: number) =>
  send<{ ends_at: bigint }>(who, ids.lifeline, 'cover', [addr(who.publicKey()), addr(pool), i128(amount), nativeToScVal(days * DAY, { type: 'u64' })])
/** Your own at any time, or anyone's once it has run out. */
export const endCover = (who: Signer, pool: string, whose = who.publicKey()) => send(who, ids.lifeline, 'end_cover', [addr(whose), addr(pool)])
/** Cover that is over but still has cash set aside. Finds buyers in the last week's events. */
export async function coverRunOut(m: Market) {
  const buyers = new Map<string, { who: string; pool: string }>()
  for (const e of await activity()) if (e.kind === 'covered' && e.pool) buyers.set(e.who + e.pool, { who: e.who, pool: e.pool })
  const open = [...buyers.values()].filter((b) => m.pools.some((p) => p.id === b.pool && p.member?.promised))
  const all = await Promise.all(open.map(async (b) => ({ ...b, cover: await read<{ amount: bigint; ends_at: bigint } | null>(ids.lifeline, 'get_cover', [addr(b.who), addr(b.pool)]) })))
  return all.filter((b) => b.cover && m.time >= Number(b.cover.ends_at)).map((b) => ({ who: b.who, pool: b.pool, amount: b.cover!.amount }))
}
/** Let savers in a pool buy cover. Anyone can ask, and the desk's rules decide. */
export const offer = (who: Signer, pool: string) => send<Terms>(who, ids.desk, 'offer', [addr(who.publicKey()), addr(pool)])

// ------------------------------------------------------------ for everyone

export const help = (who: Signer, pool: string) => send<bigint>(who, ids.lifeline, 'help', [addr(pool)])
export const recover = (who: Signer, pool: string) => send<bigint>(who, ids.lifeline, 'recover', [addr(pool)])
export const takePledge = (who: Signer, pool: string) => send<bigint>(who, ids.lifeline, 'take_pledge', [addr(pool)])
/** Testnet only: a crowd withdraws nearly all the cash, or comes back. */
export const rush = (who: Signer, pool: string) => send<bigint>(who, ids.market, 'rush', [addr(pool)])
export const calm = (who: Signer, pool: string) => send<bigint>(who, ids.market, 'calm', [addr(pool), addr(ids.lifeline)])
export const faucet = (who: Signer) => send(who, ids.market, 'faucet', [addr(who.publicKey())])

/** New addresses need test lumens before they can do anything. */
export async function wake(address: string) {
  try { await server.getAccount(address) } catch { await fund(address) }
}

// ---------------------------------------------------------------- the fund

export function deposit(who: Signer, m: Market, amount: bigint) {
  const fair = (amount * (m.fund.shares + 1000n)) / (m.fund.high + 1n)
  return send<bigint>(who, ids.lifeline, 'deposit', [addr(who.publicKey()), i128(amount), i128((fair * 99n) / 100n)])
}
export const requestExit = (who: Signer, shares: bigint) => send(who, ids.lifeline, 'request_exit', [addr(who.publicKey()), i128(shares)])
export const redeem = (who: Signer, m: Market, shares: bigint) =>
  send<bigint>(who, ids.lifeline, 'redeem', [addr(who.publicKey()), i128(shares), i128((worthOf(shares, m.fund.low, m.fund.shares) * 99n) / 100n)])

/** Where someone is in leaving the fund. The window is half the notice, as in the contract. */
export function exitStage(m: Market, now: number) {
  const x = m.me.exit
  if (!x) return { stage: 'none' as const, until: 0 }
  if (now < x.ready_at) return { stage: 'waiting' as const, until: x.ready_at }
  const end = x.ready_at + m.notice / 2
  return now <= end ? { stage: 'open' as const, until: end } : { stage: 'missed' as const, until: 0 }
}

// -------------------------------------------------------- running a pool

export const createPool = (who: Signer, name: string) => send<string>(who, ids.market, 'create', [addr(who.publicKey()), nativeToScVal(name)])
export const openPool = (who: Signer, pool: string) => send(who, ids.market, 'open', [addr(pool)])
export const apply = (who: Signer, pool: string, limit: bigint) => send<Terms>(who, ids.desk, 'apply', [addr(who.publicKey()), addr(pool), i128(limit)])
export const join = (who: Signer, pool: string, terms: Terms, fees: bigint) => send(who, ids.lifeline, 'join', [addr(pool), termsVal(terms), i128(fees)])
export const addFees = (who: Signer, pool: string, amount: bigint) => send(who, ids.lifeline, 'add_fees', [addr(who.publicKey()), addr(pool), i128(amount)])
export const stop = (who: Signer, pool: string) => send(who, ids.lifeline, 'stop', [addr(who.publicKey()), addr(pool)])
export const leave = (who: Signer, pool: string) => send<bigint>(who, ids.lifeline, 'leave', [addr(pool)])
export const close = (who: Signer, pool: string) => send(who, ids.desk, 'close', [addr(pool)])
/** Blend: 4 freezes a pool. 3 puts it on ice, and `update_status` then reopens it if its insurance is fine. */
export async function freeze(who: Signer, pool: string, on: boolean) {
  const t = await send(who, pool, 'set_status', [nativeToScVal(on ? 4 : 3, { type: 'u32' })])
  return on ? t : send(who, pool, 'update_status', [])
}

function termsVal(t: Terms) {
  const u32 = (n: number) => nativeToScVal(n, { type: 'u32' }), u64 = (n: bigint) => nativeToScVal(n, { type: 'u64' })
  const f: Record<keyof Terms, xdr.ScVal> = {
    limit: i128(t.limit), max_gap_bps: u32(t.max_gap_bps), max_price_age: u64(t.max_price_age), pledge: i128(t.pledge), standby_bps: u32(t.standby_bps),
    target_pct: i128(t.target_pct), term_secs: u64(t.term_secs), trigger_pct: i128(t.trigger_pct), use_bps: u32(t.use_bps),
  }
  return nativeToScVal(f, { type: Object.fromEntries(Object.keys(f).map((k) => [k, ['symbol', null]])) as never })
}

// ---------------------------------------------------------------- activity

export interface Happened { id: string; kind: string; who: string; amount: bigint | null; stage: number | null; ends: boolean; pool: string | null; time: number; hash: string }

/** Lifeline's latest events, newest first. Testnet nodes keep about a week. */
export async function activity(): Promise<Happened[]> {
  const { sequence } = await server.getLatestLedger()
  const r = await server.getEvents({ startLedger: Math.max(1, sequence - 9_500), filters: [{ type: 'contract', contractIds: [ids.lifeline] }], limit: 200 })
  return r.events.map((e) => {
    const [kind, who] = e.topic.map((t) => scValToNative(t) as string), v = scValToNative(e.value) as { amount?: bigint; stage?: number; ends_at?: bigint; pool?: string }
    return { id: e.id, kind, who, amount: v.amount ?? null, stage: v.stage ?? null, ends: !!v.ends_at, pool: v.pool ?? null, time: Date.parse(e.ledgerClosedAt) / 1000, hash: e.txHash }
  }).reverse()
}

// --------------------------------------------------------------- mistakes

const SAYS: Record<number, string> = {
  7: 'That step was already done, or comes later.', 8: "It's too early for that.", 9: "Lifeline's money has to come back first.",
  10: "The fund doesn't have that much free cash right now.", 11: 'The price moved. Please try again.', 13: "This pool doesn't need help right now.",
  14: "There's nothing to take yet.", 15: 'Your window to take money out has closed. Give notice again.', 6: 'There is no room left right now. Some frees up when memberships and cover run out.',
  4: 'This pool is already a member.', 5: "This pool isn't a member.", 3: "Blend's factory didn't make this pool.",
  12: 'Lifeline refused, because one of its safety checks failed.',
  16: 'You already have cover here. You can make it last longer, but not bigger.', 17: "The pool is short of cash, and you don't have cover that's working here.",
  18: 'The pool is short by more than your cover. Try a smaller amount.',
  110: 'Too little is saved in that pool.',
  103: "Only the pool's own admin can apply.", 104: 'The limit must be between $1,000 and $100,000.', 105: "The desk doesn't know this pool's price feed.",
  106: 'The pool is stopped.', 107: "The pool's borrowing cap is too high.", 108: 'The pool lends too much against its collateral.', 109: "This membership hasn't run out yet.",
  204: "The crowd has nothing to do here. The pool is already in that state.",
  1205: 'That needs more collateral.', 1206: 'The pool is stopped, so it refused.', 1207: "The pool doesn't have enough spare cash for that.",
}

export function explain(e: unknown): string {
  if (e instanceof Failed) return 'Someone else used it at the same moment. Nothing moved, so you can try again.'
  const text = e instanceof Error ? e.message : String(e)
  if (e instanceof Refused) {
    if (e.code !== null && SAYS[e.code]) return `${SAYS[e.code]} Nothing moved.`
    return `The network refused it${e.code === null ? '' : ` (error ${e.code})`}. Nothing moved.`
  }
  if (/declined|rejected|denied|cancel/i.test(text)) return 'You cancelled it. Nothing moved.'
  return "Testnet didn't answer in time. Check your balance before you try again."
}
