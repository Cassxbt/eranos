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

/** The most proposals one check reads; beyond it the list is reported as incomplete, never truncated silently. */
export const PROPOSAL_LIMIT = 500

async function proposalById(id: number): Promise<ProposalView> {
  const view = await smart<ProposalView>({ proposal: { id } })
  if (view.proposal?.id !== id || !Array.isArray(view.proposal.members) || !Array.isArray(view.proposal.approvals) || !Array.isArray(view.seats)) throw new Malformed(`malformed proposal ${id}`)
  return view
}

/**
 * Every proposal, read by ID. `known` is the highest ID the history proposes, when the history is
 * available: those are read in parallel, then later IDs one by one until one is confirmed missing. An ID
 * that fails for any other reason is reported as a gap and the scan goes on; it is never taken as the end.
 */
export async function allProposals(known = 0): Promise<{ views: ProposalView[]; gaps: { id: number; absent: boolean; error: string }[]; unfinished?: number }> {
  const views: ProposalView[] = []
  const gaps: { id: number; absent: boolean; error: string }[] = []
  const take = (id: number, r: PromiseSettledResult<ProposalView>) => {
    if (r.status === 'fulfilled') views.push(r.value)
    else gaps.push({ id, absent: isMissing(r.reason, 'Proposal'), error: String((r.reason as Error)?.message ?? r.reason).slice(0, 160) })
  }
  const first = Math.min(known, PROPOSAL_LIMIT)
  for (let start = 1; start <= first; start += 6) {
    const ids = Array.from({ length: Math.min(6, first - start + 1) }, (_, i) => start + i)
    const results = await Promise.allSettled(ids.map(proposalById))
    ids.forEach((id, i) => take(id, results[i]))
  }
  // Past the known IDs, three provider failures in a row end the scan without a confirmed end.
  let failures = 0
  for (let id = first + 1; ; id++) {
    const [r] = await Promise.allSettled([proposalById(id)])
    if (r.status === 'rejected' && isMissing(r.reason, 'Proposal')) return { views, gaps }
    if (id > PROPOSAL_LIMIT) throw new Malformed(`more than ${PROPOSAL_LIMIT} proposals, more than this page checks`)
    take(id, r)
    failures = r.status === 'rejected' ? failures + 1 : 0
    if (failures === 3) return { views, gaps, unfinished: id - 2 }
  }
}

/** Every proposal, for screens that need the complete list: any unreadable ID makes the whole read fail. */
export async function everyProposal(): Promise<ProposalView[]> {
  const { views, gaps } = await allProposals()
  if (gaps.length) throw new ChainUnavailable(`proposal ${gaps[0].id} could not be read (${gaps[0].error})`)
  return views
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
    auth_info: { fee: { amount: { denom: string; amount: string }[]; payer?: string; granter?: string } }
  }
}

function wellFormed(t: TxResponse | undefined): t is TxResponse {
  return (
    !!t &&
    typeof t.txhash === 'string' &&
    typeof t.code === 'number' &&
    typeof t.raw_log === 'string' &&
    typeof t.timestamp === 'string' &&
    Number.isFinite(Date.parse(t.timestamp)) &&
    /^\d+$/.test(String(t.height)) &&
    Array.isArray(t.events) &&
    t.events.every((e) => typeof e?.type === 'string' && Array.isArray(e.attributes)) &&
    Array.isArray(t.tx?.body?.messages) &&
    t.tx.body.messages.every((m) => !!m && typeof m === 'object') &&
    Array.isArray(t.tx?.auth_info?.fee?.amount) &&
    t.tx.auth_info.fee.amount.every((c) => typeof c?.denom === 'string' && typeof c?.amount === 'string')
  )
}

/** One uncached read of a receipt by hash: for transactions whose inclusion is still being awaited. */
export async function readReceipt(hash: string): Promise<TxResponse> {
  const r = await get<{ tx_response?: TxResponse }>(`/cosmos/tx/v1beta1/txs/${hash}`)
  if (!wellFormed(r?.tx_response)) throw new Malformed(`malformed receipt for ${hash.slice(0, 8)}`)
  return r.tx_response
}

