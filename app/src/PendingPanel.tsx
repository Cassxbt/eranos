import { useEffect, useRef, useState } from 'react'
import { NETWORK, explorerTx, nodeTx, readReceipt, shortHash } from './chain'
import { reconcile, type Outcome } from './intent'
import { onPendingChange, readPending, removePending, type PendingRecord } from './pending'

type Status = { state: 'checking' } | { state: 'waiting' } | { state: 'unknown' } | { state: 'notIncluded' } | Outcome

const POLL_MS = 2500
const POLLS = 30

/**
 * Transactions this wallet may have sent, tracked by their locally computed hash until a receipt is
 * judged against the reviewed intent. Lives outside any one action card, so it survives a member switch,
 * a refresh and a reload. A result is shown under its own title and payer, never under another member.
 */
export function PendingPanel({ payer, onSettled }: { payer: string; onSettled: () => void }) {
  const [records, setRecords] = useState<PendingRecord[]>(() => readPending())
  const [status, setStatus] = useState<Record<string, Status>>({})
  const [done, setDone] = useState<{ title: string; hash: string; outcome: Outcome }[]>([])
  useEffect(() => onPendingChange(() => setRecords(readPending())), [])

  // Every unresolved record is listed with its own payer, so an action blocked by another wallet's record says why.
  const mine = records.filter((r) => r.chainId === NETWORK.chainId).sort((a, b) => Number(b.payer === payer) - Number(a.payer === payer))

  const check = async (r: PendingRecord, polls: number) => {
    setStatus((s) => ({ ...s, [r.hash]: { state: 'checking' } }))
    for (let i = 0; i < polls; i++) {
      if (i > 0) await new Promise((ok) => setTimeout(ok, POLL_MS))
      if (!readPending().some((x) => x.hash === r.hash)) return
      let tx
      try {
        tx = await readReceipt(r.hash)
      } catch (e) {
        if (notFound(e) && (await neverIncluded(r))) {
          setStatus((s) => ({ ...s, [r.hash]: { state: 'notIncluded' } }))
          return
        }
        setStatus((s) => ({ ...s, [r.hash]: { state: 'waiting' } }))
        continue
      }
      const outcome = reconcile({ ...r, funds: BigInt(r.funds) }, r.hash, tx)
      if (outcome.state === 'unreconciled') {
        setStatus((s) => ({ ...s, [r.hash]: outcome }))
        return
      }
      removePending(r.hash)
      setDone((d) => [{ title: r.title, hash: r.hash, outcome }, ...d.filter((x) => x.hash !== r.hash)])
      onSettled()
      return
    }
    const never = await neverIncluded(r)
    setStatus((s) => ({ ...s, [r.hash]: never ? { state: 'notIncluded' } : { state: 'unknown' } }))
  }

  // Each record is checked once per mount: a fresh one is polled, one from an earlier visit gets a single look.
  const started = useRef(new Set<string>())
  useEffect(() => {
    for (const r of mine) {
      if (started.current.has(r.hash)) continue
      started.current.add(r.hash)
      void check(r, Date.now() - r.at < 120_000 ? POLLS : 1)
    }
  })

  if (!mine.length && !done.length) return null
  return (
    <section className="pending" aria-live="polite">
      <p className="micro">Transactions awaiting a receipt</p>
      <ul>
        {mine.map((r) => {
          const s = status[r.hash] ?? { state: 'checking' }
          return (
            <li key={r.hash} className={`pending-row pending-${s.state}`}>
              <strong>{r.title}</strong>
              {r.payer !== payer && <span className="dim small">from another wallet, {shortHash(r.payer)}</span>}
              <span>
                {s.state === 'checking' && (r.delivery === 'accepted' ? 'Sent. Waiting for the receipt…' : 'Possibly sent: the node never confirmed it. Looking for its receipt…')}
                {s.state === 'waiting' && (r.delivery === 'accepted' ? 'Sent. Not indexed yet…' : 'Possibly sent: no receipt yet for the expected hash…')}
                {s.state === 'unknown' && 'Outcome unknown: no receipt yet for the expected hash. Do not send it again until this is checked.'}
                {s.state === 'notIncluded' && 'Not included: the wallet has since used this transaction\'s sequence number for another one, so this one can never be included. Nothing moved and no fee was charged.'}
                {s.state === 'unreconciled' && `Included, but not confirmed as the reviewed action: ${s.note}. It stays held here until you have checked it.`}
              </span>
              <Links hash={r.hash} />
              {(s.state === 'unknown' || s.state === 'unreconciled' || s.state === 'notIncluded') && (
                <span className="pending-actions">
                  {s.state !== 'notIncluded' && (
                    <button className="ghost" onClick={() => check(r, 1)}>
                      Check receipt
                    </button>
                  )}
                  <button className="ghost" onClick={() => removePending(r.hash)} title={s.state === 'unknown' ? 'If it is later included anyway, the contract refuses a repeat of the same deposit, repayment, guarded payment or exit, and a second withdrawal finds nothing to send; a refused repeat still costs its network fee.' : undefined}>
                    {s.state === 'notIncluded' ? 'Clear' : s.state === 'unknown' ? 'I have checked the explorer · clear' : 'I have checked it · clear'}
                  </button>
                </span>
              )}
            </li>
          )
        })}
        {done.map((d) => (
          <li key={d.hash} className={`pending-row pending-${d.outcome.state}`}>
            <strong>{d.title}</strong>
            <span>
              {d.outcome.state === 'reconciled' ? `Done: ${d.outcome.note}.` : `Included but refused by the contract, so no principal moved; the network fee was charged. ${d.outcome.note}`}
            </span>
            <Links hash={d.hash} />
          </li>
        ))}
      </ul>
    </section>
  )
}

const notFound = (e: unknown) => /^404\b|tx not found/i.test(String((e as Error)?.message ?? e))

/**
 * True only when this transaction can never be included: the payer's account has moved past its sequence
 * number, and a read made after that, giving the indexer time to catch up, still finds no such hash.
 */
async function neverIncluded(r: PendingRecord): Promise<boolean> {
  if (!(await sequenceUsed(r))) return false
  await new Promise((ok) => setTimeout(ok, 6000))
  try {
    await readReceipt(r.hash)
    return false
  } catch (e) {
    return notFound(e)
  }
}

async function sequenceUsed(r: PendingRecord): Promise<boolean> {
  if (r.sequence === undefined) return false
  try {
    const res = await fetch(`${NETWORK.lcd}/cosmos/auth/v1beta1/accounts/${r.payer}`, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return false
    const { account } = await res.json()
    const current = (account?.base_account ?? account)?.sequence
    return /^\d+$/.test(String(current)) && BigInt(current) > BigInt(r.sequence)
  } catch {
    return false
  }
}

function Links({ hash }: { hash: string }) {
  return (
    <span className="pending-links mono small">
      {shortHash(hash)} ·{' '}
      <a href={nodeTx(hash)} target="_blank" rel="noreferrer">
        receipt JSON
      </a>{' '}
      ·{' '}
      <a href={explorerTx(hash)} target="_blank" rel="noreferrer">
        explorer
      </a>
    </span>
  )
}
