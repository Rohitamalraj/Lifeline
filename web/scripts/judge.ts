// Checks Lifeline's claims live on Stellar testnet. No keys, no setup.
import { EXPLORER } from '../src/chain.ts'
import { judge, TOTAL } from '../src/judge.ts'

const t0 = Date.now()
console.log('Running a bank run on Stellar testnet with new throwaway accounts.\n')
const all = await judge(
  (doing) => console.log(`      … ${doing}`),
  (r) => console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.claim}\n      ${r.found}${r.hash ? `\n      ${EXPLORER}/tx/${r.hash}` : ''}`),
)
const good = all.filter((r) => r.ok).length
console.log(`\n${good}/${TOTAL} checks passed in ${Math.round((Date.now() - t0) / 1000)} seconds`)
if (good !== TOTAL) process.exitCode = 1
