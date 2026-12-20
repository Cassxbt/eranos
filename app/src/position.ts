/** A member's position and the exact actions open to them, with deterministic plain-language previews. */
import { formatMec, units } from './chain'
import type { AccountView, CircleView } from './types'

export interface Position {
  circleId: number
  seat: number
  round: number
  finished: boolean
  savingsOnly: boolean
  cutoff: number
  contribution: bigint
  deposited: bigint
  retained: bigint
  owedToYou: bigint
  owedToYouOverdue: bigint
  youOwe: bigint
  youOweOverdue: bigint
  maxFundingRisk: bigint
  advance: bigint
  drawn: bigint
  exited: boolean
}

export interface Action {
  kind: 'deposit' | 'repay' | 'cure' | 'exit' | 'withdraw' | 'resolve'
  title: string
  msg: object
  funds: bigint
  gas: bigint
  lines: string[]
  /** Set for overdue payments: the member may pay any whole number of units up to this outstanding amount. */
  outstanding?: bigint
}

const amount = (v: bigint) => `${plural(v)} (${v.toLocaleString('en-US')} umec, ${formatMec(v)})`

export const plural = (v: bigint | string) => `${units(v)} ${BigInt(v) === 100_000n ? 'unit' : 'units'}`

/** A chain timestamp in the reader's local time with UTC alongside. */
export function when(seconds: number): string {
  const d = new Date(seconds * 1000)
  const utc = d.toISOString().slice(11, 16)
  return `${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (${utc} UTC)`
}

export function positionOf(view: CircleView, did: string): Position | undefined {
  const c = view.circle
  const seat = c.seats.findIndex((s) => s.did === did)
  if (seat < 0) return undefined
  const s = c.seats[seat]
  const sum = (f: (d: CircleView['debts'][number]) => boolean) =>
    view.debts.filter(f).reduce((acc, d) => acc + BigInt(d.amount), 0n)
  const limits = c.seats.map((x) => BigInt(x.limit))
  const pair = (i: number, j: number) => (limits[i] < limits[j] ? limits[i] : limits[j])
  let maxFundingRisk = 0n
  for (let i = 0; i < seat; i++) maxFundingRisk += pair(i, seat)
  return {
    circleId: c.id,
    seat,
    round: c.round,
    finished: view.finished,
    savingsOnly: c.savings_only,
    cutoff: c.cutoff,
    contribution: BigInt(c.contribution),
    deposited: BigInt(s.deposits) * BigInt(c.contribution),
    retained: BigInt(s.saved),
    owedToYou: sum((d) => d.creditor === seat),
    owedToYouOverdue: sum((d) => d.creditor === seat && d.overdue),
    youOwe: sum((d) => d.debtor === seat),
    youOweOverdue: sum((d) => d.debtor === seat && d.overdue),
    maxFundingRisk,
    advance: BigInt(s.advance),
    drawn: BigInt(s.drawn),
    exited: s.exited,
  }
}

export function withdrawAction(account: AccountView): Action | undefined {
  const claimable = BigInt(account.claimable)
  if (claimable === 0n) return undefined
  return {
    kind: 'withdraw',
    title: `Withdraw ${plural(claimable)}`,
    msg: { withdraw: {} },
    funds: 0n,
    gas: 400_000n,
    lines: [
      `Sends ${amount(claimable)} from the Eranos contract to the wallet signing this transaction.`,
      'The contract first checks that this wallet is the one your ME ID currently names. Any other wallet is refused.',
      'Nothing else changes: no debt, limit or circle position moves.',
    ],
  }
}

