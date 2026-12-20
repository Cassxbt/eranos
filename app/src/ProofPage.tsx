import { useEffect, useMemo, useState } from 'react'
import {
  DEPLOYMENT,
  NETWORK,
  balance,
  codeChecksum,
  contractHistory,
  explorerTx,
  shortHash,
  smart,
  txByHash,
  units,
  type TxResponse,
} from './chain'
import { custodyOf, normalize, replay, tamper, type Check, type ReplayTx, type Tamper, type Terms } from './replay'
import type { AccountView, CircleView, CustodyView, ProposalView } from './types'
import evidence from './evidence.json'

type Mark = 'recomputed' | 'mismatch' | 'unverifiable' | 'unavailable'

const SYMBOL: Record<Mark, string> = { recomputed: '✓', mismatch: '✗', unverifiable: '?', unavailable: '–' }

function StatusChip({ mark, children }: { mark: Mark; children?: React.ReactNode }) {
  return (
    <span className={`chip chip-${mark}`}>
      <span aria-hidden>{SYMBOL[mark]}</span> {children ?? mark}
    </span>
  )
}

interface StoryStep {
  label: string
  txhash: string
  expect: 'ok' | 'refused'
  key?: boolean
}

interface Loaded {
  checksum: string
  admin: string
  story: { step: StoryStep; tx?: TxResponse; error?: string }[]
  txs: ReplayTx[]
  fetched: number
  total: number
  terms: Map<number, Terms>
  dids: Map<string, string>
  live: { circles: CircleView[]; accounts: AccountView[]; custody: CustodyView; bank: bigint }
}

async function loadEverything(): Promise<Loaded> {
  const [checksum, info] = await Promise.all([
    codeChecksum(DEPLOYMENT.codeId),
    fetch(`${NETWORK.lcd}/cosmwasm/wasm/v1/contract/${DEPLOYMENT.contract}`).then((r) => r.json()),
  ])
  const story = await Promise.all(
    (evidence as StoryStep[]).map(async (step) => {
      try {
        return { step, tx: await txByHash(step.txhash) }
      } catch (e) {
        return { step, error: (e as Error).message }
      }
    }),
  )
  const history = await contractHistory()
  const txs = history.txs.map(normalize).filter((t): t is ReplayTx => !!t)

  const terms = new Map<number, Terms>()
  const dids = new Map<string, string>()
  const circles: CircleView[] = []
  for (let id = 1; id < 50; id++) {
    let p: ProposalView
    try {
      p = await smart<ProposalView>({ proposal: { id } })
    } catch {
      break
    }
    terms.set(id, {
      members: p.proposal.members,
      limits: p.proposal.limits.map(BigInt),
      contribution: BigInt(p.proposal.contribution),
      interval: p.proposal.interval_secs,
    })
    p.proposal.members.forEach((m) => dids.set(m.address, m.did))
    if (p.proposal.locked) circles.push(await smart<CircleView>({ circle: { id } }))
  }
  const allDids = [...new Set([...dids.values()])]
  const accounts = await Promise.all(allDids.map((did) => smart<AccountView>({ account: { did } })))
  const custody = await smart<CustodyView>({ custody: {} })
  const bank = await balance(DEPLOYMENT.contract)
  return {
    checksum,
    admin: info.contract_info?.admin ?? '',
    story,
    txs,
    fetched: history.txs.length,
    total: history.total,
    terms,
    dids,
    live: { circles, accounts, custody, bank },
  }
}

