import { useEffect, useState } from 'react'
import { units } from './chain'
import { DECISION, RUN, checkReceipt, exitFor, receiptFor, secondsOf, utc, type Check } from './recording'
import { ReceiptCard } from './ReceiptCard'
import type { RecordedStep } from './verify'

const ben = receiptFor('Ben')
const eli = exitFor('Eli')
const umec = (v: bigint | number) => BigInt(v).toLocaleString('en-US')

function Line({ step, amount, children, open, onOpen }: { step?: RecordedStep; amount: string; children: React.ReactNode; open: boolean; onOpen: () => void }) {
  return (
    <li className={`receipt-line ${open ? 'receipt-line-open' : ''}`}>
      <span className="receipt-amount mono">{amount}</span>
      <span className="receipt-what">
        {children}
        {step && (
          <span className="receipt-meta mono">
            {utc(secondsOf(step.time))} UTC · block {step.height.toLocaleString()} · fee {umec(step.fee ?? 0)} umec
          </span>
        )}
      </span>
      {step && (
        <button className="more" aria-expanded={open} onClick={onOpen}>
          {open ? 'Hide' : 'Receipt'}
        </button>
      )}
    </li>
  )
}

/** What Ben actually got back from Circle 1, and Eli's exit, each line tied to the transaction that did it. */
export function Receipts() {
  const [open, setOpen] = useState<RecordedStep | null>(null)
  const [check, setCheck] = useState<Check>({ state: 'checking' })
  useEffect(() => {
    if (!open) return
    let live = true
    checkReceipt(open).then((c) => live && setCheck(c))
    return () => {
      live = false
    }
  }, [open])
  const toggle = (s?: RecordedStep) => () => {
    setCheck({ state: 'checking' })
    setOpen((o) => (s && o?.txhash !== s.txhash ? s : null))
  }
  const is = (s?: RecordedStep) => !!s && open?.txhash === s.txhash
  const [first, later] = ben.withdrawn
  const healthy = ben.credited + ben.lent + ben.canceledAdvance
  const paidOut = ben.withdrawn.reduce((t, v) => t + v, 0n)

  return (
    <section className="receipts" aria-labelledby="receipts-title" id="receipts">
      <div className="receipts-head">
        <p className="kicker">Recorded payments</p>
        <h2 id="receipts-title">
          What Ben
          <br />
          <em>got back.</em>
        </h2>
        <p className="intro">
          Ben deposited {units(ben.deposited)} in Circle 1, withdrew {units(first)}, recovered {units(ben.recovered)} later and was still owed {units(ben.owed)} at the end of this
          recording.
        </p>
      </div>
      <div className="receipts-body">
        <ol className="receipt-lines">
          <Line step={ben.deposits[0]} amount={units(ben.deposited)} open={is(ben.deposits[0])} onOpen={toggle(ben.deposits[0])}>
            Deposited into Circle 1, turn 1, paid by Ben
          </Line>
          <Line step={ben.settled} amount={units(ben.credited)} open={is(ben.settled)} onOpen={toggle(ben.settled)}>
            Credited at Ben's turn: the {units(ben.deposited)} deposited less the {units(ben.lent)} advanced to Ada, who did not repay. Settled by Chi; the circle became savings-only
          </Line>
          <Line step={ben.withdrawals[0]} amount={units(first)} open={is(ben.withdrawals[0])} onOpen={toggle(ben.withdrawals[0])}>
            Withdrawn to Ben's wallet
          </Line>
          <Line step={ben.cure} amount={units(ben.recovered)} open={is(ben.cure)} onOpen={toggle(ben.cure)}>
            Credited later: Ada paid {units(ben.recovered)} of the {units(ben.recovered + ben.owed)} overdue, fee paid by Ada
          </Line>
          <Line step={ben.withdrawals[1]} amount={units(later)} open={is(ben.withdrawals[1])} onOpen={toggle(ben.withdrawals[1])}>
            Withdrawn to Ben's wallet
          </Line>
          <Line amount={units(ben.owed)} open={false} onOpen={() => undefined}>
            <strong>Still owed by Ada</strong>, overdue. It stays recorded against Ada's ME ID, which cannot borrow again on this contract
          </Line>
        </ol>
        <p className="receipt-total mono">
          {units(ben.deposited)} in · {units(paidOut)} withdrawn · {units(ben.owed)} still owed
        </p>
        <details className="receipt-detail">
          <summary>Where did the other {units(ben.canceledAdvance)} go?</summary>
          <p>
            Had everyone repaid, Ben's turn would have paid {units(healthy)}: the {units(ben.credited)} left after lending, Ada's {units(ben.lent)} back, and a {units(ben.canceledAdvance)}-unit advance from
            Chi, Dara and Eli. That advance was new borrowing, canceled when Ada's miss made the circle savings-only. Losing an advance is not losing savings: of the {units(healthy - ben.credited)}-unit
            gap, {units(ben.lent)} was unpaid principal and {units(ben.canceledAdvance)} was canceled borrowing. {units(ben.recovered)} of the {units(ben.lent)} has since been repaid.
          </p>
        </details>
        <p className="small">
          Eli chose to lend nothing. When Circle 1 stopped, Eli exited and was credited {units(eli.amount)} units that were never advanced to anyone, then withdrew them.
          {' '}A simulated 40 for Eli assumes Eli stayed and made two more deposits; the recorded figure is {units(eli.amount)}.
        </p>
        <p className="small">
          Principal figures exclude network fees, which each signer paid. Across all {RUN.executions} recorded executions the gross fee was {umec(RUN.fees)} umec of test MEC, including {umec(RUN.failedFees)} on
          the {RUN.failed} refusals. Each unit is 100,000 umec; testnet fees say nothing about production costs.
        </p>
        <div className="receipt-slot" aria-live="polite">
          {open && <ReceiptCard step={open} check={check} />}
        </div>
        <p className="small">
          The pivotal settlement is in the opening:{' '}
          <a href="#/proof" className="text-link">
            Circle {DECISION.circleB} withholding {units(DECISION.reserved)}
          </a>{' '}
          is checked with every other transaction on the Proof page.
        </p>
      </div>
    </section>
  )
}
