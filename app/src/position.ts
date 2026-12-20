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
  kind: 'deposit' | 'repay' | 'cure' | 'exit' | 'withdraw' | 'resolve' | 'propose' | 'approve' | 'revoke' | 'lock'
  title: string
  msg: object
  funds: bigint
  gas: bigint
  lines: string[]
  /** The contract accepts this from any wallet (repay, cure, settle); otherwise only from the ME ID's active controller. */
  anyone: boolean
  /** Set for overdue payments: any exact amount from 1 umec up to this outstanding balance may be paid. */
  outstanding?: bigint
}

const amount = (v: bigint) => `${plural(v)} (${v.toLocaleString('en-US')} umec, ${formatMec(v)})`

export const plural = (v: bigint | string) => `${units(v)} ${BigInt(v) === 100_000n ? 'unit' : 'units'}`

/** A chain timestamp to the second, in UTC with the reader's local time alongside. */
export function when(seconds: number): string {
  const d = new Date(seconds * 1000)
  return `${d.toISOString().slice(11, 19)} UTC (${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })} local)`
}

/** "is" or "are" to agree with an amount of units. */
export const verb = (v: bigint | string) => (BigInt(v) === 100_000n ? 'is' : 'are')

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
    anyone: false,
    lines: [
      `Sends ${amount(claimable)} from the Eranos contract to the wallet signing this transaction.`,
      'The contract first checks that this wallet is the one your ME ID currently names and that the ME ID is active. Any other wallet is refused, and an inactive ME ID keeps its credit until it is active again.',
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
      anyone: true,
      outstanding,
      lines: [
        `Credits ${who(d.creditor)} in the contract with what you pay, up to the ${plural(outstanding)} still outstanding. ${who(d.creditor)} then withdraws it. A larger payment is refused.`,
        `The transaction states the outstanding balance you saw (${plural(outstanding)}). If it has changed, for example because an earlier attempt already went through, the contract refuses the payment and the network fee is still charged.`,
        'The ME ID that missed stays blocked from new borrowing on this Eranos contract, even once the debt is fully repaid. Anyone may pay this debt on its behalf.',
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
      anyone: false,
      lines: [
        `You pay ${amount(p.contribution)} into circle ${c.id}, turn ${t + 1}. It stays your savings.`,
        c.savings_only
          ? 'This circle is savings-only after a missed repayment, so none of it can be advanced to anyone.'
          : fundsPayee > 0n
            ? `At most ${n(fundsPayee)} of it can be advanced to ${who(t)} when the turn settles, and only if every member with a limit toward ${who(t)} has saved, nobody involved is overdue on this Eranos contract and their ME IDs are active. Otherwise the advance is withheld and all of it stays your savings. If it is advanced, ${who(t)} owes it back to you by your turn.`
            : `None of it can be advanced this turn: your limit with ${who(t)} is zero.`,
        `Payments are accepted until ${when(c.cutoff)}, that second included. A later payment is refused, not taken, and the network fee is still charged.`,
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
      anyone: true,
      lines: [
        `You pay back ${amount(BigInt(due.amount))} of the advance you received, to ${who(t)}, whose turn this is.`,
        `Accepted until ${when(c.cutoff)}, that second included. If it has not arrived when the turn settles, the miss is recorded: this circle stops making advances and your ME ID is blocked from new borrowing in every circle on this Eranos contract.`,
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
      anyone: false,
      lines: [
        `Credits your ${amount(p.retained)} of savings that were never advanced to anyone. A separate withdrawal then sends them to your wallet.`,
        p.owedToYou > 0n
          ? `You stay owed ${n(p.owedToYou)} by earlier members; any repayment still reaches you.`
          : 'Nobody owes you anything in this circle.',
        'You stop saving in this circle and your place no longer counts toward your active circles. This cannot be undone.',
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
      anyone: true,
      lines: [
        `Turn ${t + 1} closed for payments at ${when(c.cutoff)}. Anyone can settle it. No amount is attached; the signer pays only the network fee.`,
        c.savings_only
          ? `${who(t)} is credited their own savings and any repayments received. No advance can be paid: the circle is savings-only.`
          : `${who(t)} is credited their own savings and any repayments received. The agreed advance of ${n(c.seats[t].advance)} is paid only if every member with a limit toward ${who(t)} saved this turn, nobody involved is overdue on this Eranos contract and their ME IDs are active; otherwise it is withheld and the result can be zero.`,
        'Any repayment due this turn that has not arrived is recorded as missed, which makes the circle savings-only and blocks the borrower from new borrowing on this contract. Settling also releases reservations that can no longer be used.',
      ],
    })
  }
  return actions
}

/**
 * The contract's own reason for withholding an advance at settlement, in plain words. The reason is read
 * from that settlement's event, never inferred from today's state.
 */
export function withheldBecause(reason: string, seatName: (seat: number) => string): string {
  const funder = /^funder seat (\d+) (.*)$/.exec(reason)
  if (funder) {
    const who = seatName(Number(funder[1]))
    if (funder[2] === 'did not deposit') return `${who}, who funds part of it, had not saved that turn or had left`
    if (funder[2] === 'has an overdue repayment') return `${who}, who funds part of it, was overdue on this Eranos contract`
    return `${who}'s ME ID, which funds part of it, could not be confirmed active`
  }
  if (/^recipient ME ID \S+ has an overdue repayment$/.test(reason)) return 'the recipient was overdue on a repayment in another circle on this Eranos contract'
  if (reason === 'recipient missed an earlier deposit') return 'the recipient had skipped an earlier deposit'
  if (reason === 'recipient ME ID could not be verified') return "the recipient's ME ID could not be confirmed active"
  if (reason === 'circle is savings-only after a missed repayment') return 'the circle had become savings-only after a missed repayment'
  return `the contract reported: ${reason}`
}
