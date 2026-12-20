/**
 * Signs MsgExecuteContract with Keplr on ME Hub. ME Hub accounts use Ethermint's eth_secp256k1
 * keys, so the AuthInfo carries an ethsecp256k1 public key and Keplr signs with eth-key-sign.
 * The app never sees key material.
 */
import { fromBase64, toBase64, toUtf8 } from '@cosmjs/encoding'
import { makeSignDoc } from '@cosmjs/proto-signing'
import { MsgExecuteContract } from 'cosmjs-types/cosmwasm/wasm/v1/tx'
import { SignMode } from 'cosmjs-types/cosmos/tx/signing/v1beta1/signing'
import { AuthInfo, TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import { DEPLOYMENT, NETWORK } from './chain'

interface KeplrKey {
  bech32Address: string
  pubKey: Uint8Array
  name: string
}

interface SignDoc {
  bodyBytes: Uint8Array
  authInfoBytes: Uint8Array
  chainId: string
  accountNumber: bigint
}

interface Keplr {
  experimentalSuggestChain(config: object): Promise<void>
  enable(chainId: string): Promise<void>
  getKey(chainId: string): Promise<KeplrKey>
  signDirect(
    chainId: string,
    signer: string,
    doc: SignDoc,
    options?: { preferNoSetFee?: boolean; preferNoSetMemo?: boolean },
  ): Promise<{ signed: SignDoc; signature: { signature: string } }>
}

declare global {
  interface Window {
    keplr?: Keplr
  }
}

const currency = { coinDenom: 'MEC', coinMinimalDenom: NETWORK.denom, coinDecimals: NETWORK.decimals }

export function hasKeplr(): boolean {
  return typeof window !== 'undefined' && !!window.keplr
}

export async function connect(): Promise<KeplrKey> {
  const keplr = window.keplr
  if (!keplr) throw new Error('Keplr is not installed in this browser.')
  await keplr.experimentalSuggestChain({
    chainId: NETWORK.chainId,
    chainName: NETWORK.chainName,
    rpc: NETWORK.rpc,
    rest: NETWORK.lcd,
    bip44: { coinType: 60 },
    bech32Config: {
      bech32PrefixAccAddr: 'me',
      bech32PrefixAccPub: 'mepub',
      bech32PrefixValAddr: 'mevaloper',
      bech32PrefixValPub: 'mevaloperpub',
      bech32PrefixConsAddr: 'mevalcons',
      bech32PrefixConsPub: 'mevalconspub',
    },
    currencies: [currency],
    feeCurrencies: [{ ...currency, gasPriceStep: { low: 0.02, average: NETWORK.gasPrice, high: 0.05 } }],
    stakeCurrency: currency,
    features: ['eth-address-gen', 'eth-key-sign'],
  })
  await keplr.enable(NETWORK.chainId)
  return keplr.getKey(NETWORK.chainId)
}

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

/** Network fee in umec for a gas limit at the deployment's gas price, rounded up. */
export function feeFor(gasLimit: bigint): bigint {
  return (gasLimit * BigInt(Math.round(NETWORK.gasPrice * 1000)) + 999n) / 1000n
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

/** Fires when the user switches accounts in Keplr. Returns an unsubscribe function. */
export function onAccountChange(listener: () => void): () => void {
  window.addEventListener('keplr_keystorechange', listener)
  return () => window.removeEventListener('keplr_keystorechange', listener)
}

/** The active Keplr account if this site is already enabled, without prompting. */
export async function activeAccount(): Promise<string | null> {
  try {
    return window.keplr ? (await window.keplr.getKey(NETWORK.chainId)).bech32Address : null
  } catch {
    return null
  }
}
