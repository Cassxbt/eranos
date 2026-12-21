/** Which formation actions are offered, to whom, and when; and that every quote matches the contract's own. */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { NETWORK, type TxResponse } from '../src/chain'
import { lockProblem, proposalActions, quotesProblem, type Readiness } from '../src/formation-actions'
import { reconcile } from '../src/intent'
import { PINNED } from '../src/proof-load'
import type { AccountView, Config, IdentityView, ProposalView } from '../src/types'
import deployment from '../src/deployment.json'
import { advancesOf, fundingRiskOf, termsDigest } from '../src/verify'

const chain: Record<string, { status: number; body: string }> = JSON.parse(readFileSync(new URL('./chain.json', import.meta.url), 'utf8'))
const proposal = (id: number): ProposalView =>
  Object.values(chain)
    .filter((r) => r.status === 200)
    .map((r) => JSON.parse(r.body).data)
    .find((d) => d?.proposal?.id === id)
const me = (did: string, address: string): IdentityView => ({ did, address, active: true, kyc_level: 2 })
const config: Config = { ...deployment.instantiate_msg }
const account = (did: string, over: Partial<AccountView> = {}): AccountView => ({ did, used: '0', cap: config.borrow_cap, available: config.borrow_cap, blocked: false, claimable: '0', active_circles: [], ...over })
const ready = (v: ProposalView, over: (i: number) => Partial<AccountView> = () => ({})): Readiness => ({
  identities: v.proposal.members.map((m) => me(m.did, m.address)),
  accounts: v.proposal.members.map((m, i) => account(m.did, over(i))),
})

function open(id: number): ProposalView {
  const v = structuredClone(proposal(id))
  v.proposal.locked = false
  v.proposal.approvals = v.proposal.approvals.map(() => false)
  v.seats.forEach((s) => (s.approved = false))
  return v
}

