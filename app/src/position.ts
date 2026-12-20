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
}

const amount = (v: bigint) => `${units(v)} units (${v.toLocaleString('en-US')} umec, ${formatMec(v)})`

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
    title: `Withdraw ${units(claimable)} units`,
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
  if (!p || p.finished) return actions
  const c = view.circle
  const t = c.round
  const open = now <= c.cutoff
  const me = c.seats[p.seat]
  const who = (seat: number) => nameOf(c.seats[seat].did)
  const n = (v: bigint | string) => `${units(v)} ${BigInt(v) === 100_000n ? 'unit' : 'units'}`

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
        `Intake closes at ${new Date(c.cutoff * 1000).toLocaleTimeString()}. A late payment is refused, not taken.`,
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
        `Missing this by ${new Date(c.cutoff * 1000).toLocaleTimeString()} stops new advances in this circle and blocks your ME ID from borrowing in any Eranos circle.`,
      ],
    })
  }

  for (const d of view.debts.filter((d) => d.overdue && d.debtor === p.seat)) {
    actions.push({
      kind: 'cure',
      title: `Pay ${who(d.creditor)} the overdue ${n(d.amount)}`,
      msg: { cure: { circle: c.id, debtor: p.seat, creditor: d.creditor, expected_outstanding: d.amount } },
      funds: BigInt(d.amount),
      gas: 450_000n,
      lines: [
        `You pay ${amount(BigInt(d.amount))} to ${who(d.creditor)}, clearing this overdue debt.`,
        `The transaction states the balance you expect to clear (${n(d.amount)}). If it has changed, for example because an earlier attempt already went through, it is refused and nothing is charged twice.`,
        'Repaying does not reopen borrowing in this pilot.',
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
        `Moves your ${amount(p.retained)} of savings that were never advanced to anyone into your withdrawable balance.`,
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
        `Turn ${t + 1} has closed for payments. Anyone can settle it; it moves no money of yours.`,
        `${who(t)} is credited their own savings, any repayments received and, if every required member saved and nobody involved is overdue anywhere, their agreed advance of ${n(c.seats[t].advance)}.`,
      ],
    })
  }
  return actions
}
