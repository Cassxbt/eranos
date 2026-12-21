/**
 * Signs a frozen intent with Keplr and broadcasts it. Loaded only by the local signing build.
 *
 * Before the wallet prompt it re-reads the network, the account, the payer's spendable balance and,
 * for personal actions, that the payer is still the active controller of the ME ID. The review must
 * still be current at every step (`current`). After the prompt the returned document must equal an
 * independent copy of what was reviewed. The transaction hash is computed locally and recorded before
 * the broadcast, so a lost response is reported as unknown with a hash to check, never as "not sent".
 */
import { fromBase64, toBase64, toHex, toUtf8 } from '@cosmjs/encoding'
import { MsgExecuteContract } from 'cosmjs-types/cosmwasm/wasm/v1/tx'
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing'
import { AuthInfo, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import { NETWORK, balance, latestBlock, smart, units } from './chain'
import type { Intent } from './intent'
import type { SignDoc, SignedDoc } from './keplr'
import { StorageUnavailable, addPending, markAccepted, pendingFor, removePending } from './pending'
import type { IdentityView } from './types'

/** Stopped before any wallet prompt. Nothing was signed. */
export class Stopped extends Error {}
/** The member declined in the wallet. Nothing was signed. */
export class Canceled extends Error {}
/** Signed, then thrown away before broadcast. Nothing was sent. */
export class Discarded extends Error {}
/** The node refused it before inclusion. No fee was charged and nothing moved. */
export class Rejected extends Error {}
/** It may have reached the network. Only the receipt for `hash` can say. */
export class Unknown extends Error {
  readonly hash: string
  constructor(message: string, hash: string) {
    super(message)
    this.hash = hash
  }
}

/** An exact unsigned integer from a decimal string, bigint, safe number or Long; undefined for anything else. */
export function exactInteger(v: unknown): bigint | undefined {
  if (typeof v === 'number' && !Number.isSafeInteger(v)) return undefined
  if (v === null || v === undefined) return undefined
  const text = String(v)
  return /^\d+$/.test(text) ? BigInt(text) : undefined
}

async function account(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const r = await fetch(`${NETWORK.lcd}/cosmos/auth/v1beta1/accounts/${address}`, { signal: AbortSignal.timeout(15_000) }).catch(() => {
    throw new Stopped('The node did not return this account in time. Nothing was signed.')
  })
  if (!r.ok) throw new Stopped('This wallet has no account on ME Hub testnet yet. Nothing was signed.')
  const { account } = await r.json()
  const base = account?.base_account ?? account
  const accountNumber = exactInteger(base?.account_number)
  const sequence = exactInteger(base?.sequence ?? '0')
  if (accountNumber === undefined || sequence === undefined) throw new Stopped('The node returned an unreadable account number or sequence, so the wallet was not asked to sign.')
  return { accountNumber, sequence }
}

/** Protobuf for ethermint.crypto.v1.ethsecp256k1.PubKey { bytes key = 1 }. */
function ethPubKey(key: Uint8Array): Uint8Array {
  return new Uint8Array([0x0a, key.length, ...key])
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

async function sha256(bytes: Uint8Array): Promise<string> {
  return toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes)))).toUpperCase()
}

async function preflight(intent: Intent): Promise<void> {
  const [head, funds, id] = await Promise.all([
    latestBlock(),
    balance(intent.payer).catch(() => undefined),
    intent.requiresController ? smart<IdentityView>({ identity: { address: intent.payer } }).catch(() => undefined) : Promise.resolve(undefined),
  ])
  if (head.chainId !== intent.chainId) throw new Stopped(`The node reports network ${head.chainId}, not ${intent.chainId}. Nothing was signed.`)
  const needed = intent.funds + intent.fee
  if (funds === undefined) throw new Stopped("Could not read this wallet's balance, so it was not asked to sign. Try again.")
  if (funds < needed) {
    throw new Stopped(`This wallet holds ${funds} umec; this needs ${needed} umec (${units(intent.funds)} units plus the fee). Short by ${needed - funds} umec. Nothing was signed.`)
  }
  if (intent.requiresController) {
    if (!id || id.did !== intent.did || id.address !== intent.payer) {
      throw new Stopped('This wallet is no longer the controller of the ME ID you are acting for. Nothing was signed.')
    }
    if (!id.active) throw new Stopped('This ME ID is inactive, so the contract would refuse it. Credits stay recorded against it. Nothing was signed.')
  }
}

