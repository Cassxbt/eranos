import { units } from './chain'
import { plural, type Action } from './position'
import type { AccountView, Config, IdentityView, ProposalView } from './types'
import { advancesOf, fundingRiskOf } from './verify'

/** Each member's current identity and borrowing account, in seat order, read before a lock is offered. */
export interface Readiness {
  identities: (IdentityView | undefined)[]
  accounts: (AccountView | undefined)[]
}

/** The digest binds the limits, not the node's seat figures, so those must follow from the limits before they are shown. */
export function quotesProblem(view: ProposalView): string | null {
  const p = view.proposal
  const limits = p.limits.map(BigInt)
  if (view.seats.length !== limits.length || p.members.length !== limits.length) return 'the node returned a different number of seats than members'
  const advance = advancesOf(limits)
  const risk = fundingRiskOf(limits)
  const bad = view.seats.findIndex(
    (s, i) => s.did !== p.members[i].did || BigInt(s.limit) !== limits[i] || BigInt(s.advance) !== advance[i] || BigInt(s.max_funding_risk) !== risk[i],
  )
  return bad < 0 ? null : `the node's figures for seat ${bad + 1} do not follow from the agreed limits`
}

/**
 * Why the contract would refuse to lock this proposal now, mirroring `lock` in contract.rs, or null.
 * Overdue repayments in other circles are not readable here; the contract still checks them.
 */
export function lockProblem(view: ProposalView, config: Config, ready: Readiness): string | null {
  const p = view.proposal
  const planned = advancesOf(p.limits.map(BigInt))
  for (const [i, m] of p.members.entries()) {
    const id = ready.identities[i]
    const account = ready.accounts[i]
    const seat = `Seat ${i + 1}`
    if (!id || !account) return `${seat}: its ME ID or account could not be read just now`
    if (id.address !== m.address || !id.active) return `${seat}: the approving wallet no longer controls an active ME ID`
    if (id.did !== m.did) return `${seat}: that wallet now holds a different ME ID`
    if (id.kyc_level < config.min_kyc_level) return `${seat}: KYC level ${id.kyc_level}, below the ${config.min_kyc_level} required`
    if (BigInt(p.limits[i]) > 0n && account.blocked) return `${seat}: blocked after a missed repayment, so it can neither borrow nor fund`
    if (account.active_circles.length >= config.max_active_circles) return `${seat}: already in ${account.active_circles.length} active circles, the most allowed`
    if (BigInt(account.used) + planned[i] > BigInt(config.borrow_cap))
      return `${seat}: ${units(account.used)} units in use plus ${units(planned[i])} more would pass the ${units(config.borrow_cap)}-unit cap`
  }
  return null
}

/** The formation actions the contract would accept from this wallet's ME ID at this chain time. */
export function proposalActions(view: ProposalView, digest: string, now: number, own: IdentityView | null, config: Config, ready?: Readiness): Action[] {
  const p = view.proposal
  if (p.locked || digest !== p.digest || quotesProblem(view)) return []
  const open = now <= p.expires
  const seat = own ? p.members.findIndex((m) => m.did === own.did) : -1
  const eligible = !!own && own.active && own.kyc_level >= config.min_kyc_level
  // Approving stores the approving wallet, so a member who moved wallets approves again from the new one.
  const stale = seat >= 0 && p.approvals[seat] && p.members[seat].address !== own!.address
  const out: Action[] = []
  if (seat >= 0 && open && eligible && (!p.approvals[seat] || stale)) {
    const q = view.seats[seat]
    out.push({
      kind: 'approve',
      title: stale ? `Approve proposal ${p.id} again from this wallet` : `Approve proposal ${p.id} as seat ${seat + 1}`,
      msg: { approve: { proposal: p.id, digest: p.digest } },
      funds: 0n,
      gas: 450_000n,
      lines: [
        `Approves exactly these terms (digest ${p.digest.slice(0, 12)}…), checked in your browser.`,
        `Your seat can receive up to ${plural(q.advance)} early and be left unpaid by up to ${plural(q.max_funding_risk)} if earlier members miss repayments.`,
        stale ? 'Your approval is stored with your previous wallet; the lock checks the stored one, so this replaces it.' : 'Approving reserves nothing. You can withdraw your approval until it locks.',
      ],
      anyone: false,
    })
  }
  if (seat >= 0 && p.approvals[seat] && !stale) {
    out.push({
      kind: 'revoke',
      title: `Withdraw your approval of proposal ${p.id}`,
      msg: { revoke: { proposal: p.id } },
      funds: 0n,
      gas: 450_000n,
      lines: ['Withdraws only your own approval. The proposal cannot lock without it until you approve again.'],
      anyone: false,
    })
  }
  if (open && p.approvals.every(Boolean) && ready && !lockProblem(view, config, ready)) {
    out.push({
      kind: 'lock',
      title: `Lock proposal ${p.id} as Circle ${p.id}`,
      msg: { lock: { proposal: p.id } },
      funds: 0n,
      gas: 900_000n,
      lines: [
        'Anyone may lock once every member has approved. The contract rechecks each member\'s ME ID, KYC level, wallet, borrowing cap and any overdue repayment.',
        'If any check fails, the lock is refused and nothing is reserved. If it succeeds, the first turn starts now.',
      ],
      anyone: true,
    })
  }
  return out
}
