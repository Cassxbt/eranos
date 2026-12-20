import deployment from './deployment.json'
import type { ProposalView } from './types'

export const NETWORK = {
  chainId: 'mechain_400-1',
  chainName: 'ME Hub testnet',
  lcd: 'https://beta-hub-1317.explorer-testnet.me',
  rpc: 'https://beta-hub-26657.explorer-testnet.me',
  denom: 'umec',
  decimals: 8,
  prefix: 'me',
  gasPrice: 0.03,
} as const

export const DEPLOYMENT = {
  contract: deployment.contract,
  codeId: deployment.code_id,
  checksum: deployment.checksum,
  storeTx: deployment.store_tx,
  instantiateTx: deployment.instantiate_tx,
} as const

/** One display unit in the demo circles: 100,000 umec = 0.001 test MEC. */
export const UNIT = 100_000n

export class ChainUnavailable extends Error {}

/** True when a contract query failed only because the stored item does not exist. */
export function isMissing(e: unknown, type: 'Proposal' | 'Circle'): boolean {
  const m = String((e as Error)?.message ?? '')
  return m.includes(`eranos::state::${type};`) && m.includes('not found')
}

/** Every proposal in id order, stopping only at a confirmed missing id. Other failures propagate. */
export async function allProposals(): Promise<ProposalView[]> {
  const out: ProposalView[] = []
  for (let id = 1; ; id++) {
    try {
      const view = await smart<ProposalView>({ proposal: { id } })
      if (view.proposal?.id !== id || !Array.isArray(view.proposal.members) || !Array.isArray(view.proposal.approvals)) throw new Malformed(`malformed proposal ${id}`)
      out.push(view)
    } catch (e) {
      if (isMissing(e, 'Proposal')) return out
      throw e
    }
  }
}

/** Each node read gets this long before it is reported as unavailable. */
export const READ_TIMEOUT_MS = 15_000

async function get<T>(path: string): Promise<T> {
  let response: Response
  try {
    response = await fetch(NETWORK.lcd + path, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) })
  } catch (e) {
    const timedOut = (e as Error).name === 'TimeoutError'
    throw new ChainUnavailable(timedOut ? `ME Hub node did not answer within ${READ_TIMEOUT_MS / 1000} s` : `ME Hub node unreachable: ${(e as Error).message}`)
  }
  if (!response.ok) {
    const body = await response.text()
    throw new Error(`${response.status} ${body.slice(0, 200)}`)
  }
  return response.json() as Promise<T>
}

/** A response that arrived but is not the shape the app reads. It is reported, never treated as empty. */
export class Malformed extends Error {}

export async function smart<T>(query: object): Promise<T> {
  const encoded = btoa(JSON.stringify(query))
  const r = await get<{ data?: T }>(`/cosmwasm/wasm/v1/contract/${DEPLOYMENT.contract}/smart/${encoded}`)
  if (!r || typeof r.data !== 'object' || r.data === null) throw new Malformed(`malformed answer to ${Object.keys(query)[0]} query`)
  return r.data
}

export interface TxEvent {
  type: string
  attributes: { key: string; value: string }[]
}

export interface TxResponse {
  txhash: string
  height: string
  code: number
  raw_log: string
  gas_used: string
  gas_wanted: string
  timestamp: string
  events: TxEvent[]
  tx: {
    body: { messages: Record<string, unknown>[] }
    auth_info: { fee: { amount: { denom: string; amount: string }[] } }
  }
}

function wellFormed(t: TxResponse | undefined): t is TxResponse {
  return !!t && typeof t.txhash === 'string' && typeof t.code === 'number' && typeof t.timestamp === 'string' && Array.isArray(t.events) && Array.isArray(t.tx?.body?.messages)
}

const receipts = new Map<string, Promise<TxResponse>>()

/**
 * A receipt by hash. Included receipts never change, so one read per hash is shared by every screen;
 * a failed read is forgotten so it can be retried.
 */
export function txByHash(hash: string): Promise<TxResponse> {
  const known = receipts.get(hash)
  if (known) return known
  const read = get<{ tx_response?: TxResponse }>(`/cosmos/tx/v1beta1/txs/${hash}`).then((r) => {
    if (!wellFormed(r?.tx_response)) throw new Malformed(`malformed receipt for ${hash.slice(0, 8)}`)
    return r.tx_response
  })
  receipts.set(hash, read)
  read.catch(() => receipts.delete(hash))
  return read
}

/** Drops every remembered receipt, for an explicit fresh check. */
export function forgetReceipts() {
  receipts.clear()
}

/** Every successful transaction that emitted an event from our contract, oldest first. */
export async function contractHistory(): Promise<{ txs: TxResponse[]; total: number }> {
  const filter = encodeURIComponent(`wasm._contract_address='${DEPLOYMENT.contract}'`)
  const txs: TxResponse[] = []
  let total = 0
  for (let page = 1; ; page++) {
    const r = await get<{ tx_responses: TxResponse[]; total: string }>(
      `/cosmos/tx/v1beta1/txs?events=${filter}&order_by=ORDER_BY_ASC&pagination.count_total=true&page=${page}&limit=100`,
    )
    total = Number(r.total)
    if (!Number.isInteger(total) || (r.tx_responses !== undefined && !Array.isArray(r.tx_responses))) throw new Malformed('malformed history page')
    if (r.tx_responses?.some((t) => !wellFormed(t))) throw new Malformed(`malformed transaction on history page ${page}`)
    txs.push(...(r.tx_responses ?? []))
    // An empty page before the reported total is a gap, which the verifier reports as incomplete.
    if (!r.tx_responses?.length || txs.length >= total) break
  }
  return { txs, total }
}

