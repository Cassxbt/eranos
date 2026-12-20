import { useMemo, useState } from 'react'
import { units, UNIT } from './chain'
import { nameOf } from './history'
import { Ring } from './Ring'
import { patterns, scheduledRepayments, simulate, type Miss } from './simulate'
import type { CircleView } from './types'
import demo from './demo-members.json'

const DIDS = demo.map((m) => m.did)
const DARA = 3
const CONTRIBUTION = 10n * UNIT
/** The limits all five approved on chain for Circle 1, in units; only Dara's is varied here. */
const RECORDED = [2n, 2n, 2n, 2n, 0n]
const RECORDED_Q = RECORDED[DARA]

type Scenario = 'healthy' | 'ada' | 'worst'
const SCENARIOS: [Scenario, string][] = [
  ['healthy', 'Everyone repays'],
  ['ada', 'Only Ada misses'],
  ['worst', 'Worst case for Dara'],
]

const minOf = (a: bigint, b: bigint) => (a < b ? a : b)
const n = (v: bigint) => units(v)
const word = (v: bigint) => (v === 1n ? 'unit' : 'units')

/** Every outcome for one limit, computed by the contract's settlement rules over all 64 repayment patterns. */
function model(q: bigint) {
  const limits = RECORDED.map((v, i) => (i === DARA ? q : v) * UNIT)
  const possible = scheduledRepayments(limits)
  const runs = patterns(possible).map((misses) => ({ misses, sim: simulate(DIDS, limits, CONTRIBUTION, misses) }))
  const worst = runs.reduce((a, b) => (b.sim.unpaid[DARA] > a.sim.unpaid[DARA] ? b : a))
  const adaMisses = possible.filter((m) => m.debtor === 0)
  const ada = { misses: adaMisses, sim: simulate(DIDS, limits, CONTRIBUTION, adaMisses) }
  return { limits, runs: runs.length, healthy: runs[0], ada, worst }
}

/** The advances that actually happen in a simulated run, with the ones never repaid in coral. */
function outcomeView(limits: bigint[], misses: Miss[], drew: boolean[]): CircleView {
  const debts: CircleView['debts'] = []
  for (let j = 1; j < limits.length; j++) {
    for (let i = 0; i < j; i++) {
      const x = minOf(limits[i], limits[j])
      if (x > 0n && drew[i]) debts.push({ debtor: i, creditor: j, amount: x.toString(), overdue: misses.some((m) => m.debtor === i && m.round === j) })
    }
  }
  const seat = (did: string, i: number) => ({
    did,
    controller: '',
    limit: limits[i].toString(),
    advance: '0',
    reserved: '0',
    drawn: '0',
    saved: '0',
    deposits: 0,
    deposited: false,
    repaid: false,
    skipped: false,
    exited: false,
  })
  return { circle: { id: 1, contribution: CONTRIBUTION.toString(), interval_secs: 0, round: 0, cutoff: 0, savings_only: false, pending: '0', seats: DIDS.map(seat) }, debts, finished: false }
}

