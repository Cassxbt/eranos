/**
 * Independent settlement replay. Recomputes every payout, debt and borrow-ledger entry from the
 * ordered on-chain messages and funds, without trusting the contract's own arithmetic, then compares
 * the result with what the contract emitted and with its live state.
 */
import type { TxResponse } from './chain'
import { attachedFunds, contractEvents, contractSends, executeMsg } from './chain'

export type Status = 'recomputed' | 'mismatch' | 'unverifiable'

export interface Check {
  tx?: string
  label: string
  status: Status
  detail: string
}

export interface ReplayTx {
  hash: string
  height: number
  time: number
  sender: string
  msg: Record<string, any>
  funds: bigint
  attrs: Record<string, string>
  sends: { to: string; amount: bigint }[]
}

export interface Terms {
  members: { did: string; address: string }[]
  limits: bigint[]
  contribution: bigint
  interval: number
}

interface RSeat {
  did: string
  /** The wallet the contract holds for this seat: the approving wallet at lock, then whoever last deposited or exited as its controller. */
  controller: string
  limit: bigint
  advance: bigint
  reserved: bigint
  drawn: bigint
  saved: bigint
  deposits: number
  deposited: boolean
  repaid: boolean
  skipped: boolean
  exited: boolean
}

interface RCircle {
  id: number
  contribution: bigint
  interval: number
  seats: RSeat[]
  round: number
  cutoff: number
  savingsOnly: boolean
  pending: bigint
  debts: Map<string, bigint>
  arrears: Map<string, bigint>
}

export interface ReplayState {
  circles: Map<number, RCircle>
  used: Map<string, bigint>
  claimable: Map<string, bigint>
  blocked: Set<string>
  active: Map<string, Set<number>>
}

const key = (i: number, j: number) => `${i}:${j}`
const min = (a: bigint, b: bigint) => (a < b ? a : b)
const add = (m: Map<string, bigint>, k: string, v: bigint) => m.set(k, (m.get(k) ?? 0n) + v)

/** One Eranos call with its single event from `contract`; anything else is not replayable. */
export function normalize(tx: TxResponse, contract: string): ReplayTx | undefined {
  const msg = executeMsg(tx)
  const events = contractEvents(tx, contract)
  if (!msg || events.length !== 1) return undefined
  const m = tx.tx.body.messages.find((m) => m['@type'] === '/cosmwasm.wasm.v1.MsgExecuteContract')!
  return {
    hash: tx.txhash,
    height: Number(tx.height),
    time: Math.floor(Date.parse(tx.timestamp) / 1000),
    sender: m.sender as string,
    msg,
    funds: attachedFunds(tx),
    attrs: events[0],
    sends: contractSends(tx),
  }
}

function advances(limits: bigint[]): bigint[] {
  return limits.map((qi, i) => limits.slice(i + 1).reduce((s, qj) => s + min(qi, qj), 0n))
}

