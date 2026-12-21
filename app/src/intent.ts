/**
 * A reviewed action, frozen when the member presses Review. The review screen renders it and the signer
 * encodes it, so what is shown and what is signed come from the same object. Reconciliation checks an
 * included transaction against it, because a code-zero receipt alone does not prove the intended effect.
 */
import { DEPLOYMENT, NETWORK, canon, contractEvents, contractSends, type TxResponse } from './chain'
import { feeFor } from './keplr'
import type { Action } from './position'

export interface Intent {
  readonly key: string
  readonly obligation: string
  readonly chainId: string
  readonly contract: string
  readonly kind: Action['kind']
  readonly title: string
  readonly msg: Readonly<Record<string, unknown>>
  readonly funds: bigint
  readonly denom: string
  /** The wallet that signs and pays the fee and any attached amount. */
  readonly payer: string
  /** The ME ID the action concerns: the viewed member. */
  readonly did: string
  /** The contract accepts this only from the ME ID's active controller (deposit, exit, withdraw). */
  readonly requiresController: boolean
  /** The payer is not the viewed member's controller: an explicit payment or settlement for someone else. */
  readonly onBehalf: boolean
  readonly gas: bigint
  readonly fee: bigint
  readonly lines: readonly string[]
  readonly outstanding?: bigint
}

/** Identifies an intent across reloads and tabs: same network, contract, payer, message and amount. */
export function intentKey(payer: string, msg: object, funds: bigint): string {
  return [NETWORK.chainId, DEPLOYMENT.contract, payer, canon(msg), funds.toString()].join('|')
}

/** Actions the contract accepts only from the ME ID's controller: the payer then identifies the seat or claim. */
const PERSONAL = new Set(['deposit', 'exit', 'withdraw', 'propose', 'approve', 'revoke'])

/**
 * The debt, turn, claim or agreement an action settles, whatever its amount, guard or payer. Two
 * unresolved actions on one obligation must never both be sent, from this tab or another.
 */
export function obligation(chainId: string, contract: string, payer: string, msg: object): string {
  const [kind, b] = Object.entries(msg)[0] as [string, Record<string, unknown>]
  const target: Record<string, unknown[]> = {
    deposit: [b.circle, b.round],
    repay: [b.circle, b.round, b.debtor],
    cure: [b.circle, b.debtor, b.creditor],
    resolve: [b.circle, b.round],
    exit: [b.circle],
    withdraw: [],
    propose: [canon(b)],
    approve: [b.proposal],
    revoke: [b.proposal],
    lock: [b.proposal],
  }
  return [chainId, contract, kind, ...(target[kind] ?? [canon(b)]), PERSONAL.has(kind) ? payer : ''].join('|')
}

export function freeze(action: Action, payer: string, did: string, funds: bigint, onBehalf: boolean): Intent {
  return Object.freeze({
    key: intentKey(payer, action.msg, funds),
    obligation: obligation(NETWORK.chainId, DEPLOYMENT.contract, payer, action.msg),
    chainId: NETWORK.chainId,
    contract: DEPLOYMENT.contract,
    kind: action.kind,
    title: action.title,
    msg: Object.freeze(structuredClone(action.msg as Record<string, unknown>)),
    funds,
    denom: NETWORK.denom,
    payer,
    did,
    requiresController: !action.anyone,
    onBehalf,
    gas: action.gas,
    fee: feeFor(action.gas),
    lines: Object.freeze([...action.lines]),
    outstanding: action.outstanding,
  })
}

/** The exact serialized request, for the review disclosure. */
export function describe(intent: Intent): string {
  return JSON.stringify(
    {
      chain_id: intent.chainId,
      contract: intent.contract,
      sender: intent.payer || '(the signing wallet)',
      msg: intent.msg,
      funds: intent.funds > 0n ? [{ denom: intent.denom, amount: intent.funds.toString() }] : [],
      fee: { amount: [{ denom: intent.denom, amount: intent.fee.toString() }], gas_limit: intent.gas.toString() },
      memo: 'eranos',
    },
    null,
    2,
  )
}

export type Outcome =
  | { state: 'reconciled'; note: string }
  | { state: 'failed'; note: string }
  | { state: 'unreconciled'; note: string }

const EXECUTE = '/cosmwasm.wasm.v1.MsgExecuteContract'

/** A non-negative integer from an event attribute, or undefined if it is missing or not one. */
const int = (v: string | undefined): bigint | undefined => (v !== undefined && /^\d+$/.test(v) ? BigInt(v) : undefined)

