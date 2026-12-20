import { useEffect, useState } from 'react'
import { DEPLOYMENT, NETWORK, explorerTx, forgetReceipts, nodeTx, shortHash } from './chain'
import { PINNED, RECORDED, loadInputs, receiptsFor } from './proof-load'
import { GROUPS, TAMPERS, judgeReceipt, tamper, verify, type Check, type Inputs, type Result, type Status, type Tamper } from './verify'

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
  const [copied, setCopied] = useState<string | null>(null)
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
        onClick={() =>
          navigator.clipboard.writeText(hash).then(
            () => setCopied('copied'),
            () => setCopied('copy failed'),
          )
        }
        aria-label={`Copy transaction hash ${hash}`}
      >
        {copied ?? 'copy'}
      </button>
      <span className="sr-only" role="status">
        {copied ? `Hash ${copied}` : ''}
      </span>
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
        const judged = r ? judgeReceipt(s, r, PINNED) : undefined
        const status: Status = judged?.status ?? 'incomplete'
        return (
          <li key={s.txhash} className="story-key">
            <span className="story-label">{s.label}</span>
            <Chip status={status}>{!r ? 'reading' : !r.ok ? 'unavailable' : status === 'pass' ? (s.expect === 'refused' ? 'refused as recorded' : 'matches the recording') : 'differs from the recording'}</Chip>
            <Receipt hash={s.txhash} />
            {r?.ok && <span className="small dim">block {Number(r.value.height).toLocaleString()}</span>}
          </li>
        )
      })}
    </ol>
  )
}

type Run = { phase: 'reading' } | { phase: 'done'; inputs: Inputs } | { phase: 'failed'; error: string }

export function ProofPage() {
  const [attempt, setAttempt] = useState(0)
  const [run, setRun] = useState<Run>({ phase: 'reading' })
  const [early, setEarly] = useState<Pick<Inputs, 'receipts'> | null>(null)
  const [mode, setMode] = useState<Tamper>('none')
  // Each result is tagged with the evidence and manipulation it was computed for; a late one for an earlier choice is never shown.
  const [verdict, setVerdict] = useState<{ inputs: Inputs; mode: Tamper; result?: Result; error?: string } | null>(null)
  const [base, setBase] = useState<Result | null>(null)

  useEffect(() => {
    let live = true
    // The decisive receipts go first; the full read, with the large code download, starts once they are in.
    const early = receiptsFor(RECORDED.filter((s) => s.key)).then((receipts) => live && setEarly({ receipts }))
    early.then(loadInputs).then(
      (inputs) => live && setRun({ phase: 'done', inputs }),
      (e) => live && setRun({ phase: 'failed', error: String((e as Error)?.message ?? e) }),
    )
    return () => {
      live = false
    }
  }, [attempt])

  const inputs = run.phase === 'done' ? run.inputs : null
  useEffect(() => {
    if (!inputs) return
    let live = true
    verify(tamper(inputs, mode)).then(
      (result) => live && setVerdict({ inputs, mode, result }),
      (e) => live && setVerdict({ inputs, mode, error: String((e as Error)?.message ?? e) }),
    )
    if (mode === 'none') verify(inputs).then((r) => live && setBase(r), () => live && setBase(null))
    return () => {
      live = false
    }
  }, [inputs, mode])

  const retry = () => {
    forgetReceipts()
    setRun({ phase: 'reading' })
    setEarly(null)
    setVerdict(null)
    setBase(null)
    setAttempt((a) => a + 1)
  }

  const current = verdict && verdict.inputs === inputs && verdict.mode === mode ? verdict : null
  const result = current?.result ?? null
  const failure = run.phase === 'failed' ? run.error : current?.error
  const status: Status | undefined = failure ? 'incomplete' : result?.verdict
  const pass = result ? result.checks.filter((c) => c.status === 'pass').length : 0
  const scopeLine = (scope: 'recording' | 'current') => {
    const checks = result?.checks.filter((c) => c.scope === scope) ?? []
    return `${checks.filter((c) => c.status === 'pass').length} of ${checks.length}`
  }

  return (
    <div className="page">
      <section className="page-head rise">
        <p className="eyebrow">Proof · no wallet, no login</p>
        <h1>
          Recompute it <em>yourself.</em>
        </h1>
        <p className="lede">
          This page reads the deployment, the contract's complete history and its current state from a public ME Hub node ({NETWORK.lcd.replace('https://', '')}). It
          checks the code bytes against the published build, every agreement against its approvals, every recorded transaction against its receipt, and
          replays every payment with its own arithmetic. It is a replay against one public provider, not independent consensus verification.
        </p>
      </section>

      <section className={`verdict-hero rise rise-2 verdict-hero-${status ?? 'reading'}`} aria-live="polite" aria-busy={!status}>
        <div className="verdict-figure">
          <span className="verdict-word">{status ? WORD[status] : 'Reading…'}</span>
          <span className="micro">{result ? `${pass} of ${result.checks.length} checks pass` : failure ? 'the evidence could not be processed' : 'reading the deployment, history and receipts'}</span>
          {result && (
            <dl className="verdict-scopes">
              <dt>Recorded run · blocks {PINNED.instantiateHeight.toLocaleString()}–{PINNED.end.toLocaleString()}</dt>
              <dd>
                <Chip status={result.scopes.recording}>{WORD[result.scopes.recording]}</Chip> {scopeLine('recording')}
              </dd>
              <dt>Current state{inputs?.window ? ` · block ${inputs.window.to.toLocaleString()}` : ''}</dt>
              <dd>
                <Chip status={result.scopes.current}>{WORD[result.scopes.current]}</Chip> {scopeLine('current')}
              </dd>
            </dl>
          )}
          {failure && <p className="warn small">{failure}</p>}
          {result && result.reasons.length > 0 && (
            <ul className="verdict-reasons">
              {result.reasons.slice(0, 3).map((c, i) => (
                <li key={i}>
                  <strong>{i === 0 ? 'First decisive finding · ' : ''}{GROUPS.find(([g]) => g === c.group)?.[1]}:</strong> {c.label}, {c.detail}
                  {c.tx && (
                    <>
                      {' '}
                      <Receipt hash={c.tx} />
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
          {(failure || (result && result.verdict === 'incomplete')) && (
            <button className="button button-line" onClick={retry}>
              Read again
            </button>
          )}
        </div>
        <div className="verdict-controls">
          <p className="micro">Tamper with the evidence. The verdict must break.</p>
          <div className="segmented" role="radiogroup" aria-label="Evidence manipulation">
            {TAMPERS.map(([value, label]) => (
              <label key={value} className={mode === value ? 'on' : ''}>
                <input type="radio" name="tamper" checked={mode === value} onChange={() => setMode(value)} disabled={!inputs || inputs.history.ok === false} />
                {label}
              </label>
            ))}
          </div>
          {mode !== 'none' && result && (
            <p className={result.verdict === 'mismatch' ? 'ok' : 'warn'} role="status">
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
          State and receipts come from one public node, which is trusted to report what the chain holds; this is an application-level replay, not
          light-client or consensus verification. The recorded run is fixed at block {PINNED.end.toLocaleString()}; later activity on the contract changes only the
          current state. Receipts never change once included, so each is read once per visit and shared between pages; Read again forgets them. Which ME ID a wallet held at a past block is taken from the contract's own events, because ME Hub keeps no
          history of identity records; a draw refused because an ME ID could not be confirmed is marked incomplete rather than verified.
          {base && mode !== 'none' && base.verdict === 'pass' && ' The untouched evidence verifies.'}
        </p>
      </section>
    </div>
  )
}
