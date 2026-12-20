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
      out.push(await smart<ProposalView>({ proposal: { id } }))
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

export async function smart<T>(query: object): Promise<T> {
  const encoded = btoa(JSON.stringify(query))
  const r = await get<{ data: T }>(`/cosmwasm/wasm/v1/contract/${DEPLOYMENT.contract}/smart/${encoded}`)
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

export async function txByHash(hash: string): Promise<TxResponse> {
  const r = await get<{ tx_response: TxResponse }>(`/cosmos/tx/v1beta1/txs/${hash}`)
  return r.tx_response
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
  return { height: Number(r.block.header.height), time: r.block.header.time, chainId: r.block.header.chain_id }
}

export async function balance(address: string): Promise<bigint> {
  const r = await get<{ balance: { amount: string } }>(
    `/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${NETWORK.denom}`,
  )
  return BigInt(r.balance.amount)
}

export async function codeChecksum(codeId: number): Promise<string> {
  const r = await get<{ code_info: { data_hash: string } }>(`/cosmwasm/wasm/v1/code/${codeId}`)
  return r.code_info.data_hash.toLowerCase()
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

/** Attributes of the contract's wasm event in a transaction, by key. */
export function wasmAttributes(tx: TxResponse): Record<string, string> {
  const out: Record<string, string> = {}
  for (const event of tx.events) {
    if (event.type !== 'wasm') continue
    for (const { key, value } of event.attributes) {
      if (key !== '_contract_address') out[key] = value
    }
  }
  return out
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
