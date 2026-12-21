/**
 * Transactions that may have reached the network but are not yet reconciled. A record is written before
 * the broadcast, keyed by the locally computed hash, so a lost response, a reload or another tab can
 * still find the outcome. It holds no signed bytes or keys: only what is needed to look the receipt up
 * and to judge it against the reviewed intent.
 */
import { obligation, type Intent } from './intent'

export interface PendingRecord {
  hash: string
  key: string
  obligation: string
  /** "unconfirmed" until the node acknowledges the broadcast: a lost answer leaves it here, possibly sent. */
  delivery: 'unconfirmed' | 'accepted'
  /** The signer's account sequence the transaction used: once the account has moved past it without this hash, it can never be included. */
  sequence?: string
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

/** Storage that cannot be read or written; the signer refuses to send without a durable record. */
export class StorageUnavailable extends Error {}

const wellFormed = (r: Partial<PendingRecord>): r is PendingRecord =>
  typeof r?.hash === 'string' && /^[0-9A-F]{64}$/.test(r.hash) && typeof r.payer === 'string' && typeof r.chainId === 'string' && typeof r.contract === 'string' && !!r.msg && typeof r.msg === 'object' && Object.keys(r.msg).length === 1 && typeof r.funds === 'string' && /^\d+$/.test(r.funds)

/** Every readable record. A malformed entry is kept out of the list (it can never authorize anything) but not deleted. */
export function readPending(): PendingRecord[] {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? '[]')
    if (!Array.isArray(v)) return []
    return v.filter(wellFormed).flatMap((r) => {
      try {
        return [{ ...r, delivery: r.delivery ?? 'unconfirmed', obligation: r.obligation ?? obligation(r.chainId, r.contract, r.payer, r.msg) }]
      } catch {
        return []
      }
    })
  } catch {
    return []
  }
}

function write(records: PendingRecord[]) {
  try {
    localStorage.setItem(STORE, JSON.stringify(records))
  } catch (e) {
    throw new StorageUnavailable(`This browser would not save the record of the transaction (${(e as Error).name}).`)
  }
  window.dispatchEvent(new Event('eranos-pending'))
}

/** True when an unresolved transaction for the same obligation is already recorded, here or in another tab. */
export function pendingFor(obligationKey: string): boolean {
  return readPending().some((r) => r.obligation === obligationKey)
}

export function markAccepted(hash: string) {
  try {
    write(readPending().map((r) => (r.hash === hash ? { ...r, delivery: 'accepted' } : r)))
  } catch {
    // The record stays "unconfirmed", which only makes the status more cautious.
  }
}

export function addPending(intent: Intent, hash: string, sequence: bigint) {
  const record: PendingRecord = {
    hash,
    key: intent.key,
    obligation: intent.obligation,
    delivery: 'unconfirmed',
    sequence: sequence.toString(),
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
