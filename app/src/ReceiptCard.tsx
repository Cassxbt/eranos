import { useState } from 'react'
import { explorerTx, nodeTx, units } from './chain'
import { NAMES, secondsOf, utc, type Check } from './recording'
import { checkAgain } from './useReceiptCheck'
import type { RecordedStep } from './verify'

const EFFECT: Record<string, string> = {
  saved: 'own savings',
  repaid: 'repaid this turn',
  drawn: 'advanced',
  credited: 'credited in total',
  amount: 'amount',
  remaining: 'still owed after',
}

function effect(step: RecordedStep): string[] {
  const w = step.wasm
  const out: string[] = []
  for (const [k, label] of Object.entries(EFFECT)) if (w[k] !== undefined) out.push(`${label} ${units(w[k])}`)
  if (w.draw_refused) out.push(`advance withheld: ${w.draw_refused}`)
  if (w.missed) out.push(`missed repayment recorded for seat ${Number(w.missed) + 1}`)
  if (w.savings_only === 'true') out.push('circle is now savings-only')
  return out
}

/** One recorded transaction, readable without the explorer: what was asked, who signed and paid, what the contract did. */
export function ReceiptCard({ step, check, id }: { step: RecordedStep; check: Check; id?: string }) {
  const [copied, setCopied] = useState<string | null>(null)
  const who = NAMES.get(step.signer) ?? 'a wallet with no ME ID'
  const [action, body] = Object.entries(step.msg)[0]
  return (
    <article className="receipt-card" id={id} aria-label={`Receipt for ${step.label}`}>
      <header>
        <p className="kicker">Recorded receipt</p>
        <h3>{step.label}</h3>
        <p className={`receipt-check receipt-check-${check.state}`} role="status">
          {check.state === 'checking' && 'Checking this receipt against the public ME Hub node…'}
          {check.state === 'matches' && `The public node's receipt matches this recording, block ${check.height.toLocaleString()}.`}
          {check.state === 'differs' && `The public node's receipt differs from this recording: ${check.detail}`}
          {check.state === 'unavailable' && (
            <>
              Showing the recorded copy. The public node could not be reached just now ({check.detail}).{' '}
              <button className="inline-link" onClick={checkAgain}>
                Check again
              </button>
            </>
          )}
        </p>
      </header>
      <dl>
        <dt>Transaction</dt>
        <dd className="mono wrap">{step.txhash}</dd>
        <dt>Block and time</dt>
        <dd className="mono">
          {step.height.toLocaleString()} · {utc(secondsOf(step.time))} UTC, {step.time.slice(0, 10)}
        </dd>
        <dt>Signed and paid by</dt>
        <dd>
          {who} <span className="mono dim wrap">{step.signer}</span>
        </dd>
        <dt>Asked the contract</dt>
        <dd className="mono wrap">
          {action} {JSON.stringify(body)}
        </dd>
        <dt>Amount attached</dt>
        <dd>{step.funds === '0' ? 'none' : `${units(step.funds)} units · ${BigInt(step.funds).toLocaleString('en-US')} umec`}</dd>
        <dt>Outcome</dt>
        <dd>{step.expect === 'refused' ? `Refused by the contract (code ${step.code}): ${step.reason}. Nothing moved.` : `Succeeded. ${effect(step).join('; ')}.`}</dd>
        <dt>Network fee</dt>
        <dd>
          {(step.fee ?? 0).toLocaleString('en-US')} umec, paid by {who}
          {step.expect === 'refused' ? ', charged although the call was refused' : ''}
        </dd>
      </dl>
      <p className="receipt-links">
        <a href={nodeTx(step.txhash)} target="_blank" rel="noreferrer">
          Raw node JSON
        </a>
        <a href={explorerTx(step.txhash)} target="_blank" rel="noreferrer">
          ME testnet explorer
        </a>
        <button
          className="link"
          onClick={() =>
            navigator.clipboard.writeText(step.txhash).then(
              () => setCopied('Hash copied'),
              () => setCopied('Copy failed: select the hash above'),
            )
          }
        >
          Copy hash
        </button>
        <span role="status" className="dim small">
          {copied}
        </span>
      </p>
    </article>
  )
}
