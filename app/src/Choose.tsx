import { useEffect, useMemo, useState } from 'react'
import { units, UNIT } from './chain'
import { nameOf } from './history'
import { Ring } from './Ring'
import { patterns, scheduledRepayments, simulate, type Miss } from './simulate'
import type { CircleView } from './types'
import demo from './demo-members.json'

const DIDS = demo.map((m) => m.did)
const CONTRIBUTION = 10n * UNIT
/** The limits all five approved on chain for Circle 1, in units; only the chosen seat's is varied here, in a copy. */
const RECORDED = [2n, 2n, 2n, 2n, 0n]
const RECORDED_Q = 2n

type SeatKey = 'ben' | 'dara'
const SEATS: Record<SeatKey, { index: number; name: string; place: string }> = {
  ben: { index: 1, name: 'Ben', place: 'second' },
  dara: { index: 3, name: 'Dara', place: 'fourth' },
}
/** `#/limit?seat=dara` opens Dara's seat; anything else opens Ben's. */
const seatInHash = (): SeatKey => (/[?&]seat=dara(&|$)/i.test(window.location.hash) ? 'dara' : 'ben')
const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

type Scenario = 'healthy' | 'ada' | 'worst'
const SCENARIOS: [Scenario, string][] = [
  ['healthy', 'Everyone repays'],
  ['ada', 'Only Ada misses'],
  ['worst', 'Worst case for you'],
]

const minOf = (a: bigint, b: bigint) => (a < b ? a : b)
const n = (v: bigint) => units(v)
const word = (v: bigint) => (v === 1n ? 'unit' : 'units')

