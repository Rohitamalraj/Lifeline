// Uses every action in the app on testnet, through the same code, and checks the results.
import { Keypair } from '@stellar/stellar-sdk'
import { fromKey, Refused } from '../src/chain.ts'
import * as m from '../src/market.ts'

const { ONE } = m
const t0 = Date.now()
const say = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(0).padStart(4)}s  ${s}`)
function check(ok: boolean, what: string) { if (!ok) throw new Error(`Check failed: ${what}`) }
async function refused(work: Promise<unknown>, code: number, what: string) {
  try { await work } catch (e) { if (e instanceof Refused && e.code === code) return; throw e }
  throw new Error(`Should have been refused: ${what}`)
}
const usd = (n: bigint) => '$' + (Number(n) / 1e7).toLocaleString('en-US', { maximumFractionDigits: 2 })
const near = (a: bigint, b: bigint) => a - b < ONE && b - a < ONE
const poolIn = (v: m.Market, id: string) => v.pools.find((p) => p.id === id)!

const [ann, sam] = [0, 0].map(() => fromKey(Keypair.random()))
await Promise.all([ann, sam].map(async (w) => { await m.wake(w.publicKey()); await m.faucet(w) }))
let v = await m.look(ann.publicKey())
check(v.me.usdc === 25_000n * ONE, 'the faucet pays $25,000')
say('Two new people with test money')

/** Someone in a member pool: save, get stuck, get out with help, and tidy up. */
async function saver() {
  const pool = v.pools.find((p) => p.member?.stage === m.JOINED && p.member.health === 0)
  if (!pool) { say('SKIPPED withdrawing with help: no member pool is active yet'); return false }
  const see = async () => { v = await m.look(ann.publicKey()); return poolIn(v, pool.id) }
  await m.save(ann, pool, 10_000n * ONE)
  let p = await see()
  check(near(p.mine.savings, 10_000n * ONE), 'savings show up')
  await m.rush(ann, pool.id)
  p = await see()
  check(p.lent > 98.5, 'the rush empties the pool')
  check(m.needsHelp(p, p.mine.savings), 'this withdrawal needs help')
  const out = await m.withdraw(ann, p, p.mine.savings)
  check(out.added > 0n, 'Lifeline added money')
  p = await see()
  check(p.mine.savings === 0n && near(v.me.usdc, 25_000n * ONE), 'paid in full, no dust left')
  check(p.member!.principal > 0n, "Lifeline's money is in the pool")
  say(`${p.name}: paid in full with ${usd(out.added)} from Lifeline`)
  await m.calm(ann, pool.id)
  await m.recover(ann, pool.id)
  p = await see()
  check(p.member!.principal === 0n && p.member!.health === 0, 'money home, ready to help again')
  say(`${p.name}: savers came back and Lifeline got its money home`)
  return true
}

/** Two savers in a pool whose owner did nothing. One of them buys cover. */
async function ownCover() {
  const [ben, amy] = [0, 0].map(() => fromKey(Keypair.random()))
  await Promise.all([ben, amy].map(async (w) => { await m.wake(w.publicKey()); await m.faucet(w) }))
  let s = await m.look(ben.publicKey())
  const id = s.pools.find((p) => p.member?.stage === m.OPEN)!.id
  const see = async () => { s = await m.look(ben.publicKey()); return poolIn(s, id) }
  let p = poolIn(s, id)
  if (p.lent > 86) { await m.calm(ben, id); p = await see() }
  await Promise.all([ben, amy].map((w) => m.save(w, p, 10_000n * ONE)))
  p = await see()
  const promised = p.member!.promised, price = m.coverPrice(p, 10_000n * ONE, 1)
  check(m.coverRoom(s, p) >= 10_000n * ONE, 'there is room for more cover')
  await m.buyCover(ben, id, 10_000n * ONE, 1)
  p = await see()
  check(s.me.usdc === 15_000n * ONE - price, 'cover costs what the app says')
  check(p.mine.cover?.amount === 10_000n * ONE && p.member!.promised >= promised + 10_000n * ONE && s.promised <= s.fund.cash, 'the cash is set aside')
  await refused(m.buyCover(ben, id, 5_000n * ONE, 1), 16, 'buying a second, different cover')
  await refused(m.help(ben, id), 7, 'using savers\' cover for the whole pool')
  say(`${p.name}: cover for $10,000 bought for ${usd(price)}`)
  while (!m.coverOn((p = await see()).mine.cover, s.time)) await new Promise((r) => setTimeout(r, 4000))
  await m.rush(ben, id)
  p = await see()
  check(m.needsHelp(p, p.mine.savings), 'this withdrawal needs the cover')
  await refused(m.withdraw(amy, { ...p, mine: { ...p.mine } }, 10_000n * ONE), 17, 'withdrawing without cover from an empty pool')
  const out = await m.withdraw(ben, p, p.mine.savings)
  p = await see()
  check(out.added > 0n && p.mine.savings === 0n && near(s.me.usdc, 25_000n * ONE - price), 'paid in full')
  say(`${p.name}: the saver with cover got everything, with ${usd(out.added)} from Lifeline. The one without was refused`)
  await m.calm(ben, id)
  const before = p.member!.principal
  await m.recover(ben, id)
  p = await see()
  check(p.member!.principal < before, "Lifeline's money came home")
  if (p.mine.cover) await m.endCover(ben, id)
  check((await see()).mine.cover === null, 'cover given up')
}

/** Someone who runs a pool: open it, join, pay fees, freeze, reopen, give notice. */
async function owner() {
  const { value: id } = await m.createPool(sam, 'Check ' + Date.now() % 100000)
  await m.openPool(sam, id)
  let s = await m.look(sam.publicKey())
  check(Math.abs(poolIn(s, id).lent - 85) < 0.1, 'the new pool opens at 85% lent out')
  await refused(m.apply(ann, id, 50_000n * ONE), 103, 'applying for a pool you do not own')
  const terms = (await m.apply(sam, id, 50_000n * ONE)).value
  await m.join(sam, id, terms, 500n * ONE)
  s = await m.look(sam.publicKey())
  let p = poolIn(s, id)
  check(p.member?.stage === 1 && p.member.pledge === 5_000n * ONE, 'joined, with the safety deposit locked')
  check(p.member!.until !== null, 'the membership has an end')
  say(`${p.name}: opened, applied and joined`)
  await m.addFees(sam, id, 100n * ONE)
  await m.freeze(sam, id, true)
  check(poolIn(await m.look(null), id).status === 4, 'frozen')
  await m.freeze(sam, id, false)
  check(poolIn(await m.look(null), id).status <= 1, 'open again')
  await refused(m.close(ann, id), 109, 'closing a membership early')
  await m.stop(sam, id)
  p = poolIn(await m.look(sam.publicKey()), id)
  check(p.member!.ends_at > 0n && p.member!.fees === 600n * ONE, 'notice given, fees topped up')
  await refused(m.leave(sam, id), 7, 'leaving before the notice ends')
  say(`${p.name}: fees, freeze, reopen and notice all work`)
}

async function borrower(w: typeof ann) {
  let s = await m.look(w.publicKey())
  const id = s.pools[2].id
  const before = s.me.usdc
  await m.borrow(w, s, s.pools[2], 1_000n * ONE)
  s = await m.look(w.publicKey())
  check(near(s.me.usdc, before + 1_000n * ONE) && s.me.xlm < 250_000n * ONE, 'borrowed against test XLM')
  const p = poolIn(s, id)
  await m.repay(w, p, p.mine.debt, s.me.usdc)
  s = await m.look(w.publicKey())
  check(poolIn(s, id).mine.debt === 0n && near(s.me.xlm, 250_000n * ONE), 'repaid, collateral back')
  say('Borrowed and repaid, and the collateral came back')
}

async function fund(w: typeof ann) {
  let s = await m.look(w.publicKey())
  await m.deposit(w, s, 5_000n * ONE)
  s = await m.look(w.publicKey())
  check(near(s.me.worth, 5_000n * ONE), 'fund deposit shows its worth')
  await m.requestExit(w, s.me.shares)
  s = await m.look(w.publicKey())
  check(m.exitStage(s, s.time).stage === 'waiting', 'notice is running')
  await refused(m.redeem(w, s, s.me.shares), 8, 'leaving the fund before the notice ends')
  if (process.argv.includes('--wait')) {
    say(`Waiting ${s.notice / 60} minutes to leave the fund`)
    while ((s = await m.look(w.publicKey())), m.exitStage(s, s.time).stage === 'waiting') await new Promise((r) => setTimeout(r, 5000))
    await m.redeem(w, s, s.me.shares)
    s = await m.look(w.publicKey())
    check(s.me.shares === 0n && s.me.exit === null, 'left the fund')
  }
  say('Joined the emergency fund and gave notice' + (process.argv.includes('--wait') ? ', then left with the money' : ''))
}

/** Earlier runs leave pools behind. Free their places once their notice is over. */
async function tidy() {
  const s = await m.look(null)
  for (const p of s.pools) {
    const k = p.member
    if (k && p.name.startsWith('Check ') && k.ends_at && s.time > Number(k.ends_at) && !k.principal) await m.leave(ann, p.id)
  }
}

// One person's steps run in order. Different people run side by side.
await tidy()
let full = false
const all = await Promise.allSettled([
  (async () => { full = await saver(); await fund(ann) })(),
  (async () => { await owner(); await borrower(sam) })(),
  ownCover(),
])
for (const r of all) if (r.status === 'rejected') throw r.reason
const seen = await m.activity()
check(seen.some((e) => e.kind === 'deposited') && seen.every((e) => e.hash), 'the activity list shows what happened')
say(full ? 'All checks passed.' : 'Passed, but help was SKIPPED. Run again once a pool is active.')
