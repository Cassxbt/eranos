/**
 * Transactions that may have reached the network but are not yet reconciled. A record is written before
 * the broadcast, keyed by the locally computed hash, so a lost response, a reload or another tab can
 * still find the outcome. It holds no signed bytes or keys: only what is needed to look the receipt up
 * and to judge it against the reviewed intent.
 */
import type { Intent } from './intent'

export interface PendingRecord {
  hash: string
  key: string
  chainId: string
  contract: string
  payer: string
  kind: Intent['kind']
  title: string
  msg: Record<string, unknown>
  funds: string
  denom: string
  at: number
}

const STORE = 'eranos.pending.v1'

export function readPending(): PendingRecord[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    return Array.isArray(v) ? v : []
  } catch {
    return []
  }
}

function write(records: PendingRecord[]) {
  localStorage.setItem(STORE, JSON.stringify(records))
  window.dispatchEvent(new Event('eranos-pending'))
}

export function addPending(intent: Intent, hash: string) {
  const record: PendingRecord = {
    hash,
    key: intent.key,
    chainId: intent.chainId,
    contract: intent.contract,
    payer: intent.payer,
    kind: intent.kind,
    title: intent.title,
    msg: intent.msg as Record<string, unknown>,
    funds: intent.funds.toString(),
    denom: intent.denom,
    at: Date.now(),
  }
  write([...readPending().filter((r) => r.hash !== hash), record])
}

export function removePending(hash: string) {
  write(readPending().filter((r) => r.hash !== hash))
}

/** Subscribes to changes from this tab and from others. */
export function onPendingChange(listener: () => void): () => void {
  const onStorage = (e: StorageEvent) => e.key === STORE && listener()
  window.addEventListener('eranos-pending', listener)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener('eranos-pending', listener)
    window.removeEventListener('storage', onStorage)
  }
}
