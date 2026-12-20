import { useEffect, useState } from 'react'
import { DEPLOYMENT, NETWORK, explorerTx, nodeTx, shortHash } from './chain'
import { PINNED, RECORDED, loadInputs, receiptsFor } from './proof-load'
import { GROUPS, TAMPERS, tamper, verify, type Check, type Inputs, type Result, type Status, type Tamper } from './verify'

const WORD: Record<Status, string> = { pass: 'Verified', mismatch: 'Mismatch', incomplete: 'Incomplete' }
const SYMBOL: Record<Status, string> = { pass: '✓', mismatch: '✗', incomplete: '?' }

function Chip({ status, children }: { status: Status; children?: React.ReactNode }) {
  return (
    <span className={`chip chip-${status}`}>
      <span aria-hidden>{SYMBOL[status]}</span> {children ?? (status === 'pass' ? 'pass' : status)}
    </span>
  )
}

export function Receipt({ hash }: { hash: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <span className="receipt">
      <a className="mono small" href={explorerTx(hash)} target="_blank" rel="noreferrer" title="Meta Earth testnet explorer">
        {shortHash(hash)}
      </a>
      <a className="small dim" href={nodeTx(hash)} target="_blank" rel="noreferrer" title="Raw receipt from the public ME Hub node">
        JSON
      </a>
      <button
        className="link small dim"
        onClick={() => navigator.clipboard.writeText(hash).then(() => setCopied(true))}
        aria-label={`Copy transaction hash ${hash}`}
      >
        {copied ? 'copied' : 'copy'}
      </button>
    </span>
  )
}

function CheckTable({ checks }: { checks: Check[] }) {
  return (
    <table className="checks">
      <thead>
        <tr>
          <th>Check</th>
          <th>Result</th>
          <th>Detail</th>
        </tr>
      </thead>
      <tbody>
        {checks.map((c, i) => (
          <tr key={i} className={c.status === 'mismatch' ? 'row-bad' : c.status === 'incomplete' ? 'row-warn' : ''}>
            <td>
              {c.label}
              {c.tx && (
                <>
                  {' '}
                  <Receipt hash={c.tx} />
                </>
              )}
            </td>
            <td>
              <Chip status={c.status} />
            </td>
            <td className="small">{c.detail}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** The decisive receipts, shown while the full verification is still reading. */
function Decisive({ inputs }: { inputs: Pick<Inputs, 'receipts'> }) {
  return (
    <ol className="story">
      {RECORDED.filter((s) => s.key).map((s) => {
        const r = inputs.receipts[s.txhash]
        const status: Status = !r ? 'incomplete' : !r.ok ? 'incomplete' : (r.value.code !== 0) === (s.expect === 'refused') ? 'pass' : 'mismatch'
        return (
          <li key={s.txhash} className="story-key">
            <span className="story-label">{s.label}</span>
            <Chip status={status}>{!r ? 'reading' : !r.ok ? 'unavailable' : r.value.code !== 0 ? 'refused on chain' : 'included'}</Chip>
            <Receipt hash={s.txhash} />
            {r?.ok && <span className="small dim">block {Number(r.value.height).toLocaleString()}</span>}
          </li>
        )
      })}
    </ol>
  )
}

export function ProofPage() {
  const [inputs, setInputs] = useState<Inputs | null>(null)
  const [early, setEarly] = useState<Pick<Inputs, 'receipts'> | null>(null)
  const [mode, setMode] = useState<Tamper>('none')
  const [result, setResult] = useState<Result | null>(null)
  const [base, setBase] = useState<Result | null>(null)

  useEffect(() => {
    let live = true
    receiptsFor(RECORDED.filter((s) => s.key)).then((receipts) => live && setEarly({ receipts }))
    loadInputs().then((i) => live && setInputs(i))
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (!inputs) return
    let live = true
    verify(tamper(inputs, mode)).then((r) => live && setResult(r))
    if (mode === 'none') verify(inputs).then((r) => live && setBase(r))
    return () => {
      live = false
    }
  }, [inputs, mode])

  const pass = result ? result.checks.filter((c) => c.status === 'pass').length : 0
  const verdict = result?.verdict

  return (
    <div className="page">
      <section className="page-head rise">
        <p className="eyebrow">Proof · no wallet, no login</p>
        <h1>
          Recompute it <em>yourself.</em>
        </h1>
        <p className="lede">
          This page reads the deployment, the contract's complete history and its live state from a public ME Hub node. It checks the code against the
          published build, every agreement against its approvals, every recorded transaction against its receipt, and replays every payment with its own
          arithmetic. One result covers all of it.
        </p>
      </section>

      <section className={`verdict-hero rise rise-2 verdict-hero-${verdict ?? 'reading'}`} aria-live="polite">
        <div className="verdict-figure">
          <span className="verdict-word">{verdict ? WORD[verdict] : 'Reading…'}</span>
          <span className="micro">
            {result ? `${pass} of ${result.checks.length} checks pass` : 'reading the full history'}
            {inputs?.window ? ` · live state at block ${inputs.window.to.toLocaleString()}` : ''}
          </span>
          {result && result.reasons.length > 0 && (
            <ul className="verdict-reasons">
              {result.reasons.slice(0, 3).map((c, i) => (
                <li key={i}>
                  <strong>{GROUPS.find(([g]) => g === c.group)?.[1]}:</strong> {c.label}, {c.detail}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="verdict-controls">
          <p className="micro">Tamper with the evidence. The verdict must break.</p>
          <div className="segmented" role="radiogroup" aria-label="Evidence manipulation">
            {TAMPERS.map(([value, label]) => (
              <label key={value} className={mode === value ? 'on' : ''}>
                <input type="radio" name="tamper" checked={mode === value} onChange={() => setMode(value)} disabled={!inputs} />
                {label}
              </label>
            ))}
          </div>
          {mode !== 'none' && result && (
            <p className={result.verdict === 'mismatch' ? 'ok' : 'warn'}>
              {result.verdict === 'mismatch' ? 'Manipulation detected, as it must be. Choose “As read from chain” to restore.' : 'Manipulation not detected: the verifier is broken.'}
            </p>
          )}
          {result && (
            <div className="group-row">
              {GROUPS.map(([g, label]) => (
                <Chip key={g} status={result.groups[g]}>
                  {label}
                </Chip>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="section proof-section">
        <h2>Decisive transactions</h2>
        {early ? <Decisive inputs={early} /> : <div className="skeleton band-skeleton" aria-label="Reading receipts" />}
      </section>

      {result &&
        GROUPS.map(([g, label]) => {
          const checks = result.checks.filter((c) => c.group === g)
          if (!checks.length) return null
          return (
            <section key={g} className="section proof-section">
              <div className="proof-head">
                <h2>{label}</h2>
                <Chip status={result.groups[g]} />
              </div>
              {g === 'deployment' && (
                <p className="dim small mono">
                  {NETWORK.chainId} · {DEPLOYMENT.contract} · code {PINNED.codeId}
                </p>
              )}
              <CheckTable checks={checks} />
            </section>
          )
        })}

      <section className="section proof-section">
        <h2>What this proves, and what it does not</h2>
        <p className="dim small">
          State and receipts come from a public node, which is trusted to report what the chain holds; this is an application-level replay, not
          light-client verification. Which ME ID a wallet held at a past block is taken from the contract's own events, because ME Hub keeps no
          history of identity records; a draw refused because an ME ID could not be confirmed is marked incomplete rather than verified.
          {base && mode !== 'none' && base.verdict === 'pass' && ' The untouched evidence verifies.'}
        </p>
      </section>
    </div>
  )
}