function compareFinal(data: Loaded, state: ReturnType<typeof replay>['state']): Check[] {
  const checks: Check[] = []
  const push = (label: string, ok: boolean, detail: string) => checks.push({ label, status: ok ? 'recomputed' : 'mismatch', detail })
  for (const view of data.live.circles) {
    const r = state.circles.get(view.circle.id)
    if (!r) {
      push(`circle ${view.circle.id}`, false, 'missing from replay')
      continue
    }
    const saved = view.circle.seats.map((s) => s.saved).join(', ')
    const replayed = r.seats.map((s) => s.saved.toString()).join(', ')
    push(`circle ${view.circle.id} savings held per seat`, saved === replayed, `contract [${saved}] · replay [${replayed}]`)
    const debts = view.debts.map((d) => `${d.debtor}>${d.creditor}:${d.amount}${d.overdue ? '!' : ''}`).sort().join(' ')
    const rd = [
      ...[...r.debts].map(([k, v]) => `${k.replace(':', '>')}:${v}`),
      ...[...r.arrears].map(([k, v]) => `${k.replace(':', '>')}:${v}!`),
    ]
      .sort()
      .join(' ')
    push(`circle ${view.circle.id} debts`, debts === rd, debts || 'none')
    push(`circle ${view.circle.id} savings-only flag`, view.circle.savings_only === r.savingsOnly, String(view.circle.savings_only))
  }
  for (const a of data.live.accounts) {
    const used = state.used.get(a.did) ?? 0n
    const claim = state.claimable.get(a.did) ?? 0n
    const blocked = state.blocked.has(a.did)
    push(
      `ME ID ${a.did} ledger`,
      BigInt(a.used) === used && BigInt(a.claimable) === claim && a.blocked === blocked,
      `used ${units(a.used)}/${units(used)} · claimable ${units(a.claimable)}/${units(claim)} · blocked ${a.blocked}`,
    )
  }
  const custody = custodyOf(state)
  push('contract books vs replay', BigInt(data.live.custody.total) === custody, `${data.live.custody.total} vs ${custody} umec`)
  const surplus = BigInt(data.live.custody.surplus ?? '0')
  push(
    'bank balance vs contract books',
    data.live.bank === BigInt(data.live.custody.total) + surplus,
    `${data.live.bank} umec held${surplus > 0n ? `, of which ${surplus} is surplus sent outside any Eranos action` : ''}`,
  )
  return checks
}

