// The judge's check: one bank run on testnet, with every claim tested live.
// No UI code. `npm run judge` and the /judge page both run this file.
import { nativeToScVal, xdr } from '@stellar/stellar-sdk'
import * as b from './bank-run.ts'
import { addr, i128, patient, read, Refused, send, server } from './chain.ts'
import deployed from './deployed.json' with { type: 'json' }

export interface Result { ok: boolean; claim: string; found: string; hash?: string }
export const TOTAL = 13

const { stage, usdc, prices } = deployed
const ONE = b.ONE, WEEK = 7n * 86_400n
/** Blend's published pool code, version 2. See https://docs.blend.capital */
const BLEND = 'a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e'
const usd = (n: bigint) => '$' + (Number(n) / 1e7).toLocaleString('en-US', { maximumFractionDigits: 2 })

/** The contract's error number when it refuses. Anything else isn't a refusal, so it's thrown. */
async function refusal(work: Promise<unknown>) {
  try { await work } catch (e) { if (e instanceof Refused) return e.code; throw e }
  return 0
}

async function codeOf(id: string) {
  const { val } = await patient(() => server.getContractData(id, xdr.ScVal.scvLedgerKeyContractInstance()))
  if (val.type !== 'contractData' || val.contractData.val.type !== 'scvContractInstance') return ''
  const code = val.contractData.val.instance.executable
  return code.type === 'contractExecutableWasm' ? Buffer.from(code.wasmHash.toBytes()).toString('hex') : ''
}

export async function judge(say: (doing: string) => void, tell: (r: Result) => void): Promise<Result[]> {
  const all: Result[] = []
  const check = (ok: boolean, claim: string, found: string, hash?: string) => { const r = { ok, claim, found, hash }; all.push(r); tell(r) }

  const k = b.newKeys()
  const run = await b.setUp(stage, k, (i) => say(b.SETUP_STEPS[i] === b.SETUP_STEPS[4] ? 'Savers deposit, and the second pool opens to cover' : b.SETUP_STEPS[i]), true)
  const [bare, safe] = run.pools, life = run.lifeline
  const cover = (who: b.Person, amount: bigint) => send<{ amount: bigint }>(k[who], life, 'cover',
    [addr(k[who].publicKey()), addr(safe), i128(amount), nativeToScVal(WEEK, { type: 'u64' })])

  say('Checking what this runs on')
  // These don't depend on each other: reading the setup, Ben's pocket money, and Asha emptying the pool nobody covers.
  const pocket = send(k.ben, stage, 'pocket_money', [addr(k.ben.publicKey())])
  const early = b.withdraw(k.asha, bare, usdc, b.SAVINGS.asha)
  // Handled where they are awaited. Without this, a failure in between would end the script with no message.
  pocket.catch(() => {}); early.catch(() => {})
  const { xlm } = await read<{ xlm: string }>(stage, 'get_parts', [])
  const priceOf = (feed: string, kind: string, v: xdr.ScVal) => read<{ price: bigint; timestamp: bigint }>(feed, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(kind), v])])
  const source = await read<string>(prices, 'get_source', [])
  const [codes, ours, theirs] = await Promise.all([
    Promise.all(run.pools.map(codeOf)), priceOf(prices, 'Stellar', addr(xlm)), priceOf(source, 'Other', xdr.ScVal.scvSymbol('XLM')),
  ])
  check(codes.every((c) => c === BLEND), "Both pools run Blend's published code", `The code's fingerprint starts with ${codes[0].slice(0, 8)}`)
  const age = Date.now() / 1000 - Number(ours.timestamp)
  // Reflector can post a new price between the two reads.
  const same = Number(ours.price - theirs.price) / Number(theirs.price)
  check(age < 3600 && Math.abs(same) < 0.02, 'Prices come from Reflector', `XLM is $${(Number(ours.price) / 1e14).toFixed(4)}, ${Math.max(0, Math.round(age / 60))} minutes old`)

  say('Ben buys cover for himself')
  await pocket
  const bought = await cover('ben', 60_000n * ONE)
  const paid = 1_000n * ONE - (await b.look(stage, k)).wallet.ben
  const [cash, promised] = await Promise.all([read<bigint[]>(life, 'fund', []).then((f) => f[0]), read<bigint>(life, 'promised', [])])
  check(paid > 0n && bought.value.amount === 60_000n * ONE, "A saver can buy cover. The pool's owner does nothing", `$60,000 for a week cost ${usd(paid)}`, bought.hash)
  check(promised === 60_000n * ONE && promised <= cash, 'Every covered dollar is set aside in cash', `${usd(promised)} set aside, ${usd(cash)} in the fund`)

  say('The rush: Asha takes most of the cash out of both pools')
  await early
  const rush = await b.withdraw(k.asha, safe, usdc, b.SAVINGS.asha)
  const v = await b.look(stage, k)
  check(v.with.cash < 11_000n * ONE, 'A rush empties a pool', `${usd(v.with.cash)} is left of ${usd(v.with.supplied)} saved`, rush.hash)

  say('Three people try to withdraw $50,000')
  const want = 50_000n * ONE
  const [alone, bareCover, late] = await Promise.all([
    refusal(b.withdraw(k.ben, bare, usdc, want)), refusal(b.withdrawWithHelp(k.chen, run, want)), refusal(cover('chen', 1_000n * ONE)),
  ])
  check(alone === 1207, 'Without Lifeline, Ben is stuck', `Blend refused, error ${alone}`)
  check(bareCover === 17, "Chen didn't buy cover, so Chen gets none", `Lifeline refused, error ${bareCover}`)
  check(late === 12, "It's too late to buy cover once the rush is on", `Lifeline refused, error ${late}`)
  const out = await b.withdrawWithHelp(k.ben, run, want)
  const after = await b.look(stage, k)
  check(after.wallet.ben === 1_000n * ONE - paid + want && out.value > 0n, 'With cover, Ben gets all $50,000 from the empty pool', `Lifeline added ${usd(out.value)} in the same transaction`, out.hash)

  say("Attack: the pool's price of XLM is faked")
  const fake = await b.fakePrice(k.owner, stage, true)
  const tricked = await refusal(b.withdrawWithHelp(k.ben, run, 5_000n * ONE))
  check(tricked === 12, "A faked price doesn't match Reflector's, so Lifeline pays nothing", `Lifeline refused, error ${tricked}`, fake.hash)
  await b.fakePrice(k.owner, stage, false)
  const again = await b.withdrawWithHelp(k.ben, run, 5_000n * ONE)
  check(again.value > 0n, 'With the real price back, the cover works again', `Lifeline added ${usd(again.value)}`, again.hash)

  say('Borrowers repay, and Lifeline takes its money home')
  await b.repay(k.dev, safe, usdc, b.REPAY)
  const lent = out.value + again.value, home = await b.recover(k.owner, run)
  check(home.value >= lent, 'Lifeline gets its money back', `${usd(home.value)} home for ${usd(lent)} lent`, home.hash)
  const [end, left, mine] = await Promise.all([
    b.look(stage, k), read<bigint>(life, 'promised', []),
    read<{ amount: bigint } | null>(life, 'get_cover', [addr(k.ben.publicKey()), addr(safe)]),
  ])
  check(end.out === 0n && left === 60_000n * ONE - lent && mine?.amount === left, 'The books add up', `${usd(left)} of Ben's cover is left, and still set aside`)
  return all
}
