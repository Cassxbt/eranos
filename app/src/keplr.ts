/**
 * Keplr on ME Hub. ME Hub accounts use Ethermint's eth_secp256k1 keys, so the chain is suggested with
 * eth-address-gen and eth-key-sign. Signing itself lives in signer.ts, loaded only when someone signs.
 */
import { NETWORK } from './chain'

export interface KeplrKey {
  bech32Address: string
  pubKey: Uint8Array
  name: string
}

export interface SignDoc {
  bodyBytes: Uint8Array
  authInfoBytes: Uint8Array
  chainId: string
  accountNumber: bigint
}

/** What Keplr hands back. Its provider returns the account number as a Long, so nothing about it is assumed. */
export interface SignedDoc {
  bodyBytes: unknown
  authInfoBytes: unknown
  chainId: unknown
  accountNumber: unknown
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
  ): Promise<{ signed: SignedDoc; signature: { signature: string } }>
}

declare global {
  interface Window {
    keplr?: Keplr
  }
}

/**
 * Signing exists only in the local signing build (`npm run dev:signing`). The public build is read-only:
 * Vite replaces this with a constant, so no wallet call, account request or signer import can run in it.
 */
export const SIGNING = __SIGNING__

/** A signing build pinned at compile time to the rehearsal instance of the same code. */
export const REHEARSAL = __REHEARSAL__

const currency = { coinDenom: 'MEC', coinMinimalDenom: NETWORK.denom, coinDecimals: NETWORK.decimals }

export function hasKeplr(): boolean {
  return SIGNING && typeof window !== 'undefined' && !!window.keplr
}

export async function connect(): Promise<KeplrKey> {
  const keplr = SIGNING ? window.keplr : undefined
  if (!keplr) throw new Error(SIGNING ? 'Keplr is not installed in this browser.' : 'This is the read-only build. Signing is switched off.')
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

/** Fires when the user switches accounts in Keplr. Returns an unsubscribe function. */
export function onAccountChange(listener: () => void): () => void {
  if (!SIGNING) return () => {}
  window.addEventListener('keplr_keystorechange', listener)
  return () => window.removeEventListener('keplr_keystorechange', listener)
}

/** The active Keplr account if this site is already enabled, without prompting. */
export async function activeAccount(): Promise<string | null> {
  if (!SIGNING) return null
  try {
    return window.keplr ? (await window.keplr.getKey(NETWORK.chainId)).bech32Address : null
  } catch {
    return null
  }
}

/** Network fee in umec for a gas limit at the deployment's gas price, rounded up. */
export function feeFor(gasLimit: bigint): bigint {
  return (gasLimit * BigInt(Math.round(NETWORK.gasPrice * 1000)) + 999n) / 1000n
}
