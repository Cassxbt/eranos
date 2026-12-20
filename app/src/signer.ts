/**
 * Signs MsgExecuteContract with Keplr. The AuthInfo carries an ethsecp256k1 public key; the app never
 * sees key material. Loaded on demand so the read-only pages do not ship the signing libraries.
 */
import { fromBase64, toBase64, toUtf8 } from '@cosmjs/encoding'
import { makeSignDoc } from '@cosmjs/proto-signing'
import { MsgExecuteContract } from 'cosmjs-types/cosmwasm/wasm/v1/tx'
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing'
import { AuthInfo, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import { DEPLOYMENT, NETWORK } from './chain'
import { feeFor, type SignDoc } from './keplr'

async function account(address: string): Promise<{ accountNumber: bigint; sequence: bigint }> {
  const r = await fetch(`${NETWORK.lcd}/cosmos/auth/v1beta1/accounts/${address}`)
  if (!r.ok) throw new Error('This wallet has no account on ME Hub testnet yet. Fund it from the faucet first.')
  const { account } = await r.json()
  const base = account.base_account ?? account
  return { accountNumber: BigInt(base.account_number), sequence: BigInt(base.sequence ?? 0) }
}

/** Protobuf for ethermint.crypto.v1.ethsecp256k1.PubKey { bytes key = 1 }. */
function ethPubKey(key: Uint8Array): Uint8Array {
  return new Uint8Array([0x0a, key.length, ...key])
}

export class SignerMismatch extends Error {}

function same(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

export interface Submitted {
  txhash: string
}

/**
 * Signs exactly the reviewed message as `expectedSigner` and broadcasts it. Refuses before signing
 * if Keplr's active account differs, and refuses to broadcast if Keplr returns a document that
 * differs from the reviewed one (fee, memo, message) or the account changed while the dialog was open.
 */
export async function execute(expectedSigner: string, msg: object, funds: bigint, gasLimit: bigint): Promise<Submitted> {
  const keplr = window.keplr
  if (!keplr) throw new Error('Keplr is not installed in this browser.')
  const active = async () => (await keplr.getKey(NETWORK.chainId)).bech32Address
  const key = await keplr.getKey(NETWORK.chainId)
  if (key.bech32Address !== expectedSigner) {
    throw new SignerMismatch(`Keplr's active account is ${key.bech32Address}, not ${expectedSigner}. Nothing was signed.`)
  }
  const { accountNumber, sequence } = await account(key.bech32Address)

  const execute = MsgExecuteContract.fromPartial({
    sender: key.bech32Address,
    contract: DEPLOYMENT.contract,
    msg: toUtf8(JSON.stringify(msg)),
    funds: funds > 0n ? [{ denom: NETWORK.denom, amount: funds.toString() }] : [],
  })
  const bodyBytes = TxBody.encode(
    TxBody.fromPartial({
      messages: [{ typeUrl: '/cosmwasm.wasm.v1.MsgExecuteContract', value: MsgExecuteContract.encode(execute).finish() }],
      memo: 'eranos',
    }),
  ).finish()
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        {
          publicKey: { typeUrl: '/ethermint.crypto.v1.ethsecp256k1.PubKey', value: ethPubKey(key.pubKey) },
          modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
          sequence,
        },
      ],
      fee: { amount: [{ denom: NETWORK.denom, amount: feeFor(gasLimit).toString() }], gasLimit },
    }),
  ).finish()

  const doc = makeSignDoc(bodyBytes, authInfoBytes, NETWORK.chainId, Number(accountNumber))
  const reviewed: SignDoc = { bodyBytes, authInfoBytes, chainId: NETWORK.chainId, accountNumber: BigInt(doc.accountNumber) }
  const { signed, signature } = await keplr.signDirect(NETWORK.chainId, expectedSigner, reviewed, {
    preferNoSetFee: true,
    preferNoSetMemo: true,
  })
  if (
    !same(signed.bodyBytes, bodyBytes) ||
    !same(signed.authInfoBytes, authInfoBytes) ||
    signed.chainId !== NETWORK.chainId ||
    BigInt(signed.accountNumber) !== reviewed.accountNumber
  ) {
    throw new Error('Keplr returned a different transaction from the one you reviewed (fee, memo or message). It was not broadcast.')
  }
  if ((await active()) !== expectedSigner) {
    throw new SignerMismatch('The Keplr account changed while the approval was open. The signature was discarded and nothing was broadcast.')
  }
  const txBytes = TxRaw.encode(
    TxRaw.fromPartial({ bodyBytes: signed.bodyBytes, authInfoBytes: signed.authInfoBytes, signatures: [fromBase64(signature.signature)] }),
  ).finish()

  const r = await fetch(`${NETWORK.lcd}/cosmos/tx/v1beta1/txs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tx_bytes: toBase64(txBytes), mode: 'BROADCAST_MODE_SYNC' }),
  })
  if (!r.ok) throw new Error(`The node did not accept the transaction (${r.status}). It may still have been received; check your account before retrying.`)
  const { tx_response } = await r.json()
  if (tx_response.code !== 0) throw new Error(`Rejected before inclusion: ${tx_response.raw_log}`)
  return { txhash: tx_response.txhash }
}