export function ProofPage() {
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [mode, setMode] = useState<Tamper>('none')

  useEffect(() => {
    loadEverything()
      .then(setData)
      .catch((e) => setError((e as Error).message))
  }, [])

  const result = useMemo(() => {
    if (!data) return null
    const { state, checks } = replay(tamper(data.txs, mode), data.terms, (a) => data.dids.get(a))
    const final = compareFinal(data, state)
    const all = [...checks, ...final]
    return {
      checks,
      final,
      counts: {
        recomputed: all.filter((c) => c.status === 'recomputed').length,
        mismatch: all.filter((c) => c.status === 'mismatch').length,
        unverifiable: all.filter((c) => c.status === 'unverifiable').length,
      },
    }
  }, [data, mode])

  if (error) return <div className="page"><p className="warn">Could not read ME Hub: {error}. Nothing below is shown as verified.</p></div>
  if (!data || !result) return <div className="page"><div className="skeleton band-skeleton" aria-label="Reading the full history" /></div>

  const checksumOk = data.checksum === DEPLOYMENT.checksum
  const complete = data.fetched === data.total

  return (
    <div className="page">
      <section className="page-head rise">
        <p className="eyebrow">Proof · no wallet, no login</p>
        <h1>
          Recompute it <em>yourself.</em>
        </h1>
        <p className="lede">
          This page reads the contract's complete history from a public ME Hub node, replays every deposit, repayment and settlement with its own
          arithmetic, and compares the result with what the contract reports and what the bank module actually holds.
        </p>
      </section>

      <section className={`verdict-hero rise rise-2 ${result.counts.mismatch ? 'verdict-hero-bad' : ''}`}>
        <div className="verdict-figure">
          <span className="verdict-big mono">
            {result.counts.recomputed}
            <span className="dim">/{result.counts.recomputed + result.counts.mismatch + result.counts.unverifiable}</span>
          </span>
          <span className="micro">{result.counts.mismatch ? `${result.counts.mismatch} mismatched` : 'checks recomputed from chain'}</span>
        </div>
        <div className="verdict-controls">
          <p className="micro">Tamper with the evidence. The verdict must break.</p>
          <div className="segmented" role="radiogroup" aria-label="Evidence manipulation">
            {(
              [
                ['none', 'As read from chain'],
                ['plus-one', '+1 umec on a deposit'],
                ['swap-beneficiary', 'Swap two recipients'],
              ] as [Tamper, string][]
            ).map(([value, label]) => (
              <label key={value} className={mode === value ? 'on' : ''}>
                <input type="radio" name="tamper" checked={mode === value} onChange={() => setMode(value)} />
                {label}
              </label>
            ))}
          </div>
          {mode !== 'none' && (
            <p className={result.counts.mismatch > 0 ? 'ok' : 'warn'}>
              {result.counts.mismatch > 0 ? 'Manipulation detected, as it must be.' : 'Manipulation not detected: the verifier is broken.'}
            </p>
          )}
        </div>
      </section>

      <section className="section proof-section">
        <h2>Deployment</h2>
        <dl className="deploy-facts">
          <dt>Network</dt>
          <dd>{NETWORK.chainId}</dd>
          <dt>Contract</dt>
          <dd className="mono">{DEPLOYMENT.contract}</dd>
          <dt>Code</dt>
          <dd>
            {DEPLOYMENT.codeId} · <span className="mono">{data.checksum.slice(0, 16)}…</span>{' '}
            <StatusChip mark={checksumOk ? 'recomputed' : 'mismatch'}>{checksumOk ? 'matches published build' : 'differs from published build'}</StatusChip>
          </dd>
          <dt>Admin</dt>
          <dd>
            {data.admin ? <span className="mono">{data.admin}</span> : 'none'} <StatusChip mark={data.admin ? 'mismatch' : 'recomputed'}>{data.admin ? 'upgradable' : 'no one can migrate or sweep it'}</StatusChip>
          </dd>
          <dt>History</dt>
          <dd>
            {data.fetched} of {data.total} indexed transactions read{' '}
            <StatusChip mark={complete ? 'recomputed' : 'mismatch'}>{complete ? 'no gaps' : 'gap in pagination'}</StatusChip>
          </dd>
        </dl>
      </section>

      <section className="section proof-section">
        <h2>The story, as recorded on chain</h2>
        <ol className="story">
          {data.story.map(({ step, tx, error }) => {
            const refused = tx && tx.code !== 0
            const asExpected = tx && (step.expect === 'refused' ? refused : !refused)
            return (
              <li key={step.txhash} className={step.key ? 'story-key' : ''}>
                <span className="story-label">{step.label}</span>
                {error ? (
                  <StatusChip mark="unavailable">unavailable</StatusChip>
                ) : (
                  <StatusChip mark={asExpected ? 'recomputed' : 'mismatch'}>{refused ? 'refused on chain' : 'included'}</StatusChip>
                )}
                {tx && refused && <span className="small dim">{tx.raw_log.replace(/^.*?: /, '').slice(0, 140)}</span>}
                <a className="mono small" href={explorerTx(step.txhash)} target="_blank" rel="noreferrer">
                  {shortHash(step.txhash)}
                </a>
                {tx && <span className="small dim">block {Number(tx.height).toLocaleString()}</span>}
              </li>
            )
          })}
        </ol>
      </section>

      <section className="section proof-section">
        <h2>Independent replay</h2>
        <p className="chip-row">
          <StatusChip mark="recomputed">{result.counts.recomputed} recomputed</StatusChip>{' '}
          <StatusChip mark="mismatch">{result.counts.mismatch} mismatched</StatusChip>{' '}
          <StatusChip mark="unverifiable">{result.counts.unverifiable} not checkable from history</StatusChip>
        </p>
        <table className="checks">
          <thead>
            <tr>
              <th>Check</th>
              <th>Result</th>
              <th>Detail</th>
            </tr>
          </thead>
          <tbody>
            {[...result.checks, ...result.final].map((c, i) => (
              <tr key={i} className={c.status === 'mismatch' ? 'row-bad' : ''}>
                <td>
                  {c.label}
                  {c.tx && (
                    <a className="mono small" href={explorerTx(c.tx)} target="_blank" rel="noreferrer">
                      {' '}
                      {shortHash(c.tx)}
                    </a>
                  )}
                </td>
                <td>
                  <StatusChip mark={c.status} />
                </td>
                <td className="small">{c.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="dim small">
          Identity status at a past block cannot be recovered from messages alone; a draw the contract refused for an unverifiable ME ID is marked
          as not checkable rather than green. State is read from a public node, which is trusted for availability, not proven by light-client
          verification.
        </p>
      </section>
    </div>
  )
}