describe('formation actions', () => {
  it('offers approval to a listed member, until expiry and not a second past it', async () => {
    const v = open(3)
    const digest = await termsDigest(NETWORK.chainId, PINNED.contract, v.proposal, 'umec')
    const ada = me(v.proposal.members[0].did, v.proposal.members[0].address)
    expect(proposalActions(v, digest, v.proposal.expires, ada, config, ready(v)).map((a) => a.kind)).toEqual(['approve'])
    expect(proposalActions(v, digest, v.proposal.expires + 1, ada, config, ready(v))).toEqual([])
    expect(proposalActions(v, digest, v.proposal.expires, me('2600000000000', 'me1x'), config, ready(v))).toEqual([])
  })

  it('offers revoke to an approved member, and lock to anyone once all have approved', async () => {
    const v = open(3)
    v.proposal.approvals = v.proposal.approvals.map(() => true)
    const digest = await termsDigest(NETWORK.chainId, PINNED.contract, v.proposal, 'umec')
    const ada = me(v.proposal.members[0].did, v.proposal.members[0].address)
    expect(proposalActions(v, digest, v.proposal.expires, ada, config, ready(v)).map((a) => a.kind)).toEqual(['revoke', 'lock'])
    const lock = proposalActions(v, digest, v.proposal.expires, null, config, ready(v))
    expect(lock.map((a) => [a.kind, a.anyone])).toEqual([['lock', true]])
  })

  it('offers nothing on a locked proposal or one whose stored digest differs from the recomputed one', async () => {
    const locked = structuredClone(proposal(1))
    const digest = await termsDigest(NETWORK.chainId, PINNED.contract, locked.proposal, 'umec')
    expect(proposalActions(locked, digest, 0, null, config, ready(locked))).toEqual([])
    const v = open(3)
    expect(proposalActions(v, '0'.repeat(64), 0, me(v.proposal.members[0].did, v.proposal.members[0].address), config, ready(v))).toEqual([])
  })

  it('offers no lock until readiness is read, and none the contract would refuse', async () => {
    const v = open(2)
    v.proposal.approvals = v.proposal.approvals.map(() => true)
    const digest = await termsDigest(NETWORK.chainId, PINNED.contract, v.proposal, 'umec')
    expect(proposalActions(v, digest, v.proposal.expires, null, config)).toEqual([])
    // Recorded proposal 2: Ada already had 6 in use from circle 1, and the contract refused this lock.
    const adaUsed = ready(v, (i) => (i === 0 ? { used: '600000', active_circles: [1] } : {}))
    expect(lockProblem(v, config, adaUsed)).toBe('Seat 1: 6 units in use plus 6 more would pass the 10-unit cap')
    expect(proposalActions(v, digest, v.proposal.expires, null, config, adaUsed)).toEqual([])
    expect(lockProblem(v, config, ready(v, (i) => (i === 1 ? { blocked: true } : {})))).toMatch(/Seat 2: blocked/)
    expect(lockProblem(v, config, ready(v, (i) => (i === 4 ? { blocked: true } : {})))).toBeNull()
    expect(lockProblem(v, config, ready(v, (i) => (i === 2 ? { active_circles: [1, 2, 3, 4] } : {})))).toMatch(/Seat 3: already in 4 active circles/)
    const moved = ready(v)
    moved.identities[3] = { ...moved.identities[3]!, address: 'me1elsewhere' }
    expect(lockProblem(v, config, moved)).toMatch(/Seat 4: the approving wallet no longer controls/)
    const unread = ready(v)
    unread.accounts[0] = undefined
    expect(lockProblem(v, config, unread)).toMatch(/could not be read/)
  })

  it('withholds every action when the node\'s seat figures do not follow from the signed limits', async () => {
    const v = open(3)
    const digest = await termsDigest(NETWORK.chainId, PINNED.contract, v.proposal, 'umec')
    v.seats[4].max_funding_risk = '0'
    expect(quotesProblem(v)).toBe("the node's figures for seat 5 do not follow from the agreed limits")
    expect(proposalActions(v, digest, v.proposal.expires, me(v.proposal.members[4].did, v.proposal.members[4].address), config, ready(v))).toEqual([])
  })

  it('offers a second approval when the stored address is an earlier wallet, and none below the KYC level', async () => {
    const v = open(3)
    v.proposal.approvals[0] = true
    const digest = await termsDigest(NETWORK.chainId, PINNED.contract, v.proposal, 'umec')
    const moved = me(v.proposal.members[0].did, 'me1newwallet')
    expect(proposalActions(v, digest, v.proposal.expires, moved, config, ready(v)).map((a) => [a.kind, a.title])).toEqual([['approve', 'Approve proposal 3 again from this wallet']])
    const low = { ...me(v.proposal.members[1].did, v.proposal.members[1].address), kyc_level: 1 }
    expect(proposalActions(v, digest, v.proposal.expires, low, config, ready(v))).toEqual([])
  })

  it('recomputes the contract quotes for all three recorded proposals', () => {
    for (const id of [1, 2, 3]) {
      const v = proposal(id)
      const limits = v.proposal.limits.map(BigInt)
      expect(advancesOf(limits).map(String)).toEqual(v.seats.map((s) => s.advance))
      expect(fundingRiskOf(limits).map(String)).toEqual(v.seats.map((s) => s.max_funding_risk))
    }
  })
})

describe('formation receipts', () => {
  it('a proposal receipt without its number, digest or expiry is held', () => {
    const intent = { contract: PINNED.contract, kind: 'propose' as const, msg: { propose: { members: ['me1a'], limits: ['0'], contribution: '1', interval_secs: 30 } }, funds: 0n, denom: 'umec', payer: 'me1p' }
    const tx = {
      txhash: 'A'.repeat(64),
      height: '1',
      code: 0,
      raw_log: '',
      gas_used: '1',
      gas_wanted: '1',
      timestamp: '2026-12-21T00:00:00Z',
      events: [{ type: 'wasm', attributes: [{ key: '_contract_address', value: PINNED.contract }, { key: 'action', value: 'propose' }, { key: 'proposal', value: '7' }] }],
      tx: { body: { messages: [{ '@type': '/cosmwasm.wasm.v1.MsgExecuteContract', sender: 'me1p', contract: PINNED.contract, msg: intent.msg, funds: [] }] }, auth_info: { fee: { amount: [] } } },
    } as TxResponse
    expect(reconcile(intent, 'A'.repeat(64), tx).state).toBe('unreconciled')
    tx.events[0].attributes.push({ key: 'digest', value: 'f'.repeat(64) }, { key: 'expires', value: '100' })
    expect(reconcile(intent, 'A'.repeat(64), tx)).toEqual({ state: 'reconciled', note: `proposal 7 created with terms ${'f'.repeat(12)}…; nobody has approved it yet` })
  })
})
