/** Loads the contract's full history from chain and turns it into a replayable, captioned story. */
import { contractHistory, smart, txByHash, units, type TxResponse } from './chain'
import { normalize, replay, type ReplayState, type ReplayTx, type Terms } from './replay'
import type { CircleView, ProposalView } from './types'
import demo from './demo-members.json'
import evidence from './evidence.json'

export interface Chain {
  txs: ReplayTx[]
  fetched: number
  total: number
  terms: Map<number, Terms>
  dids: Map<string, string>
  refused: { label: string; tx: TxResponse }[]
}

const NAMES = new Map(demo.map((m) => [m.did, m.name]))

export function nameOf(did: string): string {
  return NAMES.get(did) ?? `ME ID …${did.slice(-4)}`
}

export async function loadChain(): Promise<Chain> {
  const history = await contractHistory()
  const txs = history.txs.map(normalize).filter((t): t is ReplayTx => !!t)
  const terms = new Map<number, Terms>()
  const dids = new Map<string, string>()
  for (let id = 1; id < 50; id++) {
    let p: ProposalView
    try {
      p = await smart<ProposalView>({ proposal: { id } })
    } catch {
      break
    }
    terms.set(id, {
      members: p.proposal.members,
      limits: p.proposal.limits.map(BigInt),
      contribution: BigInt(p.proposal.contribution),
      interval: p.proposal.interval_secs,
    })
    p.proposal.members.forEach((m) => dids.set(m.address, m.did))
  }
  for (const m of demo) dids.set(m.address, m.did)
  const refused = (
    await Promise.all(
      (evidence as { label: string; txhash: string; expect: string }[])
        .filter((e) => e.expect === 'refused')
        .map(async (e) => ({ label: e.label, tx: await txByHash(e.txhash).catch(() => undefined) })),
    )
  ).filter((r): r is { label: string; tx: TxResponse } => !!r.tx)
  return { txs, fetched: history.txs.length, total: history.total, terms, dids, refused }
}

export interface Step {
  hash: string
  height: number
  chapter: number
  title: string
  detail: string
  outcome: 'included' | 'refused'
  circle?: number
  state: ReplayState
}

/** Converts replay state into the shape the ring draws. */
export function circleViewOf(state: ReplayState, id: number): CircleView | undefined {
  const c = state.circles.get(id)
  if (!c) return undefined
  const debts = [
    ...[...c.debts].map(([k, v]) => ({ k, v, overdue: false })),
    ...[...c.arrears].map(([k, v]) => ({ k, v, overdue: true })),
  ].map(({ k, v, overdue }) => {
    const [debtor, creditor] = k.split(':').map(Number)
    return { debtor, creditor, amount: v.toString(), overdue }
  })
  return {
    circle: {
      id,
      contribution: c.contribution.toString(),
      interval_secs: c.interval,
      round: c.round,
      cutoff: c.cutoff,
      savings_only: c.savingsOnly,
      pending: c.pending.toString(),
      seats: c.seats.map((s) => ({
        did: s.did,
        controller: '',
        limit: s.limit.toString(),
        advance: s.advance.toString(),
        reserved: s.reserved.toString(),
        drawn: '0',
        saved: s.saved.toString(),
        deposits: s.deposits,
        deposited: s.deposited,
        repaid: s.repaid,
        skipped: s.skipped,
        exited: s.exited,
      })),
    },
    debts,
    finished: c.round >= c.seats.length,
  }
}

export const CHAPTERS = ['Agree', 'Ada draws early', 'A second loan is refused', 'Ada misses', 'Exit and recovery']

