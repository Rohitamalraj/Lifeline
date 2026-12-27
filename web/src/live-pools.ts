// Reads Blend's real lending pools on Stellar's main network. Read-only: this
// file can't sign or send anything. No UI code.
import { Account, Address, BASE_FEE, Contract, Keypair, Networks, TransactionBuilder, rpc, scValToNative, xdr } from '@stellar/stellar-sdk'

export const LIVE_EXPLORER = 'https://stellar.expert/explorer/public'
const NODES = ['https://mainnet.sorobanrpc.com', 'https://rpc.lightsail.network', 'https://soroban-rpc.mainnet.stellar.gateway.fm']
  .map((u) => new rpc.Server(u))

/** From https://docs.blend.capital/mainnet-deployments. Both run the same pool code. */
const DEPLOYMENTS = [
  { version: 'v2.1', factory: 'CACUXRNBUFV7BFPKUDLVJFQI6H7EHHNSJPOFJSCWJCYUUYMORM6C63AL', backstop: 'CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ' },
  { version: 'v2', factory: 'CDSYOAVXFY7SM5S64IZPPPYB4GVGGLMQVFREPSQQEZVIWXX5R23G4QSU', backstop: 'CAQQR5SWBXKIGZKPBZDH3KM5GQ5GUTPKB7JAFCINLZBC5WXPJKRG3IM7' },
] as const

/** Pools to show straight away. Blend's own list adds any newer ones. */
const KNOWN = [
  'CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO', 'CAJJZSGMMM3PD7N33TAPHGBUGTB43OC73HVIK2L2G6BNGGGYOSSYBXBD',
  'CCCCIQSDILITHMM7PBSLVDT5MISSY7R26MNZXCX4H7J5JQ5FPIYOGYFS', 'CDMAVJPFXPADND3YRL4BSM3AKZWCTFMX27GLLXCML3PD62HEQS5FPVAI',
  'CAE7QVOMBLZ53CDRGK3UNRRHG5EZ5NQA7HHTFASEMYBWHG6MDFZTYHXC',
]

/** Lifeline's own limits, the same numbers as in the contract and its terms. */
export const TRIGGER = 95, TARGET = 92, MAX_LEAVING = 30, MAX_ASSETS = 8

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const at = (a: string) => new Address(a).toScVal()

/** Public nodes get busy, so try the next one. */
async function anyNode<T>(ask: (s: rpc.Server) => Promise<T>): Promise<T> {
  let last: unknown
  for (let i = 0; i < 7; i++) {
    try { return await ask(NODES[i % NODES.length]) } catch (e) { last = e; if (e instanceof Said) throw e; await wait(150 * (i + 1)) }
  }
  throw last
}
/** The contract itself answered with an error, so asking again won't help. */
class Said extends Error {}

const read = <T>(id: string, fn: string, args: xdr.ScVal[] = []) => anyNode<T>(async (s) => {
  const tx = new TransactionBuilder(new Account(Keypair.random().publicKey(), '0'), { fee: BASE_FEE, networkPassphrase: Networks.PUBLIC })
    .addOperation(new Contract(id).call(fn, ...args)).setTimeout(60).build()
  const sim = await s.simulateTransaction(tx)
  if (!rpc.Api.isSimulationError(sim)) return scValToNative(sim.result!.retval) as T
  throw /HostError/.test(sim.error) ? new Said(sim.error) : new Error(sim.error)
})

export interface LiveAsset {
  id: string; symbol: string
  /** In whole tokens. */
  supplied: number; borrowed: number; cash: number
  /** Percent. */
  lent: number; cap: number
  on: boolean
}
export interface LivePool {
  id: string; name: string; version: string; status: number
  assets: LiveAsset[]
  /** Percent of the insurance waiting to leave. */
  leaving: number
  /** What the insurance is worth in USDC. Null when Blend can't price it. */
  insurance: number | null
  badDebt: boolean
}

interface RawReserve {
  scalar: bigint
  config: { max_util: number; enabled: boolean }
  data: Record<'b_supply' | 'b_rate' | 'd_supply' | 'd_rate', bigint>
}

const symbols = new Map<string, Promise<string>>()
const symbolOf = (id: string) => {
  if (!symbols.has(id)) symbols.set(id, read<string>(id, 'symbol').then((s) => (s === 'native' ? 'XLM' : s), () => id.slice(0, 4)))
  return symbols.get(id)!
}

