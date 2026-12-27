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

export interface Sent<T> { hash: string; value: T }

function build(source: Account, ops: xdr.Operation[]) {
  const b = new TransactionBuilder(source, { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  for (const op of ops) b.addOperation(op)
  return b.setTimeout(60).build()
}

const callOp = (id: string, fn: string, args: xdr.ScVal[]) => new Contract(id).call(fn, ...args)

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** The public node is sometimes too busy. Only wrap requests that send nothing. */
async function patient<T>(ask: () => Promise<T>): Promise<T> {
  for (let i = 1; ; i++) {
    try { return await ask() } catch (e) {
      if (i === 6) throw e
      await wait(i * 1000)
    }
  }
}

/** Simulate, treating "the node is busy" as a reason to retry and not as a refusal. */
const simulate = (tx: Transaction) => patient(async () => {
  const sim = await server.simulateTransaction(tx)
  if (rpc.Api.isSimulationError(sim) && /queue full|retry later/i.test(sim.error)) throw new Error(sim.error)
  return sim
})

/** Sign and send, then wait until it is in a ledger. Contract calls are simulated first. */
async function submit<T>(who: Keypair, ops: xdr.Operation[], isCall: boolean): Promise<Sent<T>> {
  const tx = build(await patient(() => server.getAccount(who.publicKey())), ops)
  let ready = tx
  if (isCall) {
    const sim = await simulate(tx)
    if (rpc.Api.isSimulationError(sim)) throw new Refused(sim.error)
    ready = rpc.assembleTransaction(tx, sim).build()
  }
  ready.sign(who)
  let sent = await server.sendTransaction(ready)
  // Sending the same signed transaction again is safe: it can only land once.
  for (let i = 1; sent.status === 'TRY_AGAIN_LATER' && i < 6; i++) {
    await wait(i * 1500)
    sent = await server.sendTransaction(ready)
  }
  if (sent.status !== 'PENDING' && sent.status !== 'DUPLICATE') {
    throw new Error(`The network didn't accept the transaction (${sent.status}).`)
  }
  const done = await server.pollTransaction(sent.hash, { attempts: 60, sleepStrategy: () => 700 })
  if (done.status !== rpc.Api.GetTransactionStatus.SUCCESS) {
    throw new Error(`Transaction ${sent.hash} ended as ${done.status}.`)
  }
  return { hash: sent.hash, value: (done.returnValue ? scValToNative(done.returnValue) : null) as T }
}

export const send = <T>(who: Keypair, id: string, fn: string, args: xdr.ScVal[]) =>
  submit<T>(who, [callOp(id, fn, args)], true)

/** Ordinary (non-contract) operations, all in one transaction. */
export const sendClassic = (who: Keypair, ops: xdr.Operation[]) => submit<null>(who, ops, false)

/** Read-only call. Nothing is sent, so nobody signs. */
export async function read<T>(id: string, fn: string, args: xdr.ScVal[]): Promise<T> {
  const nobody = new Account(Keypair.random().publicKey(), '0')
  const sim = await simulate(build(nobody, [callOp(id, fn, args)]))
  if (rpc.Api.isSimulationError(sim)) throw new Refused(sim.error)
  return scValToNative(sim.result!.retval) as T
}