const receipts = new Map<string, Promise<TxResponse>>()

/**
 * A recorded receipt by hash. Each hash is read once per check and every screen shares that one result,
 * a failure included, so two screens can never disagree about the same receipt and a hung read costs one
 * timeout, not two. `forgetReceipts` starts a fresh check.
 */
export function txByHash(hash: string): Promise<TxResponse> {
  const known = receipts.get(hash)
  if (known) return known
  const read = readReceipt(hash)
  read.catch(() => undefined)
  receipts.set(hash, read)
  return read
}

/** Drops every remembered receipt, for an explicit fresh check. */
export function forgetReceipts() {
  receipts.clear()
  if (typeof window !== 'undefined') window.dispatchEvent(new Event('eranos-recheck'))
}

/** Subscribes to explicit fresh checks, so every screen showing a receipt reads it again. */
export function onRecheck(listener: () => void): () => void {
  window.addEventListener('eranos-recheck', listener)
  return () => window.removeEventListener('eranos-recheck', listener)
}

const PAGE = 100
/** The most indexed transactions one check reads; beyond it the history is reported as incomplete, never truncated silently. */
export const HISTORY_LIMIT = 5_000
const historyPage = (page: number) =>
  `/cosmos/tx/v1beta1/txs?events=${encodeURIComponent(`wasm._contract_address='${DEPLOYMENT.contract}'`)}&order_by=ORDER_BY_ASC&pagination.count_total=true&page=${page}&limit=${PAGE}`

/** The indexed transaction count alone, to confirm nothing landed while state was being read. */
export async function historyTotal(): Promise<number> {
  const r = await get<{ total: string }>(historyPage(1))
  const total = Number(r?.total)
  if (!Number.isInteger(total) || total < 0) throw new Malformed('malformed history page')
  return total
}

/** Every successful transaction that emitted an event from our contract, oldest first. */
export async function contractHistory(): Promise<{ txs: TxResponse[]; total: number }> {
  const txs: TxResponse[] = []
  const seen = new Set<string>()
  let total = 0
  for (let page = 1; ; page++) {
    const r = await get<{ tx_responses: TxResponse[]; total: string }>(historyPage(page))
    const reported = Number(r?.total)
    if (!Number.isInteger(reported) || reported < 0 || (r.tx_responses !== undefined && !Array.isArray(r.tx_responses))) throw new Malformed('malformed history page')
    if (page > 1 && reported !== total) throw new Malformed(`the history total changed from ${total} to ${reported} between pages`)
    total = reported
    if (total > HISTORY_LIMIT) throw new Malformed(`${total} indexed transactions, more than this page checks (${HISTORY_LIMIT})`)
    if (r.tx_responses?.some((t) => !wellFormed(t))) throw new Malformed(`malformed transaction on history page ${page}`)
    for (const t of r.tx_responses ?? []) {
      // A page that repeats what came before cannot make progress; repeated entries are left for the verifier to report.
      if (seen.has(t.txhash) && page > 1 && r.tx_responses!.every((x) => seen.has(x.txhash))) throw new Malformed(`history page ${page} repeats earlier transactions`)
      seen.add(t.txhash)
    }
    txs.push(...(r.tx_responses ?? []))
    // An empty page before the reported total is a gap, which the verifier reports as incomplete.
    if (!r.tx_responses?.length || txs.length >= total || page >= Math.ceil(total / PAGE)) break
  }
  return { txs, total }
}

export async function latestBlock(): Promise<{ height: number; time: string; chainId: string }> {
  const r = await get<{ block: { header: { height: string; time: string; chain_id: string } } }>(
    '/cosmos/base/tendermint/v1beta1/blocks/latest',
  )
  const h = r?.block?.header
  if (!h || !/^[1-9]\d*$/.test(String(h.height)) || typeof h.chain_id !== 'string' || !h.chain_id || typeof h.time !== 'string' || !Number.isFinite(Date.parse(h.time))) throw new Malformed('malformed block header')
  return { height: Number(h.height), time: h.time, chainId: h.chain_id }
}

