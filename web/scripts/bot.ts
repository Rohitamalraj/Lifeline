// The rescue bot. It watches every pool Lifeline covers and does the jobs that
// anyone may do: call for help, bring money home, and clear what has run out.
// It has no special rights, so anyone can run one, and several can run at once.
//
//   npm run bot             keep watching
//   npm run bot -- --once   one round, then stop
//   npm run bot -- --dry    say what it would do, and do nothing
//
// Optional: TELEGRAM_TOKEN and TELEGRAM_CHAT to get messages, and BOT_SECRET
// for an account of your own. Without it, the bot makes a throwaway one.
import { Keypair, StrKey } from '@stellar/stellar-sdk'
import { EXPLORER, fromKey, Refused } from '../src/chain.ts'
import * as m from '../src/market.ts'

const { ONE } = m, once = process.argv.includes('--once'), dry = process.argv.includes('--dry')
const { TELEGRAM_TOKEN: token, TELEGRAM_CHAT: chat, BOT_SECRET: secret } = process.env
if (secret && !StrKey.isValidEd25519SecretSeed(secret)) throw new Error("BOT_SECRET isn't a Stellar secret key.")
const me = fromKey(secret ? Keypair.fromSecret(secret) : Keypair.random())
/** The contract's reasons for not helping, by number. 1 is a pool that's waiting or leaving, which isn't trouble. */
const WHY = ['', '', 'its fees ran out', 'a repayment is overdue', 'the pool is stopped', 'its borrowing cap is too high', 'it has bad debt', 'its insurers are leaving', 'its prices look wrong']
const usd = (n: bigint) => '$' + (Number(n) / 1e7).toLocaleString('en-US', { maximumFractionDigits: 2 })
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function tell(text: string, hash?: string) {
  const line = hash ? `${text}\n${EXPLORER}/tx/${hash}` : text
  console.log(`${new Date().toISOString().slice(11, 19)}  ${line.replace('\n', '\n          ')}`)
  if (!token || !chat) return
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(10_000),
      body: JSON.stringify({ chat_id: chat, text: line, link_preview_options: { is_disabled: true } }),
    })
    if (!r.ok) console.warn(`          Telegram refused the message (${r.status}).`)
  } catch { console.warn("          Telegram didn't answer.") } // Never print the error: it can hold the token.
}

type Job = { what: string; go(): Promise<{ hash: string; text: string }> }

/** What needs doing right now. Same tests as the contract, so little is tried in vain. */
async function jobs(v: m.Market): Promise<Job[]> {
  const out: Job[] = []
  for (const p of v.pools) {
    const k = p.member
    if (!k) continue
    const ended = k.stage === m.STOPPED || (k.ends_at > 0n && v.time >= Number(k.ends_at))
    if (k.stage === m.JOINED && m.needsHelp(p, 0n) && v.fund.cash > v.promised) out.push({
      what: `${p.name} is ${p.lent.toFixed(1)}% lent out. Calling for help`,
      go: async () => { const r = await m.help(me, p.id); return { hash: r.hash, text: `Lifeline added ${usd(r.value)} to ${p.name}.` } },
    })
    // What the pool can spare and still be at its target.
    const spare = p.supplied - (p.borrowed * ONE) / k.terms.target_pct
    if (k.principal > 0n && spare > ONE) out.push({
      what: `${p.name} can pay Lifeline back`,
      go: async () => { const r = await m.recover(me, p.id); return { hash: r.hash, text: `${usd(r.value)} came home from ${p.name}.` } },
    })
    else if (k.principal > 0n && k.pledge > 0n && v.time > Number(k.due)) out.push({
      what: `${p.name} is late`,
      go: async () => { const r = await m.takePledge(me, p.id); return { hash: r.hash, text: `${p.name}'s safety deposit repaid ${usd(r.value)}.` } },
    })
    if (!ended && k.until !== null && v.time >= k.until) out.push({
      what: `${p.name}'s membership ran out`,
      go: async () => ({ hash: (await m.close(me, p.id)).hash, text: `${p.name}'s membership has ended.` }),
    })
    if (ended && k.stage === m.OPEN && !k.principal && !k.promised) out.push({
      what: `${p.name} is done`,
      go: async () => ({ hash: (await m.leave(me, p.id)).hash, text: `${p.name} left, which frees a place.` }),
    })
  }
  for (const c of await m.coverRunOut(v)) out.push({
    what: 'Some cover has run out',
    go: async () => ({ hash: (await m.endCover(me, c.pool, c.who)).hash, text: `Cover for ${c.who.slice(0, 4)}…${c.who.slice(-4)} ran out. ${usd(c.amount)} is free again.` }),
  })
  return out
}

if (!dry) await m.wake(me.publicKey())
await tell(`Watching Lifeline on testnet${dry ? ', without doing anything' : ` as ${me.publicKey()}`}.`)
const seen = new Map<string, number>()
for (;;) {
  try {
    const v = await m.look(null), list = await jobs(v)
    // Only say a pool is in trouble when that changes.
    for (const p of v.pools) if (p.member) {
      const why = p.member.health > 1 ? p.member.health : 0
      if (why !== (seen.get(p.id) ?? 0)) await tell(why ? `Lifeline can't help ${p.name} right now: ${WHY[why]}.` : `Lifeline can help ${p.name} again.`)
      seen.set(p.id, why)
    }
    for (const j of list) {
      if (dry) { await tell(`Would act: ${j.what}.`); continue }
      try { const r = await j.go(); await tell(r.text, r.hash) } catch (e) {
        // Someone else got there first, or a rule said no. Look again next round.
        console.warn(`          ${j.what}: ${e instanceof Refused ? `refused (${e.code})` : m.explain(e)}`)
      }
    }
    if (once) { if (!list.length) await tell('Nothing needs doing.'); break }
  } catch (e) {
    if (once) throw e
    console.warn('          Testnet is busy. Trying again soon.')
  }
  await wait(20_000)
}