async function nameOf(id: string): Promise<string> {
  const { val } = await anyNode((s) => s.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance()))
  if (val.type !== 'contractData' || val.contractData.val.type !== 'scvContractInstance') return 'Unnamed pool'
  for (const { key, val: v } of val.contractData.val.instance.storage ?? []) if (scValToNative(key) === 'Name') return String(scValToNative(v))
  return 'Unnamed pool'
}

export async function checkPool(id: string): Promise<LivePool> {
  const made = await Promise.all(DEPLOYMENTS.map((d) => read<boolean>(d.factory, 'is_pool', [at(id)])))
  const home = DEPLOYMENTS[made.indexOf(true)]
  if (!home) throw new Error("That address isn't a pool made by Blend v2 or v2.1.")
  const [name, config, list, cover, owes] = await Promise.all([
    nameOf(id), read<{ status: number }>(id, 'get_config'), read<string[]>(id, 'get_reserve_list'),
    read<{ q4w_pct: bigint; usdc: bigint; blnd: bigint; token_spot_price: bigint; tokens: bigint }>(home.backstop, 'pool_data', [at(id)]),
    read<{ liabilities: object }>(id, 'get_positions', [at(home.backstop)]),
  ])
  const assets = await Promise.all(list.map(async (asset): Promise<LiveAsset> => {
    const [symbol, r] = await Promise.all([symbolOf(asset), read<RawReserve>(id, 'get_reserve', [at(asset)])])
    const whole = (shares: bigint, rate: bigint) => Number((shares * rate) / 10n ** 12n) / Number(r.scalar)
    const supplied = whole(r.data.b_supply, r.data.b_rate), borrowed = whole(r.data.d_supply, r.data.d_rate)
    return {
      id: asset, symbol, supplied, borrowed, cash: Math.max(0, supplied - borrowed),
      lent: supplied > 0 ? (borrowed / supplied) * 100 : 0, cap: r.config.max_util / 1e5, on: r.config.enabled,
    }
  }))
  assets.sort((a, b) => b.lent - a.lent)
  return {
    id, name, version: home.version, status: config.status, assets,
    leaving: Number(cover.q4w_pct) / 1e5,
    insurance: cover.token_spot_price > 0n ? Number((cover.tokens * cover.token_spot_price) / 10n ** 7n) / 1e7 : null,
    badDebt: Object.keys(owes.liabilities).length > 0,
  }
}

/** Addresses of the pools worth showing. */
export async function findPools(): Promise<string[]> {
  const featured = await Promise.all(DEPLOYMENTS.map((d) => read<string[]>(d.backstop, 'reward_zone').catch(() => [])))
  return [...new Set([...featured.flat(), ...KNOWN])]
}

export const STATUS = ['Active', 'Active', 'On ice', 'On ice', 'Frozen', 'Frozen', 'Being set up'] as const

export interface Check { ok: boolean | null; text: string; why: string }

/** The checks Lifeline's contract makes, run on a real pool. `null` means it can't be checked from here. */
export function checksFor(p: LivePool, a: LiveAsset): Check[] {
  return [
    { ok: p.status <= 1 && a.on, text: p.status <= 1 ? 'The pool is active' : `The pool is ${STATUS[p.status].toLowerCase()}`, why: 'Lifeline never adds money to a pool that Blend has stopped.' },
    { ok: a.cap <= TARGET, text: `Borrowing stops at ${a.cap}%`, why: `Above ${TARGET}%, new borrowers could take the money meant for people leaving.` },
    { ok: !p.badDebt, text: p.badDebt ? 'It has unpaid bad debt' : 'No unpaid bad debt', why: 'Bad debt means some of the savings are already gone.' },
    { ok: p.leaving < MAX_LEAVING, text: `${p.leaving.toFixed(1)}% of its insurance is leaving`, why: `At ${MAX_LEAVING}% or more, the people who know the pool best are getting out.` },
    { ok: p.assets.length <= MAX_ASSETS, text: `It lists ${p.assets.length} assets`, why: `Lifeline checks a price for each, so it accepts ${MAX_ASSETS} at most.` },
    { ok: null, text: 'A second price feed', why: 'The pool and Lifeline would agree on one when joining. Nobody has set one up yet.' },
  ]
}

/** What happens if `leaving` tokens are withdrawn at once. */
export function whatIf(a: LiveAsset, leaving: number) {
  const left = a.supplied - leaving
  const stuck = Math.max(0, leaving - a.cash)
  const lent = left > 0 ? (a.borrowed / left) * 100 : 100
  // Same sum as the contract: enough to bring the pool back to the target.
  const help = lent >= TRIGGER ? Math.max(0, a.borrowed / (TARGET / 100) - left) : 0
  return { lent: Math.min(100, lent), stuck, help }
}