/** Runs `work` holding this tab's exclusive claim on `name` across every tab of this site, or stops if another tab holds it. */
async function exclusively<T>(name: string, work: () => Promise<T>): Promise<T> {
  if (!navigator.locks) throw new Stopped('This browser cannot keep two tabs from sending the same payment, so it was not asked to sign.')
  return navigator.locks.request(name, { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Stopped('This action is already being signed in another tab. Nothing was signed here.')
    return work()
  })
}

export function send(intent: Intent, current: () => boolean): Promise<string> {
  return exclusively(`eranos:${intent.obligation}`, () => signAndSend(intent, current))
}

async function signAndSend(intent: Intent, current: () => boolean): Promise<string> {
  const keplr = window.keplr
  if (!keplr) throw new Stopped('Keplr is not installed in this browser.')
  if (pendingFor(intent.obligation)) throw new Stopped('A transaction for this is already waiting for its receipt. Check it before sending another. Nothing was signed.')
  const active = async () => (await keplr.getKey(NETWORK.chainId)).bech32Address
  const stillHere = async () => current() && (await active()) === intent.payer
  if (!(await stillHere())) throw new Stopped('The wallet or the view changed. Nothing was signed.')

  const [, acct, key] = await Promise.all([preflight(intent), account(intent.payer), keplr.getKey(NETWORK.chainId)])
  if (!(await stillHere()) || key.bech32Address !== intent.payer) throw new Stopped('The wallet or the view changed while checking. Nothing was signed.')

  const execute = MsgExecuteContract.fromPartial({
    sender: intent.payer,
    contract: intent.contract,
    msg: toUtf8(JSON.stringify(intent.msg)),
    funds: intent.funds > 0n ? [{ denom: intent.denom, amount: intent.funds.toString() }] : [],
  })
  const bodyBytes = TxBody.encode(
    TxBody.fromPartial({ messages: [{ typeUrl: '/cosmwasm.wasm.v1.MsgExecuteContract', value: MsgExecuteContract.encode(execute).finish() }], memo: 'eranos' }),
  ).finish()
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        {
          publicKey: { typeUrl: '/ethermint.crypto.v1.ethsecp256k1.PubKey', value: ethPubKey(key.pubKey) },
          modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
          sequence: acct.sequence,
        },
      ],
      fee: { amount: [{ denom: intent.denom, amount: intent.fee.toString() }], gasLimit: intent.gas },
    }),
  ).finish()
  // Our copy is what we compare against and broadcast; the wallet only ever gets copies of it.
  const reviewed: SignDoc = { bodyBytes: bodyBytes.slice(), authInfoBytes: authInfoBytes.slice(), chainId: intent.chainId, accountNumber: acct.accountNumber }

  let signed: SignedDoc
  let signature: string
  try {
    const r = await keplr.signDirect(intent.chainId, intent.payer, { ...reviewed, bodyBytes: bodyBytes.slice(), authInfoBytes: authInfoBytes.slice() }, { preferNoSetFee: true, preferNoSetMemo: true })
    signed = r.signed
    signature = r.signature.signature
  } catch (e) {
    throw new Canceled(`Not signed: ${(e as Error).message}.`)
  }
  const changed = differences(reviewed, signed)
  if (changed.length) throw new Discarded(`Keplr returned a different transaction from the one you reviewed (${changed.join(', ')}). It was not broadcast.`)

  const txBytes = TxRaw.encode(TxRaw.fromPartial({ bodyBytes: reviewed.bodyBytes, authInfoBytes: reviewed.authInfoBytes, signatures: [fromBase64(signature)] })).finish()
  const hash = await sha256(txBytes)
  if (!(await stillHere())) throw new Discarded('The wallet or the view changed while the approval was open. The signature was discarded and nothing was sent.')

  // From here to the broadcast there is no await: the view, the pending check, the record and the send happen in one turn.
  if (!current()) throw new Discarded('The view changed before sending. The signature was discarded and nothing was sent.')
  if (pendingFor(intent.obligation)) throw new Discarded('Another transaction for this was recorded while you were approving. The signature was discarded and nothing was sent.')
  try {
    addPending(intent, hash, acct.sequence)
  } catch (e) {
    if (e instanceof StorageUnavailable) throw new Discarded(`${e.message} Without it a lost answer could not be traced, so the signature was discarded and nothing was sent.`)
    throw e
  }
  const posting = fetch(`${NETWORK.lcd}/cosmos/tx/v1beta1/txs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tx_bytes: toBase64(txBytes), mode: 'BROADCAST_MODE_SYNC' }),
    signal: AbortSignal.timeout(30_000),
  })

  let response: { tx_response?: { txhash?: string; code?: number; raw_log?: string } }
  try {
    const r = await posting
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    response = await r.json()
  } catch (e) {
    throw new Unknown(`The node's answer was lost (${(e as Error).message}). The transaction may have been sent.`, hash)
  }
  const tx = response?.tx_response
  if (!tx || typeof tx.code !== 'number') throw new Unknown('The node answered without a transaction result. It may have been sent.', hash)
  if (typeof tx.txhash !== 'string' || tx.txhash.toUpperCase() !== hash) throw new Unknown(`The node reported hash ${tx.txhash ?? 'none'} instead of ${hash}. Check the expected hash before doing anything else.`, hash)
  if (tx.code !== 0) {
    try {
      removePending(hash)
    } catch {
      // The record stays, and is resolved by its receipt lookup.
    }
    throw new Rejected(`Rejected before inclusion, so nothing moved and no fee was taken: ${tx.raw_log ?? `code ${tx.code}`}`)
  }
  markAccepted(hash)
  return hash
}

