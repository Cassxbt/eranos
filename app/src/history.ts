/** Loads the contract's full history from chain and turns it into a replayable, captioned story. */
import { DEPLOYMENT, everyProposal, contractHistory, txByHash, units, type TxResponse } from './chain'
import { normalize, replay, type ReplayState, type ReplayTx, type Terms } from './replay'
import { withheldBecause } from './position'
import type { CircleView } from './types'
import type { RecordedStep } from './verify'
import demo from './demo-members.json'
import evidence from './evidence.json'

export interface Chain {
  txs: ReplayTx[]
  fetched: number
  total: number
  terms: Map<number, Terms>
  dids: Map<string, string>
  /** Recorded refusals with the node's receipt, or without one when it could not be read. */
  refused: { step: RecordedStep; tx?: TxResponse }[]
}

const NAMES = new Map(demo.map((m) => [m.did, m.name]))

export function nameOf(did: string): string {
  return NAMES.get(did) ?? `ME ID …${did.slice(-4)}`
}

export async function loadChain(): Promise<Chain> {
  const [history, proposals] = await Promise.all([contractHistory(), everyProposal()])
  const txs = history.txs.map((t) => normalize(t, DEPLOYMENT.contract)).filter((t): t is ReplayTx => !!t)
  const terms = new Map<number, Terms>()
  const dids = new Map<string, string>()
  for (const p of proposals) {
    terms.set(p.proposal.id, {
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
      (evidence as unknown as RecordedStep[])
        .filter((e) => e.expect === 'refused')
        .map(async (step) => ({ step, tx: await txByHash(step.txhash).catch(() => undefined) })),
    )
  )
  return { txs, fetched: history.txs.length, total: history.total, terms, dids, refused }
}

export interface Step {
  hash: string
  height: number
  /** Block time in seconds; refusals use their receipt's time. */
  time: number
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
        drawn: s.drawn.toString(),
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

function refusalChapter(step: RecordedStep): number {
  if ('lock' in step.msg) return 2
  if ('cure' in step.msg) return 4
  return 0
}

/** Explains a refusal from the reason the contract gave, not from a script. */
function refusalDetail(reason: string): string {
  const cap = /in use (\d+), requested (\d+), cap (\d+)/.exec(reason)
  if (cap) {
    const [used, requested, limit] = cap.slice(1).map((v) => units(v))
    return `Refused on chain. This ME ID already holds ${used} of its ${limit} across every circle, and ${used} + ${requested} is over the cap. Nothing is reserved.`
  }
  const stale = /expected (\d+), actual (\d+)/.exec(reason)
  if (stale) {
    return `Refused on chain. The payment named an outstanding balance of ${units(stale[1])}, but only ${units(stale[2])} was still owed, so the duplicate payment was rejected. The network fee still applied.`
  }
  if (/no usable ME ID/.test(reason)) {
    return "Refused on chain. Eranos asks ME Hub's identity module about every member before a circle can even be proposed. This wallet has no ME ID, so it cannot take part."
  }
  return `Refused on chain: ${reason}.`
}

/** The recorded run's last block; later activity on the contract is not part of the story. */
export const STORY_END = Math.max(...(evidence as unknown as RecordedStep[]).map((s) => s.height))

/** Builds the recorded story from successful transactions plus the recorded refusals, in block order. */
export function buildStory(chain: Chain): Step[] {
  const didOf = (a: string) => chain.dids.get(a)
  const items = [
    ...chain.txs.filter((t) => t.height <= STORY_END).map((t) => ({ kind: 'ok' as const, height: t.height, t })),
    ...chain.refused.map((r) => ({ kind: 'refused' as const, height: r.tx ? Number(r.tx.height) : r.step.height, r })),
  ].sort((a, b) => a.height - b.height)

  const steps: Step[] = []
  const applied: ReplayTx[] = []
  let chapter = 0
  let ada = ''
  for (const item of items) {
    if (item.kind === 'refused') {
      const { step, tx } = item.r
      const { state } = replay(applied, chain.terms, didOf)
      const recorded = step.reason ? refusalDetail(step.reason) : step.label
      steps.push({
        hash: step.txhash,
        height: item.height,
        time: Math.floor(Date.parse(tx?.timestamp ?? step.time) / 1000),
        chapter: (chapter = Math.max(chapter, refusalChapter(step))),
        title: step.label,
        detail: !tx
          ? `${recorded} The public node did not return this receipt just now, so this is the recorded copy.`
          : tx.code === 0
            ? 'Recorded as refused, but the public node reports this transaction as included.'
            : step.reason && tx.raw_log.includes(step.reason)
              ? recorded
              : `Refused on chain, but not for the recorded reason. The node reports: ${tx.raw_log.slice(0, 200)}`,
        outcome: 'refused',
        circle: [...state.circles.keys()][0],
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
        title = `Circle ${body.circle}, turn ${body.round + 1} settles: ${payee} is credited ${units(a.credited ?? '0')}`
        const parts = [`${units(a.saved ?? '0')} own savings`, `${units(a.repaid ?? '0')} repaid`, `${units(a.drawn ?? '0')} advanced`]
        detail = parts.join(' + ') + '.'
        if (a.missed) {
          chapter = Math.max(chapter, 3)
          const debtors = a.missed.split(',').map((i) => nameOf(c.seats[Number(i)].did)).join(' and ')
          detail += ` ${debtors} missed a repayment due this turn: the circle is now savings-only and that ME ID is blocked from new borrowing on this Eranos contract.`
        } else if (a.draw_refused) {
          chapter = Math.max(chapter, 3)
          detail += ` ${payee}'s agreed advance of ${units(c.seats[body.round].advance)} was withheld because ${withheldBecause(a.draw_refused, (i) => nameOf(c.seats[i].did))}. The settlement itself succeeded.`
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
        title = `${who} exits and is credited ${units(a.amount ?? '0')}`
        detail = 'Savings that were never advanced to anyone, credited in full and withdrawn separately. Any repayment still owed reaches the same ME ID later.'
        break
      case 'cure':
        chapter = Math.max(chapter, 4)
        title = `${who} pays ${units(t.funds)} of an overdue debt`
        detail = `Credited to ${nameOf(state.circles.get(body.circle)!.seats[body.creditor].did)}; ${units(a.remaining ?? '0')} still owed. The ME ID stays blocked from new borrowing on this contract.`
        break
      default:
        continue
    }
    steps.push({ hash: t.hash, height: t.height, time: t.time, chapter, title, detail, outcome: 'included', circle, state })
  }
  return steps
}
