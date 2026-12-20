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
/** The limits all five approved on chain for circle 1; only Dara's is varied. */
const RECORDED = [2n, 2n, 2n, 2n, 0n]

type Scenario = 'healthy' | 'ada' | 'worst'
const SCENARIOS: [Scenario, string][] = [
  ['healthy', 'Everyone repays'],
  ['ada', 'Ada never repays'],
  ['worst', 'Worst case for Dara'],
]

const minOf = (a: bigint, b: bigint) => (a < b ? a : b)

/** The advances that actually happen in a simulated run, with the ones never repaid in coral. */
function outcomeView(limits: bigint[], misses: Miss[], drew: boolean[]): CircleView {
  const debts: CircleView['debts'] = []
  for (let j = 1; j < limits.length; j++) {
    for (let i = 0; i < j; i++) {
      const x = minOf(limits[i], limits[j])
      if (x > 0n && drew[i]) debts.push({ debtor: i, creditor: j, amount: x.toString(), overdue: misses.some((m) => m.debtor === i && m.round === j) })
    }
  }
  return {
    circle: {
      id: 1,
      contribution: CONTRIBUTION.toString(),
      interval_secs: 0,
      round: 0,
      cutoff: 0,
      savings_only: false,
      pending: '0',
      seats: DIDS.map((did, i) => ({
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
      })),
    },
    debts,
    finished: false,
  }
}

