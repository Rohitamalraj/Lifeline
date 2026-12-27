'use client'
// Turns the bank run into steps a page can show. No layout in here.
import { useEffect, useRef, useState } from 'react'
import { Keypair } from '@stellar/stellar-sdk'
import * as b from './bank-run.ts'
import { Refused } from './chain.ts'
import deployed from './deployed.json'

const { stage, usdc } = deployed
export type Step = 'idle' | 'setup' | 'asha' | 'ben' | 'attack' | 'chen' | 'fix' | 'repay' | 'recover' | 'done'
export interface Tx { text: string; hash: string | null }
export interface Status { text: string; tone: 'plain' | 'paid' | 'refused' }
interface Saved { keys: Record<keyof b.Keys, string>; run: b.Run; step: Step; log: Tx[]; helped: string }

const STORE = 'lifeline-run'
const calm: Status = { text: '90% lent out', tone: 'plain' }

export const usd = (n: bigint) => '$' + ((n + 5_000_000n) / b.ONE).toLocaleString('en-US')
const cents = (n: bigint) =>
  '$' + (Number(n) / 1e7).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function load(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORE) ?? 'null')
    return s && s.stage === stage ? s : null
  } catch { return null }
}

export function useBankRun() {
  const [step, setStep] = useState<Step>('idle')
  const [setup, setSetup] = useState(0)
  const [busy, setBusy] = useState('')
  const [problem, setProblem] = useState('')
  const [view, setView] = useState<b.View | null>(null)
  const [log, setLog] = useState<Tx[]>([])
  const [left, setLeft] = useState<Status>(calm)
  const [right, setRight] = useState<Status>(calm)
  const [helped, setHelped] = useState(0n)
  const [run, setRun] = useState<b.Run | null>(null)
  const keys = useRef<b.Keys | null>(null)

  // Pick up an unfinished run after a page reload.
  useEffect(() => {
    const s = load()
    if (!s) return
    keys.current = Object.fromEntries(
      Object.entries(s.keys).map(([n, k]) => [n, Keypair.fromSecret(k)])) as unknown as b.Keys
    setRun(s.run); setStep(s.step); setLog(s.log); setHelped(BigInt(s.helped))
    const again: Status = { text: 'Picked up where you left off', tone: 'plain' }
    setLeft(again); setRight(again)
  }, [])

  const live = step !== 'idle' && step !== 'setup'

  // These keys only ever hold play money on testnet.
  useEffect(() => {
    if (!keys.current || !run || !live) return
    const secret = Object.fromEntries(Object.entries(keys.current).map(([n, k]) => [n, k.secret()]))
    localStorage.setItem(STORE, JSON.stringify({ stage, keys: secret, run, step, log, helped: String(helped) }))
  }, [live, step, log, helped, run])

  const refresh = async () => { if (keys.current) setView(await b.look(stage, keys.current)) }

  useEffect(() => {
    if (!live) return
    const tick = () => { if (!document.hidden) refresh().catch(() => {}) }
    tick()
    const t = setInterval(tick, 6000)
    return () => clearInterval(t)
  }, [live])

  const note = (text: string, hash: string | null) => setLog((l) => [...l, { text, hash }])

  async function act(label: string, next: Step, work: (k: b.Keys, r: b.Run) => Promise<void>) {
    setBusy(label); setProblem('')
    try {
      await work(keys.current!, run!)
      await refresh()
      setStep(next)
    } catch (e) {
      console.error(e)
      setProblem(e instanceof Refused
        ? 'The network refused that step. Nothing moved. Please try again.'
        : "Testnet didn't answer in time. Please try that step again.")
    } finally { setBusy('') }
  }

  async function start() {
    if (step === 'setup' || busy) return
    localStorage.removeItem(STORE)
    keys.current = b.newKeys()
    setRun(null); setLog([]); setView(null); setHelped(0n); setLeft(calm); setRight(calm)
    setProblem(''); setSetup(0); setStep('setup')
    try {
      setRun(await b.setUp(stage, keys.current, setSetup))
      await refresh()
      setStep('asha')
    } catch (e) {
      console.error(e)
      setProblem("Testnet didn't finish the setup. Please start again.")
      setStep('idle')
    }
  }

  const asha = () => act('Asha is withdrawing from both pools', 'ben', async (k, r) => {
    // Skip a pool that already paid, in case the last try stopped halfway.
    const had = (await b.look(stage, k)).wallet.asha
    if (had < b.SAVINGS.asha) {
      const one = await b.withdraw(k.asha, r.pools[0], usdc, b.SAVINGS.asha)
      note('Asha takes out $90,000, no Lifeline', one.hash)
    }
    setLeft({ text: 'Asha got the full $90,000', tone: 'paid' })
    if (had < 2n * b.SAVINGS.asha) {
      const two = await b.withdraw(k.asha, r.pools[1], usdc, b.SAVINGS.asha)
      note('Asha takes out $90,000, with Lifeline', two.hash)
    }
    setRight({ text: 'Asha got the full $90,000', tone: 'paid' })
  })

  const ben = () => act('Ben is trying both pools', 'attack', async (k, r) => {
    try {
      const paid = await b.withdraw(k.ben, r.pools[0], usdc, b.SAVINGS.ben)
      // Never pretend: if Blend pays Ben here, say so.
      note('Ben takes out $110,000, no Lifeline', paid.hash)
      setLeft({ text: 'Ben was paid here too', tone: 'paid' })
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      setLeft({ text: 'Refused. Ben is stuck', tone: 'refused' })
      note(`Ben is refused by the pool without Lifeline (error ${e.code ?? 'unknown'})`, null)
    }
    const done = await b.withdrawWithHelp(k.ben, r, b.SAVINGS.ben)
    setHelped(done.value)
    note(`Lifeline adds ${usd(done.value)} and Ben takes out $110,000, in one transaction`, done.hash)
    setRight({ text: 'Ben is paid in full', tone: 'paid' })
  })

  const attack = () => act('Faking the price of XLM', 'chen', async (k) => {
    const t = await b.fakePrice(k.owner, stage, true)
    note("The pool's price feed now says XLM is worth 100 times more", t.hash)
    setRight({ text: 'The price of XLM is fake', tone: 'refused' })
  })

  const chen = () => act('Chen is asking for help', 'fix', async (k, r) => {
    try {
      const t = await b.withdrawWithHelp(k.chen, r, b.CHEN_TRIES)
      note('Chen takes out $100,000', t.hash)
      setRight({ text: 'Lifeline paid. It should have refused', tone: 'refused' })
    } catch (e) {
      if (!(e instanceof Refused)) throw e
      note(`Lifeline refuses to add money (error ${e.code ?? 'unknown'})`, null)
      setRight({ text: 'Refused. Prices disagree', tone: 'refused' })
    }
  })

  const fix = () => act('Correcting the price', 'repay', async (k) => {
    const t = await b.fakePrice(k.owner, stage, false)
    note('The price is corrected', t.hash)
    setRight({ text: 'Prices agree again', tone: 'plain' })
  })

  const repay = () => act('Dev is repaying', 'recover', async (k, r) => {
    const t = await b.repay(k.dev, r.pools[1], usdc, b.REPAY)
    note('Dev repays $300,000', t.hash)
    setRight({ text: 'Dev repaid $300,000', tone: 'plain' })
  })

  const recover = () => act('Bringing the money home', 'done', async (k, r) => {
    const t = await b.recover(k.owner, r)
    note(`Lifeline put in ${cents(helped)} and gets back ${cents(t.value)}`, t.hash)
    setRight({ text: `Lifeline got back ${cents(t.value)}`, tone: 'paid' })
  })

  const actions: Record<Exclude<Step, 'setup'>, { say: string; button: string; go: () => void }> = {
    idle: { say: 'Builds your own two pools on Stellar testnet. No wallet needed. Takes about a minute.', button: 'Start a bank run', go: start },
    asha: { say: 'Bad news spreads. Asha wants $90,000 out of both pools.', button: 'Withdraw for Asha', go: asha },
    ben: { say: 'About $10,000 is left in each pool. Ben wants $110,000.', button: 'Withdraw for Ben', go: ben },
    attack: { say: 'Now try to trick Lifeline. Fake the price of XLM, as in the attack on a Stellar pool in February.', button: 'Fake the price', go: attack },
    chen: { say: "Chen asks for $100,000, which would need Lifeline's money.", button: 'Withdraw for Chen', go: chen },
    fix: { say: 'No money moved. Put the real price back.', button: 'Correct the price', go: fix },
    repay: { say: 'Weeks later in real life, borrowers repay. Dev pays back $300,000.', button: 'Repay for Dev', go: repay },
    recover: { say: 'The pool has cash to spare, so anyone can send Lifeline its money back.', button: 'Bring the money home', go: recover },
    done: { say: 'The fund is whole again and ready for the next run.', button: 'Run it again', go: start },
  }

  return { step, setup, busy, problem, view, log, left, right, run, start, action: step === 'setup' ? null : actions[step] }
}
export type BankRun = ReturnType<typeof useBankRun>