/** Why the contract's single event does not show the reviewed action's effect, or undefined if it does. */
function effectProblem(kind: string, body: Record<string, unknown>, a: Record<string, string>, funds: bigint, payer: string, tx: TxResponse): string | undefined {
  const same = (key: string, want: unknown) => a[key] === String(want)
  if ('circle' in body && !same('circle', body.circle)) return 'for another circle'
  // A lock's event names the circle it created (the same number) rather than the proposal.
  if ('proposal' in body && kind !== 'lock' && !same('proposal', body.proposal)) return 'for another proposal'
  switch (kind) {
    case 'deposit':
      if (!same('round', body.round)) return 'for another turn'
      if (int(a.seat) === undefined) return 'without the seat it credited'
      if (int(a.amount) !== funds) return `the contract recorded ${a.amount ?? 'no amount'} umec, not ${funds}`
      return undefined
    case 'repay':
      if (!same('round', body.round) || !same('debtor', body.debtor) || !same('creditor', body.round)) return 'for another debt'
      if (a.payer !== payer) return 'from another payer'
      if (int(a.amount) !== funds) return `the contract recorded ${a.amount ?? 'no amount'} umec, not ${funds}`
      return undefined
    case 'cure': {
      if (!same('debtor', body.debtor) || !same('creditor', body.creditor)) return 'for another debt'
      if (a.payer !== payer) return 'from another payer'
      if (int(a.amount) !== funds) return `the contract recorded ${a.amount ?? 'no amount'} umec, not ${funds}`
      const expected = int(String(body.expected_outstanding))
      const remaining = int(a.remaining)
      if (expected === undefined || remaining === undefined || remaining !== expected - funds) return `the remaining balance ${a.remaining ?? 'is missing'}; expected ${expected !== undefined ? expected - funds : 'unknown'}`
      return undefined
    }
    case 'exit':
      if (int(a.seat) === undefined || int(a.amount) === undefined) return 'without the seat and amount it credited'
      return undefined
    case 'withdraw': {
      const amount = int(a.amount)
      const sent = contractSends(tx).filter((s) => s.to === payer)
      if (amount === undefined || a.to !== payer || sent.length !== 1 || sent[0].amount !== amount) return 'no matching transfer to your wallet'
      return undefined
    }
    case 'resolve': {
      if (!same('round', body.round)) return 'for another turn'
      const [saved, repaid, drawn, credited] = [a.saved, a.repaid, a.drawn, a.credited].map(int)
      if (saved === undefined || repaid === undefined || drawn === undefined || credited === undefined || credited !== saved + repaid + drawn) return 'with a settlement that does not add up'
      return undefined
    }
    case 'propose':
      if (int(a.proposal) === undefined || !/^[0-9a-f]{64}$/.test(a.digest ?? '') || int(a.expires) === undefined) return 'without the proposal number, terms digest and expiry it created'
      return undefined
    case 'approve':
      if (int(a.seat) === undefined || !a.did) return 'without the seat and ME ID it approved'
      return undefined
    case 'revoke':
      if (int(a.seat) === undefined) return 'without the seat it revoked'
      return undefined
    case 'lock':
      if (!same('circle', body.proposal) || !a.reserved || int(a.cutoff) === undefined) return 'without the circle, reservations and first deadline it created'
      return undefined
  }
  return 'an action this app does not check'
}

/** What an included transaction actually did, judged against the intent it was meant to carry out. */
export function reconcile(intent: Pick<Intent, 'contract' | 'kind' | 'msg' | 'funds' | 'denom' | 'payer'>, hash: string, tx: TxResponse): Outcome {
  if (typeof tx.txhash !== 'string' || tx.txhash.toUpperCase() !== hash.toUpperCase()) return { state: 'unreconciled', note: `the node returned a different transaction (${String(tx.txhash).slice(0, 10)}…)` }
  const msgs = tx.tx?.body?.messages ?? []
  const m = msgs[0] as { '@type'?: string; sender?: string; contract?: string; msg?: unknown; funds?: { denom: string; amount: string }[] } | undefined
  const coins = m?.funds ?? []
  const expectedCoins = intent.funds > 0n ? [{ denom: intent.denom, amount: intent.funds.toString() }] : []
  if (msgs.length !== 1 || m?.['@type'] !== EXECUTE || m.contract !== intent.contract || m.sender !== intent.payer || canon(m.msg) !== canon(intent.msg) || canon(coins) !== canon(expectedCoins)) {
    return { state: 'unreconciled', note: 'the included transaction is not the one reviewed (message, sender, contract or amount differ)' }
  }
  if (tx.code !== 0) return { state: 'failed', note: typeof tx.raw_log === 'string' && tx.raw_log ? tx.raw_log : `code ${tx.code}, no reason given` }

  const events = contractEvents(tx, intent.contract)
  if (events.length !== 1) return { state: 'unreconciled', note: `expected one Eranos event, found ${events.length}` }
  const a = events[0]
  const body = Object.values(intent.msg)[0] as Record<string, unknown>
  if (a.action !== intent.kind) return { state: 'unreconciled', note: `included, but the contract recorded "${a.action ?? 'no action'}"` }
  const problem = effectProblem(intent.kind, body ?? {}, a, intent.funds, intent.payer, tx)
  if (problem) return { state: 'unreconciled', note: `included, but ${problem}` }
  return { state: 'reconciled', note: summary(intent.kind, a, intent.funds) }
}

function summary(kind: string, a: Record<string, string>, funds: bigint): string {
  const umec = (v: bigint | string | undefined) => `${(typeof v === 'bigint' ? v : (int(v) ?? 0n)).toLocaleString('en-US')} umec`
  switch (kind) {
    case 'deposit':
    case 'repay':
      return `the contract recorded your ${umec(funds)}`
    case 'cure':
      return `paid ${umec(funds)}; ${umec(a.remaining)} still owed`
    case 'exit':
      return `${umec(a.amount)} credited, ready to withdraw`
    case 'withdraw':
      return `${umec(a.amount)} sent to your wallet`
    case 'resolve':
      return int(a.drawn) === 0n && a.draw_refused ? `turn settled; ${umec(a.credited)} credited and the advance was withheld (${a.draw_refused})` : `turn settled; ${umec(a.credited)} credited`
    case 'propose':
      return `proposal ${a.proposal} created with terms ${a.digest.slice(0, 12)}…; nobody has approved it yet`
    case 'approve':
      return `seat ${Number(a.seat) + 1} approved`
    case 'revoke':
      return `seat ${Number(a.seat) + 1} withdrew its approval`
    case 'lock':
      return `circle ${a.circle} locked; advances reserved by seat: ${a.reserved.split(',').map(umec).join(', ')}`
  }
  return 'included'
}