/** Every transaction hash in a block, in the block's own order. */
export async function blockTxHashes(height: number): Promise<string[]> {
  const r = await get<{ block?: { header?: { height?: string }; data?: { txs?: string[] } } }>(`/cosmos/base/tendermint/v1beta1/blocks/${height}`)
  const txs = r?.block?.data?.txs
  if (String(r?.block?.header?.height) !== String(height) || !Array.isArray(txs) || txs.some((t) => typeof t !== 'string')) throw new Malformed(`malformed block ${height}`)
  return Promise.all(
    txs.map(async (b64) => {
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))))
      return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
    }),
  )
}

/** The instance's metadata as the node reports it. */
export async function contractInfo(): Promise<{ address: string; code_id: string; creator: string; admin: string; created_height: number }> {
  const r = await get<{ address?: string; contract_info?: { code_id: string; creator: string; admin: string; created?: { block_height: string } } }>(`/cosmwasm/wasm/v1/contract/${DEPLOYMENT.contract}`)
  const i = r?.contract_info
  if (!i || typeof r.address !== 'string' || typeof i.code_id !== 'string' || typeof i.admin !== 'string' || typeof i.creator !== 'string') throw new Malformed('malformed contract metadata')
  return { address: r.address, code_id: i.code_id, creator: i.creator, admin: i.admin, created_height: Number(i.created?.block_height) }
}

/** The advertised checksum and the SHA-256 of the code bytes the node actually serves. */
export async function codeInfo(codeId: number): Promise<{ codeId: string; dataHash: string; bytesHash: string }> {
  const r = await get<{ code_info?: { code_id: string; data_hash: string }; data?: string }>(`/cosmwasm/wasm/v1/code/${codeId}`)
  if (typeof r?.code_info?.data_hash !== 'string' || typeof r.code_info.code_id !== 'string' || typeof r.data !== 'string') throw new Malformed('malformed code record')
  const bytes = Uint8Array.from(atob(r.data), (c) => c.charCodeAt(0))
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return { codeId: r.code_info.code_id, dataHash: r.code_info.data_hash.toLowerCase(), bytesHash: [...digest].map((b) => b.toString(16).padStart(2, '0')).join('') }
}

export async function balance(address: string): Promise<bigint> {
  const r = await get<{ balance?: { denom?: string; amount?: string } }>(
    `/cosmos/bank/v1beta1/balances/${address}/by_denom?denom=${NETWORK.denom}`,
  )
  if (r?.balance?.denom !== NETWORK.denom || !/^\d+$/.test(r.balance.amount ?? '')) throw new Malformed(`malformed balance: expected a whole amount of ${NETWORK.denom}`)
  return BigInt(r.balance.amount!)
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
    .filter((e) => e.type === 'wasm' && Array.isArray(e.attributes) && e.attributes.some((a) => a.key === '_contract_address' && a.value === contract))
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
    if (event.type !== 'transfer' || !Array.isArray(event.attributes)) continue
    const a = Object.fromEntries(event.attributes.map((x) => [x.key, x.value]))
    if (a.sender === DEPLOYMENT.contract && /^\d+$/.test(a.amount?.slice(0, -NETWORK.denom.length) ?? '') && a.amount.endsWith(NETWORK.denom)) {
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

/** Only a confirmed missing-DID answer means "no ME ID". Anything else is the provider, and says so. */
export function lookupError(e: unknown): string {
  if (e instanceof ChainUnavailable) return `${e.message}. Nothing is shown, and this says nothing about the wallet.`
  if (/codespace: did, code: 111/.test(String((e as Error)?.message))) return 'This wallet has no ME ID on ME Hub testnet. Claim one from the ME faucet, then look it up again.'
  return 'The node could not answer this lookup just now. That is a provider error, not a missing ME ID.'
}
