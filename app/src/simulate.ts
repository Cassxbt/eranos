/**
 * Counterfactual circles for the "choose your limit" view. A simulated history (every saver deposits,
 * chosen repayments are missed) runs through the same replay engine that verifies the chain, so the
 * simulation applies the contract's own settlement rules rather than a second copy of them.
 */
import { replay, type ReplayState, type ReplayTx, type Terms } from './replay'

export interface Simulation {
  /** Credited to each seat when its turn settles. */
  payouts: bigint[]
  /** Agreed early payout per seat. */
  advances: bigint[]
  /** Principal each seat is owed and never received. */
  unpaid: bigint[]
  /** Whether each seat actually received its advance. */
  drew: boolean[]
  state: ReplayState
}

/** A missed repayment: `debtor` does not repay the member whose turn is `round`. */
export type Miss = { debtor: number; round: number }

export function simulate(dids: string[], limits: bigint[], contribution: bigint, misses: Miss[]): Simulation {
  const n = dids.length
  const terms: Terms = {
    members: dids.map((did) => ({ did, address: did })),
    limits,
    contribution,
    interval: 1,
  }
  const txs: ReplayTx[] = []
  let time = 0
  const tx = (msg: Record<string, unknown>, funds = 0n, attrs: Record<string, string> = {}): ReplayTx => ({
    hash: `sim-${txs.length}`,
    height: txs.length,
    time,
    sender: '',
    msg,
    funds,
    attrs,
    sends: [],
  })
  txs.push(tx({ lock: { proposal: 1 } }))
  for (let t = 0; t < n; t++) {
    for (let j = t + 1; j < n; j++) txs.push(tx({ deposit: { circle: 1, round: t } }, contribution, { seat: String(j) }))
    // Repayments are only possible for debts the replay has recorded, so they are added after replaying up to here.
    const { state } = replay(txs, new Map([[1, terms]]), () => undefined)
    const circle = state.circles.get(1)!
    for (const [k, due] of circle.debts) {
      const [debtor, creditor] = k.split(':').map(Number)
      if (creditor !== t || misses.some((m) => m.debtor === debtor && m.round === t)) continue
      txs.push(tx({ repay: { circle: 1, round: t, debtor } }, due))
    }
    time += 2
    txs.push(tx({ resolve: { circle: 1, round: t } }))
  }
  const { state } = replay(txs, new Map([[1, terms]]), () => undefined)
  const circle = state.circles.get(1)!
  const unpaid = dids.map((_, seat) => [...circle.arrears].filter(([k]) => Number(k.split(':')[1]) === seat).reduce((s, [, v]) => s + v, 0n))
  return {
    payouts: dids.map((did) => state.claimable.get(did) ?? 0n),
    advances: circle.seats.map((s) => s.advance),
    unpaid,
    drew: circle.seats.map((s) => s.drawn > 0n),
    state,
  }
}

/** Every combination of the given possible misses, as lists of misses. */
export function patterns(possible: Miss[]): Miss[][] {
  return Array.from({ length: 1 << possible.length }, (_, mask) => possible.filter((_, b) => mask & (1 << b)))
}

/** The repayments owed in a healthy run: each borrower `i` repays each later lender `j` on turn `j`. */
export function scheduledRepayments(limits: bigint[]): Miss[] {
  const out: Miss[] = []
  for (let j = 1; j < limits.length; j++) {
    for (let i = 0; i < j; i++) {
      const pair = limits[i] < limits[j] ? limits[i] : limits[j]
      if (pair > 0n) out.push({ debtor: i, round: j })
    }
  }
  return out
}
