/**
 * Legitimate histories the recording does not contain, built on the recorded evidence: a member whose
 * ME ID moved to a new wallet before approving, and a later repayment and withdrawal landing in one
 * block. Each has a positive case that must verify and a broken twin that must not.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { forgetReceipts, type TxResponse } from '../src/chain'
import { loadInputs } from '../src/proof-load'
import { verify, type Inputs } from '../src/verify'
import { recordedNode } from './node'

let baseline: Inputs

beforeAll(async () => {
  forgetReceipts()
  vi.stubGlobal('fetch', recordedNode('baseline').fetch)
  baseline = await loadInputs()
  vi.unstubAllGlobals()
})
afterEach(() => vi.unstubAllGlobals())

const history = (i: Inputs) => (i.history as { value: { txs: TxResponse[]; total: number } }).value
const exec = (t: TxResponse) => t.tx.body.messages[0] as { sender: string; msg: Record<string, Record<string, unknown>>; funds: { denom: string; amount: string }[] }
const wasm = (t: TxResponse) => t.events.find((e) => e.type === 'wasm')!.attributes
const set = (t: TxResponse, key: string, value: string) => (wasm(t).find((a) => a.key === key)!.value = value)
const NEW_WALLET = 'me1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq'

describe('an ME ID that moved to a new wallet before approving', () => {
  function rebound(approvedFromNewWallet: boolean): Inputs {
    const i = structuredClone(baseline)
    const p1 = (i.proposals as { value: { views: { proposal: { id: number; members: { address: string }[] }; seats: { address: string }[] }[] } }).value.views.find((v) => v.proposal.id === 1)!
    p1.proposal.members[3].address = NEW_WALLET
    p1.seats[3].address = NEW_WALLET
    if (approvedFromNewWallet) {
      const approval = history(i).txs.find((t) => exec(t).msg.approve?.proposal === 1 && wasm(t).some((a) => a.key === 'seat' && a.value === '3'))!
      exec(approval).sender = NEW_WALLET
      const step = i.recorded.find((s) => s.txhash === approval.txhash)!
      step.signer = NEW_WALLET
      const receipt = i.receipts[approval.txhash] as { ok: true; value: TxResponse }
      exec(receipt.value).sender = NEW_WALLET
    }
    return i
  }

  it('verifies, and says which seat moved', async () => {
    const result = await verify(rebound(true))
    expect(result.reasons).toEqual([])
    expect(result.checks.find((c) => c.label === 'proposal 1 terms digest')!.detail).toMatch(/seat 4 approved from a new wallet for the same ME ID/)
  })

  it('is a mismatch when a seat was approved by a wallet the proposal does not store, even with the proposed wallet unchanged', async () => {
    const i = structuredClone(baseline)
    const approval = history(i).txs.find((t) => exec(t).msg.approve?.proposal === 1 && wasm(t).some((a) => a.key === 'seat' && a.value === '3'))!
    exec(approval).sender = NEW_WALLET
    const result = await verify(i)
    expect(result.verdict).toBe('mismatch')
    expect(result.reasons.map((r) => r.detail).join(' ')).toMatch(/seat 4 was approved by me1q+, but the proposal stores/)
  })

  it('is a mismatch when the new wallet never approved', async () => {
    const result = await verify(rebound(false))
    expect(result.verdict).toBe('mismatch')
    // The contract stores the approving wallet, so the old wallet's approval cannot coexist with the new address.
    expect(result.reasons[0].detail).toMatch(/seat 4 was approved by \S+, but the proposal stores me1q+/)
  })
})

describe('a later repayment and withdrawal in one block', () => {
  const HEIGHT = 5_950_000
  function later(order: 'cure-first' | 'withdraw-first', block: 'readable' | 'unreadable' | 'same as index'): Inputs {
    const i = structuredClone(baseline)
    const txs = history(i).txs
    const cure = structuredClone(txs.find((t) => exec(t).msg.cure)!)
    const withdraw = structuredClone(txs.filter((t) => exec(t).msg.withdraw).at(-1)!)
    cure.txhash = 'C'.repeat(64)
    withdraw.txhash = 'D'.repeat(64)
    for (const t of [cure, withdraw]) {
      t.height = String(HEIGHT)
      t.timestamp = '2026-12-20T20:00:00Z'
    }
    exec(cure).msg.cure.expected_outstanding = '100000'
    set(cure, 'remaining', '0')
    const indexed = order === 'cure-first' ? [cure, withdraw] : [withdraw, cure]
    txs.push(...indexed)
    history(i).total += 2
    const inBlock = block === 'same as index' ? indexed : [cure, withdraw]
    i.blockOrder = { [HEIGHT]: block === 'unreadable' ? { ok: false, error: '503 unavailable' } : { ok: true, value: inBlock.map((t) => t.txhash) } }

    // What the contract holds afterwards: Ada's debt to Ben is gone and her borrowing ledger frees it.
    const circle1 = (i.circles as { value: { circle: { id: number }; debts: { debtor: number; creditor: number }[] }[] }).value.find((c) => c.circle.id === 1)!
    circle1.debts = circle1.debts.filter((d) => !(d.debtor === 0 && d.creditor === 1))
    const ada = (i.accounts as { value: { did: string; used: string; available: string }[] }).value.find((a) => a.used === '500000')!
    ada.used = '400000'
    ada.available = '600000'
    return i
  }

  it('verifies when the block confirms the index order, and keeps the recorded run intact', async () => {
    const result = await verify(later('cure-first', 'readable'))
    expect(result.reasons).toEqual([])
    expect(result.checks.find((c) => c.label === 'execution order')!.detail).toMatch(/order within block 5950000 \(2\) taken from the block itself/)
    expect(result.checks.filter((c) => c.scope === 'recording').every((c) => c.status === 'pass')).toBe(true)
  })

  it('is a mismatch when the index contradicts the block', async () => {
    const result = await verify(later('withdraw-first', 'readable'))
    expect(result.verdict).toBe('mismatch')
    expect(result.scopes.recording).toBe('pass')
    expect(result.reasons[0].detail).toMatch(/the index orders block 5950000 differently/)
  })

  it('is a mismatch when the block itself puts the withdrawal before the repayment that funds it', async () => {
    const result = await verify(later('withdraw-first', 'same as index'))
    expect(result.verdict).toBe('mismatch')
    expect(result.scopes.recording).toBe('pass')
    expect(result.reasons.map((r) => r.label)).toContain('withdrawal by ME ID 2612190635588')
  })

  it('stays incomplete, never verified, when the block order cannot be read', async () => {
    const result = await verify(later('cure-first', 'unreadable'))
    expect(result.scopes).toEqual({ recording: 'pass', current: 'incomplete' })
    expect(result.reasons[0].detail).toMatch(/block 5950000 holds 2 Eranos transactions and its transaction order could not be read/)
  })
})