/** Which reviewed fields the wallet's returned document changed; empty when it is byte-for-byte the reviewed one. */
function differences(reviewed: SignDoc, signed: SignedDoc): string[] {
  const out: string[] = []
  if (!(signed?.bodyBytes instanceof Uint8Array) || !same(signed.bodyBytes, reviewed.bodyBytes)) out.push('message or memo')
  if (!(signed?.authInfoBytes instanceof Uint8Array) || !same(signed.authInfoBytes, reviewed.authInfoBytes)) {
    out.push(authInfoChange(reviewed.authInfoBytes, signed?.authInfoBytes))
  }
  if (signed?.chainId !== reviewed.chainId) out.push('network')
  if (exactInteger(signed?.accountNumber) !== reviewed.accountNumber) out.push('account number')
  return out
}

/** Names what changed in the fee and signer section, so a compatibility difference can be diagnosed without broadcasting. */
function authInfoChange(ours: Uint8Array, theirs: unknown): string {
  if (!(theirs instanceof Uint8Array)) return 'fee and signer section missing'
  try {
    const a = AuthInfo.decode(ours)
    const b = AuthInfo.decode(theirs)
    const parts: string[] = []
    if (JSON.stringify(AuthInfo.toJSON(a).fee) !== JSON.stringify(AuthInfo.toJSON(b).fee)) parts.push('fee')
    if (JSON.stringify(AuthInfo.toJSON(a).signerInfos) !== JSON.stringify(AuthInfo.toJSON(b).signerInfos)) parts.push('signer, key or sequence')
    return parts.length ? parts.join(' and ') : 'fee and signer section re-encoded with the same values'
  } catch {
    return 'fee and signer section unreadable'
  }
}