export async function latestBlock(): Promise<{ height: number; time: string; chainId: string }> {
  const r = await get<{ block: { header: { height: string; time: string; chain_id: string } } }>(
    '/cosmos/base/tendermint/v1beta1/blocks/latest',
  )
  const h = r?.block?.header
  if (!h || !Number.isInteger(Number(h.height)) || typeof h.chain_id !== 'string') throw new Malformed('malformed block header')
  return { height: Number(h.height), time: h.time, chainId: h.chain_id }
}

/** The instance's metadata as the node reports it. */
export async function contractInfo(): Promise<{ address: string; code_id: string; creator: string; admin: string; created_height: number }> {
  const r = await get<{ address?: string; contract_info?: { code_id: string; creator: string; admin: string; created?: { block_height: string } } }>(`/cosmwasm/wasm/v1/contract/${DEPLOYMENT.contract}`)
  const i = r?.contract_info
  if (!i || typeof r.address !== 'string' || typeof i.code_id !== 'string' || typeof i.admin !== 'string' || typeof i.creator !== 'string') throw new Malformed('malformed contract metadata')
  return { address: r.address, code_id: i.code_id, creator: i.creator, admin: i.admin, created_height: Number(i.created?.block_height) }
}

/** The advertised checksum and the SHA-256 of the code bytes the node actually serves. */
export async function codeInfo(codeId: number): Promise<{ dataHash: string; bytesHash: string }> {
  const r = await get<{ code_info?: { data_hash: string }; data?: string }>(`/cosmwasm/wasm/v1/code/${codeId}`)
  if (typeof r?.code_info?.data_hash !== 'string' || typeof r.data !== 'string') throw new Malformed('malformed code record')
  const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return { dataHash: r.code_info.data_hash.toLowerCase(), bytesHash: [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') }
}

export async function balance(address: string): Promise<bigint> {
  const r = await get<{ balance: { amount: string } }>(
    `/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${NETWORK.denom}`,
  )
  return BigInt(r.balance.amount)
}


/** Canonical JSON for comparing messages regardless of key order. */
export function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v)
}

/** Each wasm event emitted by `contract` in a transaction, kept separate, without the address key. */
export function contractEvents(tx: TxResponse, contract: string): Record<string, string>[] {
  return tx.events
    .filter((e) => e.type === 'wasm' && e.attributes.some((a) => a.key === '_contract_address' && a.value === contract))
    .map((e) => Object.fromEntries(e.attributes.filter((a) => a.key !== '_contract_address').map((a) => [a.key, a.value])))
}

export function executeMsg(tx: TxResponse): Record<string, unknown> | undefined {
  const m = tx.tx.body.messages.find((m) => m['@type'] === '/cosmwasm.wasm.v1.MsgExecuteContract')
  return m?.msg as Record<string, unknown> | undefined
}

export function attachedFunds(tx: TxResponse): bigint {
  const m = tx.tx.body.messages.find((m) => m['@type'] === '/cosmwasm.wasm.v1.MsgExecuteContract')
  const funds = (m?.funds as { denom: string; amount: string }[] | undefined) ?? []
  return funds.filter((c) => c.denom === NETWORK.denom).reduce((s, c) => s + BigInt(c.amount), 0n)
}

/** Bank transfers out of the contract recorded in a transaction's events. */
export function contractSends(tx: TxResponse): { to: string; amount: bigint }[] {
  const out: { to: string; amount: bigint }[] = []
  for (const event of tx.events) {
    if (event.type !== 'transfer') continue
    const a = Object.fromEntries(event.attributes.map((x) => [x.key, x.value]))
    if (a.sender === DEPLOYMENT.contract && a.amount?.endsWith(NETWORK.denom)) {
      out.push({ to: a.recipient, amount: BigInt(a.amount.slice(0, -NETWORK.denom.length)) })
    }
  }
  return out
}

export function formatMec(umec: bigint): string {
  const whole = umec / 10n ** 8n
  const frac = (umec % 10n ** 8n).toString().padStart(8, '0').replace(/0+$/, '')
  return frac ? `${whole}.${frac} MEC` : `${whole} MEC`
}

export function units(umec: bigint | string): string {
  const v = BigInt(umec)
  const whole = v / UNIT
  const rest = v % UNIT
  return rest === 0n ? whole.toString() : `${whole}.${rest.toString().padStart(5, '0').replace(/0+$/, '')}`
}

export function shortHash(h: string): string {
  return `${h.slice(0, 6)}…${h.slice(-4)}`
}

/** Meta Earth's official testnet explorer. */
export function explorerTx(h: string): string {
  return `https://www.explorer-testnet.me/en-US/transactions/${h}`
}

/** The raw receipt from the public node, which works even when the explorer does not render. */
export function nodeTx(h: string): string {
  return `${NETWORK.lcd}/cosmos/tx/v1beta1/txs/${h}`
}
