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

export function freeze(action: Action, payer: string, did: string, funds: bigint, onBehalf: boolean): Intent {
  return Object.freeze({
    key: intentKey(payer, action.msg, funds),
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

/** What an included transaction actually did, judged against the intent it was meant to carry out. */
export function reconcile(intent: Pick<Intent, 'contract' | 'kind' | 'msg' | 'funds' | 'denom' | 'payer'>, hash: string, tx: TxResponse): Outcome {
  if (tx.txhash.toUpperCase() !== hash.toUpperCase()) return { state: 'unreconciled', note: `the node returned a different transaction (${tx.txhash.slice(0, 10)}…)` }
  const msgs = tx.tx.body.messages
  const m = msgs[0] as { '@type'?: string; sender?: string; contract?: string; msg?: unknown; funds?: { denom: string; amount: string }[] } | undefined
  const coins = m?.funds ?? []
  const expectedCoins = intent.funds > 0n ? [{ denom: intent.denom, amount: intent.funds.toString() }] : []
  if (msgs.length !== 1 || m?.['@type'] !== EXECUTE || m.contract !== intent.contract || m.sender !== intent.payer || canon(m.msg) !== canon(intent.msg) || canon(coins) !== canon(expectedCoins)) {
    return { state: 'unreconciled', note: 'the included transaction is not the one reviewed (message, sender, contract or amount differ)' }
  }
  if (tx.code !== 0) return { state: 'failed', note: tx.raw_log }

  const events = contractEvents(tx, intent.contract)
  if (events.length !== 1) return { state: 'unreconciled', note: `expected one Eranos event, found ${events.length}` }
  const a = events[0]
  const body = Object.values(intent.msg)[0] as Record<string, unknown>
  const amount = a.amount !== undefined ? BigInt(a.amount) : undefined
  const fail = (what: string): Outcome => ({ state: 'unreconciled', note: `included, but ${what}` })
  if (a.action !== intent.kind) return fail(`the contract recorded "${a.action}"`)
  if ('circle' in body && a.circle !== String(body.circle)) return fail('for another circle')
  switch (intent.kind) {
    case 'deposit':
    case 'repay':
      if (amount !== intent.funds) return fail(`the contract recorded ${a.amount} umec, not ${intent.funds}`)
      return { state: 'reconciled', note: `the contract recorded your ${intent.funds} umec` }
    case 'cure':
      if (amount !== intent.funds || a.payer !== intent.payer) return fail('the recorded payment differs')
      return { state: 'reconciled', note: `paid ${intent.funds} umec; ${a.remaining} umec still owed` }
    case 'exit':
      return { state: 'reconciled', note: `${a.amount} umec credited, ready to withdraw` }
    case 'withdraw': {
      const sent = contractSends(tx).filter((s) => s.to === intent.payer)
      if (a.to !== intent.payer || sent.length !== 1 || sent[0].amount !== amount) return fail('no matching transfer to your wallet')
      return { state: 'reconciled', note: `${a.amount} umec sent to your wallet` }
    }
    case 'resolve':
      if (a.round !== String(body.round)) return fail('for another turn')
      return {
        state: 'reconciled',
        note:
          BigInt(a.drawn ?? '0') === 0n && a.draw_refused
            ? `turn settled; ${a.credited} umec credited and the advance was withheld (${a.draw_refused})`
            : `turn settled; ${a.credited} umec credited`,
      }
  }
}