/** Builds the story from successful transactions plus the recorded refusals, in block order. */
export function buildStory(chain: Chain): Step[] {
  const didOf = (a: string) => chain.dids.get(a)
  const items = [
    ...chain.txs.map((t) => ({ kind: 'ok' as const, height: t.height, t })),
    ...chain.refused.map((r) => ({ kind: 'refused' as const, height: Number(r.tx.height), r })),
  ].sort((a, b) => a.height - b.height)

  const steps: Step[] = []
  const applied: ReplayTx[] = []
  let chapter = 0
  let ada = ''
  for (const item of items) {
    if (item.kind === 'refused') {
      const reason = item.r.tx.raw_log.split('message index: 0: ').pop()?.split(': execute wasm')[0] ?? ''
      const capacity = reason.startsWith('borrowing capacity')
      if (capacity) chapter = Math.max(chapter, 2)
      const { state } = replay(applied, chain.terms, didOf)
      steps.push({
        hash: item.r.tx.txhash,
        height: item.height,
        chapter,
        title: capacity ? 'A second circle asks for another 6 for Ada' : 'Ada retries with an outdated balance',
        detail: capacity
          ? 'Refused on chain. Her ME ID already holds 6 of its 10 across every circle, and 6 + 6 is over the cap. Nothing is reserved.'
          : 'Refused on chain. The payment named a balance that had already changed, so nothing is charged twice.',
        outcome: 'refused',
        circle: capacity ? 1 : 1,
        state,
      })
      continue
    }
    const t = item.t
    applied.push(t)
    const [action, body] = Object.entries(t.msg)[0] as [string, any]
    if (action === 'propose' || action === 'approve') continue
    const { state } = replay(applied, chain.terms, didOf)
    const who = nameOf(didOf(t.sender) ?? '')
    const a = t.attrs
    let title = ''
    let detail = ''
    let circle: number | undefined = body?.circle ?? body?.proposal
    switch (action) {
      case 'lock': {
        const c = state.circles.get(body.proposal)!
        if (!ada) ada = c.seats[0].did
        const reserved = c.seats.map((s) => `${nameOf(s.did)} ${units(s.advance)}`).join(', ')
        title = `Circle ${body.proposal} locks`
        detail = `All five approved the exact terms. Early payouts are reserved against each ME ID: ${reserved}.`
        if (steps.some((s) => s.title.startsWith('A second circle'))) chapter = Math.max(chapter, 2)
        break
      }
      case 'deposit':
        title = `${who} saves ${units(t.funds)}`
        detail = `Into circle ${body.circle}, turn ${body.round + 1}. It stays ${who}'s savings unless advanced under the limits both sides agreed.`
        break
      case 'resolve': {
        const c = state.circles.get(body.circle)!
        const payee = nameOf(c.seats[body.round].did)
        title = `Turn ${body.round + 1} settles: ${payee} receives ${units(a.credited ?? '0')}`
        const parts = [`${units(a.saved ?? '0')} own savings`, `${units(a.repaid ?? '0')} repaid`, `${units(a.drawn ?? '0')} early`]
        detail = parts.join(' + ') + '.'
        if (a.missed) {
          chapter = Math.max(chapter, 3)
          detail += ` Ada missed her repayment: the circle is now savings-only and her ME ID is blocked from borrowing anywhere.`
        } else if (a.draw_refused) {
          chapter = Math.max(chapter, 3)
          detail += ` Her advance was withheld: ${a.draw_refused}.`
        } else if (BigInt(a.drawn ?? '0') > 0n) {
          chapter = Math.max(chapter, 1)
        }
        break
      }
      case 'withdraw':
        title = `${who} withdraws ${units(a.amount ?? '0')}`
        detail = 'Paid only to the wallet the ME ID currently names.'
        break
      case 'exit':
        chapter = Math.max(chapter, 4)
        title = `${who} exits with ${units(a.amount ?? '0')}`
        detail = 'Savings that were never advanced to anyone, released in full. Any repayment still owed reaches them later.'
        break
      case 'cure':
        chapter = Math.max(chapter, 4)
        title = `${who} repays ${units(t.funds)} of what she owes`
        detail = `Credited to the original creditor; ${units(a.remaining ?? '0')} still owed. Borrowing stays blocked.`
        break
      default:
        continue
    }
    steps.push({ hash: t.hash, height: t.height, chapter, title, detail, outcome: 'included', circle, state })
  }
  return steps
}