export function actionsFor(view: CircleView, did: string, now: number, nameOf: (did: string) => string = (d) => `ME ID …${d.slice(-4)}`): Action[] {
  const p = positionOf(view, did)
  const actions: Action[] = []
  if (!p) return actions
  const c = view.circle
  const who = (seat: number) => nameOf(c.seats[seat].did)

  // Overdue debts stay payable after the circle finishes, in whole units up to the outstanding balance.
  for (const d of view.debts.filter((d) => d.overdue && d.debtor === p.seat)) {
    const outstanding = BigInt(d.amount)
    actions.push({
      kind: 'cure',
      title: `Pay ${who(d.creditor)} the overdue ${plural(outstanding)}`,
      msg: { cure: { circle: c.id, debtor: p.seat, creditor: d.creditor, expected_outstanding: d.amount } },
      funds: outstanding,
      gas: 450_000n,
      outstanding,
      lines: [
        `You pay ${who(d.creditor)} directly, up to the ${plural(outstanding)} still outstanding. A larger payment is refused.`,
        `The transaction states the outstanding balance you saw (${plural(outstanding)}). If it has changed, for example because an earlier attempt already went through, the contract rejects the payment. The network fee for a rejected transaction still applies.`,
        'Your ME ID stays blocked from new borrowing after a missed repayment, even once it is fully repaid.',
      ],
    })
  }
  if (p.finished) return actions
  const t = c.round
  const open = now <= c.cutoff
  const me = c.seats[p.seat]
  const n = plural

  if (open && p.seat > t && !me.deposited && !me.exited) {
    const fundsPayee = p.seat > t ? (BigInt(c.seats[t].limit) < BigInt(me.limit) ? BigInt(c.seats[t].limit) : BigInt(me.limit)) : 0n
    actions.push({
      kind: 'deposit',
      title: `Save ${n(p.contribution)} for turn ${t + 1}`,
      msg: { deposit: { circle: c.id, round: t } },
      funds: p.contribution,
      gas: 450_000n,
      lines: [
        `You pay ${amount(p.contribution)} into circle ${c.id}, round ${t + 1}. It stays your savings.`,
        c.savings_only
          ? 'This circle is savings-only after a missed repayment, so none of it can be advanced to anyone.'
          : fundsPayee > 0n
            ? `If every required member saves this turn, ${n(fundsPayee)} of it is advanced to ${who(t)}, who then owes it back to you on your turn.`
            : `None of it is advanced this turn: your limit with ${who(t)} is zero.`,
        `Payments close at ${when(c.cutoff)}. A late payment is refused, not taken.`,
      ],
    })
  }

  const due = view.debts.find((d) => !d.overdue && d.debtor === p.seat && d.creditor === t)
  if (open && due && !me.repaid) {
    actions.push({
      kind: 'repay',
      title: `Repay ${n(due.amount)} to ${who(t)}`,
      msg: { repay: { circle: c.id, round: t, debtor: p.seat } },
      funds: BigInt(due.amount),
      gas: 450_000n,
      lines: [
        `You pay back ${amount(BigInt(due.amount))} of the advance you received, to ${who(t)}, whose turn this is.`,
        `Missing this by ${when(c.cutoff)} stops new advances in this circle and blocks your ME ID from borrowing in any Eranos circle.`,
      ],
    })
  }

  if (c.savings_only && p.seat >= t && !me.exited && p.retained > 0n) {
    actions.push({
      kind: 'exit',
      title: `Take back your ${n(p.retained)} of savings`,
      msg: { exit: { circle: c.id } },
      funds: 0n,
      gas: 450_000n,
      lines: [
        `Credits your ${amount(p.retained)} of savings that were never advanced to anyone. A separate withdrawal then sends them to your wallet.`,
        p.owedToYou > 0n
          ? `You stay owed ${n(p.owedToYou)} by earlier members; any repayment still reaches you.`
          : 'Nobody owes you anything in this circle.',
        'You stop saving in this circle. This cannot be undone.',
      ],
    })
  }

  if (!open) {
    actions.push({
      kind: 'resolve',
      title: `Settle turn ${t + 1}`,
      msg: { resolve: { circle: c.id, round: t } },
      funds: 0n,
      gas: 900_000n,
      lines: [
        `Turn ${t + 1} closed for payments at ${when(c.cutoff)}. Anyone can settle it. No deposit is attached; you pay only the network fee.`,
        c.savings_only
          ? `${who(t)} is credited their own savings and any repayments received. No advance can be paid: the circle is savings-only.`
          : `${who(t)} is credited their own savings and any repayments received. The agreed advance of ${n(c.seats[t].advance)} is paid only if every member funding it saved this turn and nobody involved is overdue in any Eranos circle; otherwise it is withheld.`,
        'Any repayment due this turn that has not arrived is recorded as missed, which makes the circle savings-only and blocks the borrower.',
      ],
    })
  }
  return actions
}
