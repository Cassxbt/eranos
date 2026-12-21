import { plural, type Action } from './position'
import type { IdentityView, ProposalView } from './types'

/** The formation actions on offer for this proposal, to this wallet's ME ID, at this chain time. */
export function proposalActions(view: ProposalView, digest: string, now: number, own: IdentityView | null): Action[] {
  const p = view.proposal
  if (p.locked || digest !== p.digest) return []
  const open = now <= p.expires
  const seat = own ? p.members.findIndex((m) => m.did === own.did) : -1
  const out: Action[] = []
  if (seat >= 0 && open && !p.approvals[seat]) {
    const q = view.seats[seat]
    out.push({
      kind: 'approve',
      title: `Approve proposal ${p.id} as seat ${seat + 1}`,
      msg: { approve: { proposal: p.id, digest: p.digest } },
      funds: 0n,
      gas: 450_000n,
      lines: [
        `Approves exactly these terms (digest ${p.digest.slice(0, 12)}…), checked in your browser.`,
        `Your seat can receive up to ${plural(q.advance)} early and be left unpaid by up to ${plural(q.max_funding_risk)} if earlier members miss repayments.`,
        'Approving reserves nothing. You can withdraw your approval until it locks.',
      ],
      anyone: false,
    })
  }
  if (seat >= 0 && p.approvals[seat]) {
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
  if (open && p.approvals.every(Boolean)) {
    out.push({
      kind: 'lock',
      title: `Lock proposal ${p.id} as Circle ${p.id}`,
      msg: { lock: { proposal: p.id } },
      funds: 0n,
      gas: 900_000n,
      lines: [
        'Anyone may lock once every member has approved. The contract rechecks each member\'s ME ID, KYC level, wallet and borrowing cap.',
        'If any check fails, the lock is refused and nothing is reserved. If it succeeds, the first turn starts now.',
      ],
      anyone: true,
    })
  }
  return out
}
