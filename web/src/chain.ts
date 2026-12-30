// Small helpers around the Stellar SDK: send a contract call, or read one.
import {
  Account, Address, BASE_FEE, Contract, Keypair, Networks, Transaction, TransactionBuilder,
  nativeToScVal, rpc, scValToNative, xdr,
} from '@stellar/stellar-sdk'

export const RPC_URL = 'https://soroban-testnet.stellar.org'
export const EXPLORER = 'https://stellar.expert/explorer/testnet'
export const server = new rpc.Server(RPC_URL)

export const addr = (a: string) => new Address(a).toScVal()
export const i128 = (n: bigint) => nativeToScVal(n, { type: 'i128' })
export const bool = (b: boolean) => nativeToScVal(b)
export const list = (v: xdr.ScVal[]) => nativeToScVal(v)

/** The network refused the call. `code` is the contract's own error number. */
export class Refused extends Error {
  code: number | null
  constructor(detail: string) {
    super(detail)
    const m = detail.match(/Error\(Contract, #(\d+)\)/)
    this.code = m ? Number(m[1]) : null
  }
}

/** It got into a ledger and failed there, so nothing moved. Usually someone else changed the same thing first. */
export class Failed extends Error {}

/** Anyone who can sign: a wallet extension, or a key made in the browser. */
export interface Signer { publicKey(): string; signXdr(xdr: string): Promise<string> }

export const fromKey = (k: Keypair): Signer => ({
  publicKey: () => k.publicKey(),
  async signXdr(xdr) {
    const tx = TransactionBuilder.fromXDR(xdr, Networks.TESTNET)
    tx.sign(k)
    return tx.toXDR()
  },
})

export interface Sent<T> { hash: string; value: T }

function build(source: Account, ops: xdr.Operation[]) {
  const b = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  for (const op of ops) b.addOperation(op)
  return b.setTimeout(60).build()
}

const callOp = (id: string, fn: string, args: xdr.ScVal[]) => new Contract(id).call(fn, ...args)

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The public node is sometimes too busy. Only wrap requests that send nothing. */
export async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await ask() } catch (e) {
      if (i === 6) throw e
      await wait(i * 1000)
    }
  }
}

/** Give a new address test lumens. Safe to repeat: an address is only funded once. */
export const fund = (address: string) => patient(async () => {
  try { await server.fundAddress(address) } catch (e) {
    // The answer may have been lost after it worked.
    try { await server.getAccount(address) } catch { throw e }
  }
})

/** Simulate, treating "the node is busy" as a reason to retry and not as a refusal. */
const simulate = (tx: Transaction) => patient(async () => {
  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim) && /queue full|retry later/i.test(sim.error)) throw new Error(sim.error)
  return sim
})

/** Sign and send, then wait until it is in a ledger. Contract calls are simulated first. */
async function submit<T>(who: Keypair | Signer, ops: xdr.Operation[], isCall: boolean): Promise<Sent<T>> {
  const tx = build(await patient(() => server.getAccount(who.publicKey())), ops)
  let ready = tx
  if (isCall) {
    const sim = await simulate(tx)
    if (rpc.Api.isSimulationError(sim)) throw new Refused(sim.error)
    ready = rpc.assembleTransaction(tx, sim).build()
  }
  if ('signXdr' in who) ready = TransactionBuilder.fromXDR(await who.signXdr(ready.toXDR()), Networks.TESTNET) as Transaction
  else ready.sign(who)
  // Sending the same signed transaction again is safe: it can only land once.
  let lost = false
  const push = () => patient(async () => { try { return await server.sendTransaction(ready) } catch (e) { lost = true; throw e } })
  let sent = await push()
  for (let i = 1; sent.status === 'TRY_AGAIN_LATER' && i < 6; i++) {
    await wait(i * 1500)
    sent = await push()
  }
  // If an answer got lost, the first try may have landed, which makes the second look wrong. Look it up instead.
  if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE' && !lost) {
    throw new Error(`The network didn't accept the transaction (${sent.status}).`)
  }
  const done = await patient(() => server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 700 }))
  if (done.status === rpc.Api.GetTransactionStatus.FAILED) throw new Failed(`Transaction ${sent.hash} failed.`)
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${sent.hash} ended as ${done.status}.`)
  }
  return { hash: sent.hash, value: (done.returnValue ? scValToNative(done.returnValue) : null) as T }
}

/** Call a contract. A failed transaction moved nothing, so it's safe to build a fresh one and try again. */
export async function send<T>(who: Keypair | Signer, id: string, fn: string, args: xdr.ScVal[]): Promise<Sent<T>> {
  for (let i = 1; ; i++) {
    try { return await submit<T>(who, [callOp(id, fn, args)], true) } catch (e) {
      if (!(e instanceof Failed) || i === 7) throw e
      // Spread people out over several ledgers, or they collide again.
      await wait(Math.random() * 3000 * Math.min(i, 4))
    }
  }
}

/** Ordinary (non-contract) operations, all in one transaction. */
export const sendClassic = (who: Keypair, ops: xdr.Operation[]) => submit<null>(who, ops, false)

/** Read-only call. Nothing is sent, so nobody signs. */
export async function read<T>(id: string, fn: string, args: xdr.ScVal[]): Promise<T> {
  const nobody = new Account(Keypair.random().publicKey(), '0')
  const sim = await simulate(build(nobody, [callOp(id, fn, args)]))
  if (rpc.Api.isSimulationError(sim)) throw new Refused(sim.error)
  return scValToNative(sim.result!.retval) as T
}
