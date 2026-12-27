// Plays the whole bank run on testnet with the website's own code and checks
// every step. Needs no keys: it makes throwaway accounts.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import * as b from '../src/bank-run.ts'
import { Refused, read } from '../src/chain.ts'

const { stage } = JSON.parse(readFileSync(new URL('../src/deployed.json', import.meta.url), 'utf8'))
const t0 = Date.now()
const say = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(5)}s  ${s}`)
const usd = (n: bigint) => (Number(n) / 1e7).toLocaleString('en-US', { maximumFractionDigits: 2 })
const refusal = async (p: Promise<unknown>) => {
  try { await p } catch (e) { if (e instanceof Refused) return e.code; throw e }
  assert.fail('this should have been refused')
}

const k = b.newKeys()
const { usdc } = await read<{ usdc: string }>(stage, 'get_parts', [])
const run = await b.setUp(stage, k, (i) => say(b.SETUP_STEPS[i]))
const [bare, safe] = run.pools
let v = await b.look(stage, k)
assert.ok(Math.abs(v.with.lent - 90) < 0.1 && Math.abs(v.without.lent - 90) < 0.1)
say('ready')

await b.withdraw(k.asha, bare, usdc, b.SAVINGS.asha)
await b.withdraw(k.asha, safe, usdc, b.SAVINGS.asha)
v = await b.look(stage, k)
assert.equal(v.wallet.asha, 2n * b.SAVINGS.asha)
say(`Asha paid twice. Pools are ${v.with.lent}% lent out`)

const code = await refusal(b.withdraw(k.ben, bare, usdc, b.SAVINGS.ben))
say(`Ben refused without Lifeline (error ${code})`)
const helped = await b.withdrawWithHelp(k.ben, run, b.SAVINGS.ben)
v = await b.look(stage, k)
assert.equal(v.wallet.ben, b.SAVINGS.ben)
assert.ok(helped.value > 170_000n * b.ONE && v.out === helped.value)
assert.ok(Math.abs(v.with.lent - 92) < 0.1)
say(`Ben paid with Lifeline, which added ${usd(helped.value)}  tx ${helped.hash}`)

await b.fakePrice(k.owner, stage, true)
v = await b.look(stage, k)
assert.equal(v.health, 8)
assert.equal(await refusal(b.withdrawWithHelp(k.chen, run, b.CHEN_TRIES)), 12)
await b.fakePrice(k.owner, stage, false)
assert.equal((await b.look(stage, k)).health, 0)
say('Faked price: Lifeline refused, then recovered when the price was fixed')

await b.repay(k.dev, safe, usdc, b.REPAY)
const back = await b.recover(k.owner, run)
v = await b.look(stage, k)
assert.equal(v.out, 0n)
assert.ok(back.value >= helped.value)
say(`Money home: ${usd(back.value)} back for ${usd(helped.value)}  tx ${back.hash}`)
console.log('All checks passed.')
