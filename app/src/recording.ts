/**
 * The recorded example, derived from the bundled run log (evidence.json) so the opening can render with no
 * network at all. Every figure comes from a recorded transaction or, for the cutoff, from the contract's
 * own deadline rule. A live receipt check is separate and labelled separately.
 */
import { contractEvents, txByHash, type TxResponse } from './chain'
import { PINNED, RECORDED } from './proof-load'
import type { RecordedStep } from './verify'
import demo from './demo-members.json'

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000)
const body = (s: RecordedStep) => Object.values(s.msg)[0] as Record<string, number | string>
const action = (s: RecordedStep) => Object.keys(s.msg)[0]
const find = (f: (s: RecordedStep) => boolean) => {
  const s = RECORDED.find(f)
  if (!s) throw new Error('the bundled recording is missing a step the overview needs')
  return s
}

const okSteps = RECORDED.filter((s) => s.expect === 'ok')
const propose1 = find((s) => s.expect === 'ok' && action(s) === 'propose')
const lock1 = find((s) => s.expect === 'ok' && action(s) === 'lock' && s.wasm.circle === '1')
const draw1 = find((s) => action(s) === 'resolve' && s.wasm.circle === '1' && s.wasm.round === '0')
const withheld = find((s) => /overdue/.test(s.wasm.draw_refused ?? ''))
const missed = find((s) => action(s) === 'resolve' && !!s.wasm.missed)
const lockB = find((s) => s.expect === 'ok' && action(s) === 'lock' && s.wasm.circle === withheld.wasm.circle)
const interval = Number(body(propose1).interval_secs)
const payee = Number(withheld.wasm.payee)

/** Circle 1's second-turn deadline under the contract's rule: max(previous cutoff + interval, settlement + interval). */
const cutoff = Math.max(seconds(lock1.time) + 2 * interval, seconds(draw1.time) + interval)

export const NAMES = new Map(demo.map((m) => [m.address, m.name]))

export const DECISION = {
  person: demo.find((m) => m.did === withheld.wasm.payee_did)?.name ?? 'the recipient',
  circleA: Number(draw1.wasm.circle),
  circleB: Number(withheld.wasm.circle),
  advanced: BigInt(draw1.wasm.drawn),
  reserved: BigInt(lockB.wasm.reserved.split(',')[payee]),
  released: BigInt(withheld.wasm.drawn),
  cutoff,
  withheld,
  missed,
  draw: draw1,
  afterCutoff: seconds(withheld.time) - cutoff,
  beforeRecord: seconds(missed.time) - seconds(withheld.time),
  date: new Date(seconds(withheld.time) * 1000).toISOString().slice(0, 10),
}

export const utc = (s: number) => new Date(s * 1000).toISOString().slice(11, 19)
export const secondsOf = seconds

/** The recorded run in figures, all computed from the log. */
export const RUN = {
  executions: RECORDED.length,
  failed: RECORDED.filter((s) => s.expect === 'refused').length,
  succeeded: okSteps.length,
  fees: RECORDED.reduce((t, s) => t + BigInt(s.fee ?? 0), 0n),
  failedFees: RECORDED.filter((s) => s.expect === 'refused').reduce((t, s) => t + BigInt(s.fee ?? 0), 0n),
  start: PINNED.instantiateHeight,
  end: PINNED.end,
}

export type Check = { state: 'checking' } | { state: 'matches'; height: number } | { state: 'differs'; detail: string } | { state: 'unavailable'; detail: string }

/** Whether the public node's receipt for a recorded step says exactly what the recording says. */
export async function checkReceipt(step: RecordedStep): Promise<Check> {
  let tx: TxResponse
  try {
    tx = await txByHash(step.txhash)
  } catch (e) {
    return { state: 'unavailable', detail: String((e as Error)?.message ?? e) }
  }
  const events = contractEvents(tx, PINNED.contract)
  const same =
    tx.txhash.toUpperCase() === step.txhash.toUpperCase() &&
    Number(tx.height) === step.height &&
    seconds(tx.timestamp) === seconds(step.time) &&
    tx.code === (step.code ?? 0) &&
    (step.expect === 'refused' ? !!step.reason && tx.raw_log.includes(step.reason) : events.length === 1 && JSON.stringify(Object.entries(events[0]).sort()) === JSON.stringify(Object.entries(step.wasm).sort()))
  return same ? { state: 'matches', height: Number(tx.height) } : { state: 'differs', detail: tx.code !== (step.code ?? 0) ? `code ${tx.code}` : tx.raw_log.slice(0, 160) || 'the receipt differs from the recording' }
}

/** Ben's recorded position in Circle 1, every line tied to its transaction. */
export function receiptFor(name: string) {
  const member = demo.find((m) => m.name === name)!
  const seat = (body(propose1).members as unknown as string[]).indexOf(member.address)
  const deposits = okSteps.filter((s) => action(s) === 'deposit' && s.signer === member.address && s.wasm.circle === '1')
  const withdrawals = okSteps.filter((s) => action(s) === 'withdraw' && s.wasm.did === member.did)
  const cure = okSteps.find((s) => action(s) === 'cure' && s.wasm.circle === '1' && Number(s.wasm.creditor) === seat)
  const settled = okSteps.find((s) => action(s) === 'resolve' && s.wasm.circle === '1' && Number(s.wasm.round) === seat)
  const agreed = BigInt(lock1.wasm.reserved.split(',')[seat])
  const lent = deposits.length ? BigInt(deposits[0].wasm.amount) - BigInt(settled?.wasm.saved ?? 0) : 0n
  return {
    member,
    deposits,
    deposited: deposits.reduce((t, s) => t + BigInt(s.wasm.amount), 0n),
    settled,
    credited: BigInt(settled?.wasm.credited ?? 0),
    withdrawals,
    withdrawn: withdrawals.map((s) => BigInt(s.wasm.amount)),
    cure,
    recovered: BigInt(cure?.wasm.amount ?? 0),
    owed: BigInt(cure?.wasm.remaining ?? 0),
    lent,
    agreedAdvance: agreed,
    canceledAdvance: settled && BigInt(settled.wasm.drawn) === 0n ? agreed : 0n,
  }
}

/** Eli's exit and withdrawal, for the receipt pattern of a credit followed by a cash-out. */
export function exitFor(name: string) {
  const member = demo.find((m) => m.name === name)!
  const exit = okSteps.find((s) => action(s) === 'exit' && s.signer === member.address)
  const withdrawal = okSteps.find((s) => action(s) === 'withdraw' && s.wasm.did === member.did)
  return { member, exit, withdrawal, amount: BigInt(exit?.wasm.amount ?? 0) }
}
