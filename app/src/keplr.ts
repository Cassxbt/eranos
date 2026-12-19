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

interface Keplr {
  experimentalSuggestChain(config: object): Promise<void>
  enable(chainId: string): Promise<void>
  getKey(chainId: string): Promise<KeplrKey>
  signDirect(
    chainId: string,
    signer: string,
    doc: { bodyBytes: Uint8Array; authInfoBytes: Uint8Array; chainId: string; accountNumber: bigint },
  ): Promise<{ signature: { signature: string } }>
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

export interface Broadcast {
  txhash: string
  code: number
  rawLog: string
}

export async function execute(msg: object, funds: bigint, gasLimit: bigint): Promise<Broadcast> {
  const keplr = window.keplr
  if (!keplr) throw new Error('Keplr is not installed in this browser.')
  const key = await keplr.getKey(NETWORK.chainId)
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
  const fee = (gasLimit * BigInt(Math.round(NETWORK.gasPrice * 1000)) + 999n) / 1000n
  const authInfoBytes = AuthInfo.encode(
    AuthInfo.fromPartial({
      signerInfos: [
        {
          publicKey: { typeUrl: '/ethermint.crypto.v1.ethsecp256k1.PubKey', value: ethPubKey(key.pubKey) },
          modeInfo: { single: { mode: SignMode.SIGN_MODE_DIRECT } },
          sequence,
        },
      ],
      fee: { amount: [{ denom: NETWORK.denom, amount: fee.toString() }], gasLimit },
    }),
  ).finish()

  const doc = makeSignDoc(bodyBytes, authInfoBytes, NETWORK.chainId, Number(accountNumber))
  const signed = await keplr.signDirect(NETWORK.chainId, key.bech32Address, {
    bodyBytes,
    authInfoBytes,
    chainId: NETWORK.chainId,
    accountNumber: BigInt(doc.accountNumber),
  })
  const txBytes = TxRaw.encode(
    TxRaw.fromPartial({ bodyBytes, authInfoBytes, signatures: [fromBase64(signed.signature.signature)] }),
  ).finish()

  const r = await fetch(`${NETWORK.lcd}/cosmos/tx/v1beta1/txs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tx_bytes: toBase64(txBytes), mode: 'BROADCAST_MODE_SYNC' }),
  })
  const { tx_response } = await r.json()
  return { txhash: tx_response.txhash, code: tx_response.code, rawLog: tx_response.raw_log }
}