const names = (seats: number[]) => {
  const list = seats.map((i) => nameOf(DIDS[i]))
  return list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`
}

/** What Dara's choice means in the selected case, generated from the simulated run. */
function sentence(q: bigint, lends: bigint[], sim: ReturnType<typeof simulate>): string {
  if (q === 0n) {
    return 'You save with the group and lend nobody anything. Your full 30 is paid on your turn whatever anyone else does; the earlier members simply receive less early.'
  }
  const could = [0, 1, 2].filter((i) => lends[i] > 0n)
  const drew = could.filter((i) => sim.drew[i])
  const skipped = could.filter((i) => !sim.drew[i])
  const owing = [...sim.state.circles.get(1)!.arrears].filter(([k]) => Number(k.split(':')[1]) === DARA).map(([k]) => Number(k.split(':')[0]))
  const parts = [`You let ${names(could)} each borrow up to ${q} ${q === 1n ? 'unit' : 'units'} of your savings.`]
  if (skipped.length) parts.push(`${names(skipped)} never ${skipped.length > 1 ? 'borrow' : 'borrows'}: after the first missed repayment the circle only returns savings.`)
  parts.push(
    owing.length
      ? `${names(owing)} never ${owing.length > 1 ? 'repay' : 'repays'} you, leaving ${units(sim.unpaid[DARA])} unpaid. It stays recorded against the ME ID that owes it, which can no longer borrow in any Eranos circle.`
      : drew.length
        ? `${names(drew)} ${drew.length > 1 ? 'repay' : 'repays'} you in full on your turn.`
        : '',
  )
  parts.push('You receive nothing early in return: this is help you choose to give, and zero is always an option.')
  return parts.filter(Boolean).join(' ')
}

export function Choose() {
  const [q, setQ] = useState(2n)
  const [scenario, setScenario] = useState<Scenario>('ada')

  const model = useMemo(() => {
    const limits = RECORDED.map((v, i) => (i === DARA ? q : v) * UNIT)
    const possible = scheduledRepayments(limits)
    const runs = patterns(possible).map((misses) => ({ misses, sim: simulate(DIDS, limits, CONTRIBUTION, misses) }))
    const worst = runs.reduce((a, b) => (b.sim.unpaid[DARA] > a.sim.unpaid[DARA] ? b : a))
    const ada = possible.filter((m) => m.debtor === 0)
    const chosen = scenario === 'healthy' ? runs[0] : scenario === 'worst' ? worst : { misses: ada, sim: simulate(DIDS, limits, CONTRIBUTION, ada) }
    return { limits, runs: runs.length, worst, chosen }
  }, [q, scenario])

  const { limits, chosen, worst } = model
  const sim = chosen.sim
  const lends = [0, 1, 2].map((i) => minOf(limits[i], limits[DARA]))
  const recorded = q === 2n

  return (
    <section className="section choose" aria-labelledby="choose-title" id="choose">
      <div className="choose-copy">
        <p className="eyebrow" id="choose-title">
          Choose your limit · {recorded ? 'recorded terms' : 'simulation'}
        </p>
        <h2>
          You are Dara. You will save 30 before your turn. How much may each earlier member <em>borrow</em> from you?
        </h2>
        <div className="choose-controls">
          <div>
            <p className="micro">Your limit per earlier member</p>
            <div className="segmented" role="radiogroup" aria-label="Dara's limit">
              {[0n, 1n, 2n].map((v) => (
                <label key={v.toString()} className={q === v ? 'on' : ''}>
                  <input type="radio" name="limit" checked={q === v} onChange={() => setQ(v)} />
                  {v.toString()} {v === 1n ? 'unit' : 'units'}
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className="micro">What happens next</p>
            <div className="segmented" role="radiogroup" aria-label="Repayment scenario">
              {SCENARIOS.map(([value, label]) => (
                <label key={value} className={scenario === value ? 'on' : ''}>
                  <input type="radio" name="scenario" checked={scenario === value} onChange={() => setScenario(value)} />
                  {label}
                </label>
              ))}
            </div>
          </div>
        </div>

        <div className="stats choose-stats">
          <div className="stat stat-coral">
            <div className="micro">The most you can lose</div>
            <div className="stat-value mono">{units(worst.sim.unpaid[DARA])}</div>
            <div className="stat-note">{q === 0n ? 'nobody can borrow from you' : 'if Ada, Ben and Chi all fail to repay you'}</div>
          </div>
          <div className="stat">
            <div className="micro">You receive on turn 4</div>
            <div className="stat-value mono">{units(sim.payouts[DARA])}</div>
            <div className="stat-note">of the 30 you saved</div>
          </div>
          <div className="stat stat-brass">
            <div className="micro">Ada receives early</div>
            <div className="stat-value mono">{units(sim.advances[0])}</div>
            <div className="stat-note">on turn 1, before saving anything</div>
          </div>
          <div className="stat">
            <div className="micro">You receive early</div>
            <div className="stat-value mono">0</div>
            <div className="stat-note">Eli lends nothing to anyone</div>
          </div>
        </div>

        <p className="choose-sentence">{sentence(q, lends, sim)}</p>

        <table className="ledger">
          <thead>
            <tr>
              <th>Member</th>
              <th>Limit</th>
              <th>Early</th>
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
                <td className="mono">{units(limits[i])}</td>
                <td className="mono">{units(sim.advances[i])}</td>
                <td className="mono">
                  {units(sim.payouts[i])}
                  {sim.unpaid[i] > 0n && <span className="warn"> · {units(sim.unpaid[i])} unpaid</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="dim small">
          {recorded ? (
            <>These are the limits all five approved on chain for circle 1. The outcome is a simulation. </>
          ) : (
            <>Simulation: changing a limit means a new proposal that every member approves again. </>
          )}
          It uses the contract's own settlement rules, runs every one of {model.runs} combinations of repayments behind the worst case, and was checked
          against the contract in 192 Rust runs. It assumes every member saves on time, keeps an active ME ID and stays in the circle, and excludes
          network fees. It does not estimate how likely a default is.
        </p>
      </div>
      <div className="choose-ring">
        <Ring
          view={outcomeView(limits, chosen.misses, sim.drew)}
          nameOf={nameOf}
          focus={DIDS[DARA]}
          blocked={new Set()}
          size={480}
          center={{ k: 'advanced early', v: units(sim.drew.reduce((s, d, i) => (d ? s + sim.advances[i] : s), 0n)), s: 'units in this case' }}
        />
        <p className="micro choose-legend">Each line is an advance that happens in this case, pointing to the member it is repaid to. Coral: never repaid.</p>
      </div>
    </section>
  )
}