export function Choose() {
  const [q, setQ] = useState(0n)
  const [scenario, setScenario] = useState<Scenario>('ada')
  const m = useMemo(() => model(q), [q])
  const base = useMemo(() => model(RECORDED_Q), [])
  const chosen = m[scenario]
  const sim = chosen.sim
  const lent = [0, 1, 2].map((i) => minOf(m.limits[i], m.limits[DARA])).reduce((s, v) => s + v, 0n)
  const recorded = q === RECORDED_Q

  return (
    <section className="choose" aria-labelledby="choose-title" id="choose">
      <div className="choose-copy">
        <p className="kicker">{recorded ? 'Recorded terms' : 'Simulation'} / Dara's seat</p>
        <h2 id="choose-title">
          How much would
          <br />
          <em>you share?</em>
        </h2>
        <p className="intro">
          You are Dara, fourth of five. You save 30 units before your turn. Choose how much Ada, Ben and Chi may each borrow from your savings. In this order you
          get no early payout either way.
        </p>
        <fieldset className="limits">
          <legend className="sr-only">Your limit per earlier member, in units</legend>
          {[0n, 1n, 2n].map((v) => (
            <label key={v.toString()} className={q === v ? 'on' : ''}>
              <input type="radio" name="dara-limit" checked={q === v} onChange={() => setQ(v)} />
              <span className="limit-value">{v.toString()}</span>
              <span className="sr-only"> {word(v)} per person</span>
            </label>
          ))}
        </fieldset>
        <p className="small" aria-live="polite">
          {q === 0n
            ? 'Zero: nobody may borrow from you, so all 30 stay yours for your own turn.'
            : `${q} ${word(q)} per person. Up to ${n(lent)} of your 30 can go to earlier members; at least ${n(30n * UNIT - lent)} stay outside any advance.`}
        </p>
        <p className="small">
          {recorded ? (
            <>
              These are the limits all five approved on chain for Circle 1.{' '}
              <button className="link" onClick={() => setQ(0n)}>
                Compare with 0
              </button>
            </>
          ) : (
            <>
              A different limit would need a new proposal that every member approves again; the recorded agreement stays as it is.{' '}
              <button className="link" onClick={() => setQ(RECORDED_Q)}>
                See the terms they actually approved
              </button>
            </>
          )}
        </p>
      </div>

      <div className="choose-results">
        <div className="rows" aria-live="polite" aria-atomic="true">
          <div className="row">
            Ada receives early <output>{n(m.healthy.sim.advances[0])}</output>
          </div>
          <div className="row">
            You receive if only Ada misses <output>{n(m.ada.sim.payouts[DARA])}</output>
          </div>
          <div className="row">
            You receive if all three miss <output>{n(m.worst.sim.payouts[DARA])}</output>
          </div>
          <div className="row row-risk">
            Your maximum unpaid principal <output>{n(m.worst.sim.unpaid[DARA])}</output>
          </div>
          <div className="row">
            Your early payout <output>0</output>
          </div>
        </div>
        {!recorded && (
          <p className="compare" aria-live="polite">
            Against the recorded {n(RECORDED_Q * UNIT)}: Ada receives {n(base.healthy.sim.advances[0])} → {n(m.healthy.sim.advances[0])} early. Your maximum unpaid
            principal {m.worst.sim.unpaid[DARA] < base.worst.sim.unpaid[DARA] ? 'falls' : 'moves'} from {n(base.worst.sim.unpaid[DARA])} to {n(m.worst.sim.unpaid[DARA])}.
            Your early payout stays 0.
          </p>
        )}
        <p className="small">
          You receive 30 if everyone repays. This is a bounded comparison, not a forecast: it assumes every member saves on time, keeps an active ME ID and stays in
          the circle, and it excludes network fees, exits and late repayments. Each unit is 100,000 umec. The figures apply the contract's own settlement
          rules to every combination of missed repayments ({m.runs} distinct at this limit) and match 192 runs of the contract itself.
        </p>

        <details className="choose-detail">
          <summary>Every member, case by case</summary>
          <div className="segmented" role="radiogroup" aria-label="Repayment case">
            {SCENARIOS.map(([value, label]) => (
              <label key={value} className={scenario === value ? 'on' : ''}>
                <input type="radio" name="dara-case" checked={scenario === value} onChange={() => setScenario(value)} />
                {label}
              </label>
            ))}
          </div>
          <div className="table-scroll" tabIndex={0} aria-label="Outcome per member">
            <table className="ledger">
              <thead>
                <tr>
                  <th>Member</th>
                  <th>Limit</th>
                  <th>Agreed early</th>
                  <th>Actually advanced</th>
                  <th>Receives on their turn</th>
                </tr>
              </thead>
              <tbody>
                {DIDS.map((did, i) => (
                  <tr key={did} className={i === DARA ? 'ledger-me' : ''}>
                    <td>
                      {nameOf(did)}
                      {i === DARA ? ' (you)' : ''}
                    </td>
                    <td className="mono">{n(m.limits[i])}</td>
                    <td className="mono">{n(sim.advances[i])}</td>
                    <td className="mono">{sim.drew[i] ? n(sim.advances[i]) : '0'}</td>
                    <td className="mono">
                      {n(sim.payouts[i])}
                      {sim.unpaid[i] > 0n && <span className="warn"> · {n(sim.unpaid[i])} unpaid</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="choose-ring">
            <Ring
              view={outcomeView(m.limits, chosen.misses, sim.drew)}
              nameOf={nameOf}
              focus={DIDS[DARA]}
              blocked={new Set()}
              size={420}
              center={{ k: 'advanced early', v: n(sim.drew.reduce((s, d, i) => (d ? s + sim.advances[i] : s), 0n)), s: 'units in this case' }}
            />
            <p className="small">Each line is an advance that happens in this case, pointing to the member it is owed to. Coral: never repaid.</p>
          </div>
        </details>
      </div>
    </section>
  )
}
