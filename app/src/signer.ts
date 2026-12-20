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
import { makeSignDoc } from '@cosmjs/proto-signing'
import { MsgExecuteContract } from 'cosmjs-types/cosmwasm/wasm/v1/tx'
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing'
import { AuthInfo, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import { NETWORK, balance, latestBlock, smart, units } from './chain'
import type { Intent } from './intent'
import type { SignDoc } from './keplr'
import { addPending, removePending } from './pending'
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

async function account(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const r = await fetch(`${NETWORK.lcd}/cosmos/auth/v1beta1/accounts/${address}`)
  if (!r.ok) throw new Stopped('This wallet has no account on ME Hub testnet yet. Nothing was signed.')
  const { account } = await r.json()
  const base = account.base_account ?? account
  return { accountNumber: BigInt(base.account_number), sequence: BigInt(base.sequence ?? 0) }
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

export async function send(intent: Intent, current: () => boolean): Promise<string> {
  const keplr = window.keplr
  if (!keplr) throw new Stopped('Keplr is not installed in this browser.')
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
  const doc = makeSignDoc(bodyBytes, authInfoBytes, intent.chainId, Number(acct.accountNumber))
  // The wallet gets its own copies; the comparison below uses ours, so a document changed in place is still caught.
  const reviewed: SignDoc = { bodyBytes: bodyBytes.slice(), authInfoBytes: authInfoBytes.slice(), chainId: intent.chainId, accountNumber: BigInt(doc.accountNumber) }

  let signed: SignDoc
  let signature: string
  try {
    const r = await keplr.signDirect(intent.chainId, intent.payer, { ...reviewed, bodyBytes: bodyBytes.slice(), authInfoBytes: authInfoBytes.slice() }, { preferNoSetFee: true, preferNoSetMemo: true })
    signed = r.signed
    signature = r.signature.signature
  } catch (e) {
    throw new Canceled(`Not signed: ${(e as Error).message}.`)
  }
  if (!same(signed.bodyBytes, reviewed.bodyBytes) || !same(signed.authInfoBytes, reviewed.authInfoBytes) || signed.chainId !== reviewed.chainId || BigInt(signed.accountNumber) !== reviewed.accountNumber) {
    throw new Discarded('Keplr returned a different transaction from the one you reviewed (message, fee, memo, network or account). It was not broadcast.')
  }
  if (!(await stillHere())) throw new Discarded('The wallet or the view changed while the approval was open. The signature was discarded and nothing was sent.')

  const txBytes = TxRaw.encode(TxRaw.fromPartial({ bodyBytes: reviewed.bodyBytes, authInfoBytes: reviewed.authInfoBytes, signatures: [fromBase64(signature)] })).finish()
  const hash = await sha256(txBytes)
  addPending(intent, hash)

  let response: { tx_response?: { txhash?: string; code?: number; raw_log?: string } }
  try {
    const r = await fetch(`${NETWORK.lcd}/cosmos/tx/v1beta1/txs`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tx_bytes: toBase64(txBytes), mode: 'BROADCAST_MODE_SYNC' }),
    })
    if (!r.ok) throw new Error(`HTTP ${r.status}`)
    response = await r.json()
  } catch (e) {
    throw new Unknown(`The node's answer was lost (${(e as Error).message}). The transaction may have been sent.`, hash)
  }
  const tx = response.tx_response
  if (!tx || typeof tx.code !== 'number') throw new Unknown('The node answered without a transaction result. It may have been sent.', hash)
  if (tx.txhash?.toUpperCase() !== hash) throw new Unknown(`The node reported hash ${tx.txhash ?? 'none'} instead of ${hash}. Check the expected hash before doing anything else.`, hash)
  if (tx.code !== 0) {
    removePending(hash)
    throw new Rejected(`Rejected before inclusion, so nothing moved and no fee was taken: ${tx.raw_log}`)
  }
  return hash
}