/** Every outcome for one seat and limit, computed by the contract's settlement rules over every repayment pattern. */
function model(seat: number, q: bigint) {
  const limits = RECORDED.map((v, i) => (i === seat ? q : v) * UNIT)
  const possible = scheduledRepayments(limits)
  const runs = patterns(possible).map((misses) => ({ misses, sim: simulate(DIDS, limits, CONTRIBUTION, misses) }))
  const worst = runs.reduce((a, b) => (b.sim.unpaid[seat] > a.sim.unpaid[seat] ? b : a))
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

/** What the seat actually draws early in a run: the agreed advance only if it was paid out. */
const drawn = (sim: { drew: boolean[]; advances: bigint[] }, i: number) => (sim.drew[i] ? sim.advances[i] : 0n)

export function Choose() {
  const [seatKey, setSeatKey] = useState<SeatKey>(seatInHash)
  const [q, setQ] = useState(RECORDED_Q)
  const [scenario, setScenario] = useState<Scenario>('ada')
  useEffect(() => {
    const follow = () => {
      if (!window.location.hash.startsWith('#/limit')) return
      setSeatKey(seatInHash())
      setQ(RECORDED_Q)
      setScenario('ada')
    }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  const seat = SEATS[seatKey]
  const me = seat.index
  const m = useMemo(() => model(me, q), [me, q])
  const base = useMemo(() => model(me, RECORDED_Q), [me])
  const chosen = m[scenario]
  const sim = chosen.sim
  const saved = CONTRIBUTION * BigInt(me)
  const lent = m.limits.slice(0, me).reduce((s, v) => s + minOf(v, m.limits[me]), 0n)
  const borrow = drawn(m.healthy.sim, me)
  const recorded = q === RECORDED_Q
  const pick = (key: SeatKey) => {
    setSeatKey(key)
    setQ(RECORDED_Q)
    setScenario('ada')
    // On the Try a limit route the address names the seat, so a refresh or a shared link opens the same one.
    if (window.location.hash.startsWith('#/limit')) window.history.replaceState(null, '', key === 'dara' ? '#/limit?seat=dara' : '#/limit')
  }

  return (
    <section className="choose" aria-labelledby="choose-title" id="choose">
      <div className="choose-copy">
        <div className="segmented seat-pick" role="radiogroup" aria-label="Whose seat">
          {(Object.keys(SEATS) as SeatKey[]).map((key) => (
            <label key={key} className={seatKey === key ? 'on' : ''}>
              <input type="radio" name="seat" checked={seatKey === key} onChange={() => pick(key)} />
              {SEATS[key].name} · {SEATS[key].place}
            </label>
          ))}
        </div>
        <p className="kicker">
          {recorded ? 'Recorded terms' : 'Simulation'} / {seat.name}'s seat
        </p>
        <h2 id="choose-title">
          How much would
          <br />
          <em>you share?</em>
        </h2>
        {seatKey === 'ben' ? (
          <p className="intro">
            You are Ben, second of five. You save 10 units before your turn. One limit works both ways: it caps what Ada may borrow from you, and what you may
            borrow from Chi and Dara on your turn. Eli lends nothing.
          </p>
        ) : (
          <p className="intro">
            You are Dara, fourth of five. You save 30 units before your turn. Choose how much Ada, Ben and Chi may each borrow from your savings. Eli, the only member
            after you, lends nothing, so you get no early payout at any limit.
          </p>
        )}
        <fieldset className="limits">
          <legend className="sr-only">Your limit, in units</legend>
          {[0n, 1n, 2n].map((v) => (
            <label key={v.toString()} className={q === v ? 'on' : ''}>
              <input type="radio" name="seat-limit" checked={q === v} onChange={() => setQ(v)} />
              <span className="limit-value">{v.toString()}</span>
              <span className="sr-only"> {word(v)} per person</span>
            </label>
          ))}
        </fieldset>
        <p className="small" aria-live="polite">
          {seatKey === 'ben'
            ? q === 0n
              ? 'Zero: Ada borrows nothing from you and you borrow nothing. You withdraw 10 on your turn either way.'
              : `Ada may use ${n(lent)} of your savings, and you may borrow ${n(borrow)} on your turn. If everyone pays, you withdraw ${n(m.healthy.sim.payouts[me])} and repay ${n(borrow)} later. If Ada misses, you withdraw ${n(m.ada.sim.payouts[me])} and she still owes you ${n(m.ada.sim.unpaid[me])}.`
            : q === 0n
              ? `Zero: nobody may borrow from you, so all ${n(saved)} stay yours for your own turn.`
              : `${q} ${word(q)} per person. Up to ${n(lent)} of your ${n(saved)} can go to earlier members; at least ${n(saved - lent)} stay outside any advance.`}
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
        <p className="kicker sim-label">Simulated outcomes · {n(saved)} saved before your turn</p>
        {seatKey === 'ben' ? (
          <div className="rows" aria-live="polite" aria-atomic="true">
            <div className="row">
              Ada receives early <output>{n(m.healthy.sim.advances[0])}</output>
            </div>
            <div className="row">
              You may borrow on your turn <output>{n(borrow)}</output>
            </div>
            <div className="row">
              If everyone repays, you withdraw <output>{n(m.healthy.sim.payouts[me])}</output>
            </div>
            <div className="row">
              If Ada misses, you withdraw <output>{n(m.ada.sim.payouts[me])}</output>
            </div>
            <div className="row row-risk">
              Ada then still owes you <output>{n(m.ada.sim.unpaid[me])}</output>
            </div>
          </div>
        ) : (
          <div className="rows" aria-live="polite" aria-atomic="true">
            <div className="row">
              Ada receives early <output>{n(m.healthy.sim.advances[0])}</output>
            </div>
            <div className="row">
              You receive if only Ada misses <output>{n(m.ada.sim.payouts[me])}</output>
            </div>
            <div className="row">
              You receive if all three miss <output>{n(m.worst.sim.payouts[me])}</output>
            </div>
            <div className="row row-risk">
              Your maximum unpaid principal <output>{n(m.worst.sim.unpaid[me])}</output>
            </div>
            <div className="row">
              Your early payout <output>0</output>
            </div>
          </div>
        )}
        {seatKey === 'dara' && (
          <p className="small">
            Why would Dara lend at all? In a group that runs circles again with the order rotated, her early turn comes in another circle. In a local contract test of
            four separately approved circles where everyone repays, Ada, Ben, Chi and Dara each borrowed 12 in total and lent and recovered 12; Eli, at 0, did neither.
            Each new circle needs every member's approval again.
          </p>
        )}
        {seatKey === 'ben' && borrow > 0n && (
          <p className="small">
            The {n(m.healthy.sim.payouts[me])} includes the {n(borrow)} you borrow: you repay {n(minOf(m.limits[me], m.limits[2]))} to Chi on Chi's turn and{' '}
            {n(minOf(m.limits[me], m.limits[3]))} to Dara on Dara's. If Ada misses, the circle turns savings-only before you draw, so you borrow nothing and owe nothing; the
            difference from {n(m.healthy.sim.payouts[me])} to {n(m.ada.sim.payouts[me])} is {n(borrow)} you could not borrow plus {n(m.ada.sim.unpaid[me])} Ada still owes you.
          </p>
        )}
        {!recorded && (
          <p className="compare" aria-live="polite">
            Against the recorded {n(RECORDED_Q * UNIT)}: Ada receives {n(base.healthy.sim.advances[0])} → {n(m.healthy.sim.advances[0])} early. Your maximum unpaid
            principal {m.worst.sim.unpaid[me] < base.worst.sim.unpaid[me] ? 'falls' : 'moves'} from {n(base.worst.sim.unpaid[me])} to {n(m.worst.sim.unpaid[me])}.{' '}
            {seatKey === 'ben' ? `What you may borrow moves from ${n(drawn(base.healthy.sim, me))} to ${n(borrow)}.` : 'Your early payout stays 0.'}
          </p>
        )}
        <p className="small">
          {seatKey === 'dara' && 'You receive 30 if everyone repays. '}This is a bounded comparison, not a forecast: it assumes every member saves on time, keeps an
          active ME ID and stays in the circle, and it excludes network fees, exits and late repayments. A different limit needs a new proposal that all five approve.
          Each unit is 100,000 umec. The figures apply the contract's own settlement rules to every combination of missed repayments ({m.runs} distinct at this
          limit) and match 192 runs of the contract itself for each seat.{' '}
          {seatKey === 'ben' && (
            <button className="link" onClick={() => document.getElementById('receipts')?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' })}>
              What actually happened to Ben on testnet
            </button>
          )}
        </p>

        <details className="choose-detail">
          <summary>Every member, case by case</summary>
          <div className="segmented" role="radiogroup" aria-label="Repayment case">
            {SCENARIOS.map(([value, label]) => (
              <label key={value} className={scenario === value ? 'on' : ''}>
                <input type="radio" name="seat-case" checked={scenario === value} onChange={() => setScenario(value)} />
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
                  <tr key={did} className={i === me ? 'ledger-me' : ''}>
                    <td>
                      {nameOf(did)}
                      {i === me ? ' (you)' : ''}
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
              focus={DIDS[me]}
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