export function replay(
  txs: ReplayTx[],
  terms: Map<number, Terms>,
  didOf: (address: string) => string | undefined,
): { state: ReplayState; checks: Check[] } {
  const state: ReplayState = {
    circles: new Map(),
    used: new Map(),
    claimable: new Map(),
    blocked: new Set(),
    active: new Map(),
  }
  const checks: Check[] = []
  const expect = (tx: ReplayTx, label: string, ok: boolean, detail: string) =>
    checks.push({ tx: tx.hash, label, status: ok ? 'recomputed' : 'mismatch', detail })

  const delinquent = (did: string, now: number, skip?: number): boolean => {
    if (state.blocked.has(did)) return true
    for (const id of state.active.get(did) ?? []) {
      if (id === skip) continue
      const c = state.circles.get(id)!
      if (c.round >= c.seats.length || now <= c.cutoff) continue
      const s = c.seats.findIndex((x) => x.did === did)
      if (c.debts.has(key(s, c.round)) && !c.seats[s].repaid) return true
    }
    return false
  }

  for (const tx of txs) {
    const [action, body] = Object.entries(tx.msg)[0] as [string, any]
    switch (action) {
      case 'lock': {
        const t = terms.get(body.proposal)
        if (!t) {
          checks.push({ tx: tx.hash, label: `lock ${body.proposal}`, status: 'unverifiable', detail: 'terms unavailable' })
          break
        }
        const adv = advances(t.limits)
        const circle: RCircle = {
          id: body.proposal,
          contribution: t.contribution,
          interval: t.interval,
          seats: t.members.map((m, i) => ({
            did: m.did,
            controller: m.address,
            limit: t.limits[i],
            advance: adv[i],
            reserved: adv[i],
            drawn: 0n,
            saved: 0n,
            deposits: 0,
            deposited: false,
            repaid: false,
            skipped: false,
            exited: false,
          })),
          round: 0,
          cutoff: tx.time + t.interval,
          savingsOnly: false,
          pending: 0n,
          debts: new Map(),
          arrears: new Map(),
        }
        for (const s of circle.seats) {
          add(state.used, s.did, s.reserved)
          if (!state.active.has(s.did)) state.active.set(s.did, new Set())
          state.active.get(s.did)!.add(circle.id)
        }
        state.circles.set(circle.id, circle)
        expect(tx, `circle ${circle.id} locks`, tx.attrs.reserved === adv.join(','), `reserves ${adv.join(', ')}`)
        break
      }
      case 'deposit': {
        const c = state.circles.get(body.circle)
        if (!c) {
          checks.push({ tx: tx.hash, label: `deposit into circle ${body.circle}`, status: 'unverifiable', detail: 'circle not in replay' })
          break
        }
        // Which seat a wallet held at that block comes from the contract's event; the amount and round are recomputed.
        const s = tx.attrs.seat !== undefined ? c.seats[Number(tx.attrs.seat)] : c.seats.find((x) => x.did === didOf(tx.sender))
        const ok = !!s && tx.funds === c.contribution && body.round === c.round
        if (s) {
          s.saved += tx.funds
          s.deposits += 1
          s.deposited = true
          s.controller = tx.sender
        }
        expect(tx, `circle ${c.id} round ${body.round + 1} deposit`, ok, `${tx.funds} umec from ME ID ${s?.did ?? 'unknown'}`)
        break
      }
      case 'repay': {
        const c = state.circles.get(body.circle)
        if (!c) break
        const due = c.debts.get(key(body.debtor, body.round)) ?? 0n
        c.seats[body.debtor].repaid = true
        c.pending += tx.funds
        expect(tx, `circle ${c.id} repayment by seat ${body.debtor + 1}`, due > 0n && tx.funds === due, `${tx.funds} umec, due ${due}`)
        break
      }
      case 'resolve': {
        const c = state.circles.get(body.circle)
        if (!c) {
          checks.push({ tx: tx.hash, label: `settle circle ${body.circle}`, status: 'unverifiable', detail: 'circle not in replay' })
          break
        }
        const t = body.round as number
        const n = c.seats.length
        let received = 0n
        const missed: number[] = []
        for (let i = 0; i < t; i++) {
          const x = c.debts.get(key(i, t))
          if (x === undefined) continue
          c.debts.delete(key(i, t))
          if (c.seats[i].repaid) {
            received += x
            add(state.used, c.seats[i].did, -x)
          } else {
            c.arrears.set(key(i, t), x)
            state.blocked.add(c.seats[i].did)
            c.savingsOnly = true
            missed.push(i)
          }
        }
        c.pending = 0n
        for (const s of c.seats.slice(t + 1)) if (!s.deposited && !s.exited) s.skipped = true
        const payee = c.seats[t]
        const saved = payee.saved
        payee.saved = 0n
        let drawn = 0n
        let identityRefusal = false
        if (!c.savingsOnly && payee.reserved > 0n) {
          let refused = payee.skipped || delinquent(payee.did, tx.time, c.id)
          for (let j = t + 1; j < n && !refused; j++) {
            if (min(payee.limit, c.seats[j].limit) === 0n) continue
            const f = c.seats[j]
            refused = !f.deposited || f.exited || delinquent(f.did, tx.time, c.id)
          }
          if (!refused && (tx.attrs.draw_refused ?? '').includes('could not be verified')) {
            // Identity status at that block is not recoverable from the message history.
            refused = true
            identityRefusal = true
          }
          if (!refused) {
            for (let j = t + 1; j < n; j++) {
              const x = min(payee.limit, c.seats[j].limit)
              if (x === 0n) continue
              c.seats[j].saved -= x
              c.debts.set(key(t, j), x)
            }
            drawn = payee.advance
            payee.reserved = 0n
            payee.drawn = drawn
          }
        }
        const releasing = c.savingsOnly ? c.seats.map((_, i) => i).filter((i) => i >= t) : [t]
        for (const i of releasing) {
          add(state.used, c.seats[i].did, -c.seats[i].reserved)
          c.seats[i].reserved = 0n
        }
        const credit = saved + received + drawn
        add(state.claimable, payee.did, credit)
        for (const s of c.seats) {
          s.deposited = false
          s.repaid = false
        }
        c.round += 1
        if (c.round >= n) {
          for (const s of c.seats) state.active.get(s.did)?.delete(c.id)
        } else {
          c.cutoff = Math.max(c.cutoff + c.interval, tx.time + c.interval)
        }
        const a = tx.attrs
        const ok =
          a.saved === saved.toString() &&
          a.repaid === received.toString() &&
          a.drawn === drawn.toString() &&
          a.credited === credit.toString() &&
          (a.missed ?? '') === missed.join(',')
        checks.push({
          tx: tx.hash,
          label: `circle ${c.id} round ${t + 1} settles`,
          status: ok ? (identityRefusal ? 'unverifiable' : 'recomputed') : 'mismatch',
          detail: `seat ${t + 1} gets ${saved} saved + ${received} repaid + ${drawn} advanced = ${credit}${missed.length ? `; missed by seat ${missed.map((m) => m + 1).join(', ')}` : ''}`,
        })
        break
      }
      case 'exit': {
        const c = state.circles.get(body.circle)
        if (!c) break
        const s = tx.attrs.seat !== undefined ? c.seats[Number(tx.attrs.seat)] : c.seats.find((x) => x.did === didOf(tx.sender))
        const amount = s?.saved ?? 0n
        if (s) {
          add(state.claimable, s.did, amount)
          s.saved = 0n
          s.exited = true
          s.controller = tx.sender
          state.active.get(s.did)?.delete(c.id)
        }
        expect(tx, `circle ${c.id} exit`, c.savingsOnly && tx.attrs.amount === amount.toString(), `${amount} umec of unadvanced savings released`)
        break
      }
      case 'cure': {
        const c = state.circles.get(body.circle)
        if (!c) break
        const k = key(body.debtor, body.creditor)
        const outstanding = c.arrears.get(k) ?? 0n
        const remaining = outstanding - tx.funds
        if (remaining === 0n) c.arrears.delete(k)
        else c.arrears.set(k, remaining)
        add(state.used, c.seats[body.debtor].did, -tx.funds)
        add(state.claimable, c.seats[body.creditor].did, tx.funds)
        const ok = BigInt(body.expected_outstanding) === outstanding && remaining >= 0n && tx.attrs.remaining === remaining.toString()
        expect(tx, `circle ${c.id} late repayment`, ok, `${tx.funds} umec to seat ${body.creditor + 1}, ${remaining} still owed`)
        break
      }
      case 'withdraw': {
        // The contract names the ME ID it paid; a rebound wallet withdraws for the same ID.
        const did = tx.attrs.did ?? didOf(tx.sender) ?? ''
        const amount = state.claimable.get(did) ?? 0n
        state.claimable.set(did, 0n)
        const send = tx.sends[0]
        const ok = tx.sends.length === 1 && send.to === tx.sender && send.amount === amount && tx.attrs.amount === amount.toString()
        expect(tx, `withdrawal by ME ID ${did}`, ok, `${amount} umec owed; bank sent ${send?.amount ?? 0n} to ${send?.to === tx.sender ? 'the signer' : 'another address'}`)
        break
      }
    }
  }
  return { state, checks }
}

export function custodyOf(state: ReplayState): bigint {
  let total = 0n
  for (const c of state.circles.values()) {
    total += c.pending
    for (const s of c.seats) total += s.saved
  }
  for (const v of state.claimable.values()) total += v
  return total
}
