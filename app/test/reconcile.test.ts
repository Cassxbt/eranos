/**
 * Judging an included transaction against the intent it was meant to carry out, on real receipts from
 * the recorded run. Code zero alone is never enough: the hash, the exact request and the contract's
 * recorded effect must all match.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { NETWORK, type TxResponse } from '../src/chain'
import { reconcile } from '../src/intent'
import { PINNED, RECORDED } from '../src/proof-load'

const chain: Record<string, { body: string }> = JSON.parse(readFileSync(new URL('./chain.json', import.meta.url), 'utf8'))
const step = (label: RegExp) => RECORDED.find((s) => label.test(s.label))!
const receipt = (hash: string): TxResponse => JSON.parse(chain[`${NETWORK.lcd}/cosmos/tx/v1beta1/txs/${hash}`].body).tx_response
const intentOf = (s: ReturnType<typeof step>) => ({
  contract: PINNED.contract,
  kind: Object.keys(s.msg)[0] as 'cure',
  msg: s.msg,
  funds: BigInt(s.funds),
  denom: 'umec',
  payer: s.signer,
})

describe('reconcile', () => {
  const cure = step(/Ada repays 1 of the 2/)
  const withdraw = step(/Ben withdraws his 8/)
  const withheld = step(/releases 0: Ada's 4 is withheld/)

  it('reconciles the recorded cure and withdrawal exactly', () => {
    expect(reconcile(intentOf(cure), cure.txhash, receipt(cure.txhash))).toEqual({ state: 'reconciled', note: 'paid 100,000 umec; 100,000 umec still owed' })
    expect(reconcile(intentOf(withdraw), withdraw.txhash, receipt(withdraw.txhash)).state).toBe('reconciled')
  })

  it('describes a successful settlement that released zero as withheld, not as a payout', () => {
    const r = reconcile(intentOf(withheld), withheld.txhash, receipt(withheld.txhash))
    expect(r.state).toBe('reconciled')
    expect(r.note).toMatch(/advance was withheld \(recipient ME ID \d+ has an overdue repayment\)/)
  })

  it('W21: a receipt for another hash never reconciles', () => {
    expect(reconcile(intentOf(cure), cure.txhash, receipt(withdraw.txhash)).state).toBe('unreconciled')
  })

  it('W20: code zero with the required effect missing stays unreconciled', () => {
    const tx = receipt(cure.txhash)
    tx.events = tx.events.filter((e) => e.type !== 'wasm')
    expect(reconcile(intentOf(cure), cure.txhash, tx)).toMatchObject({ state: 'unreconciled', note: 'expected one Eranos event, found 0' })
  })

  it('an effect from another contract is not merged in', () => {
    const tx = receipt(cure.txhash)
    for (const e of tx.events) for (const a of e.attributes) if (a.key === '_contract_address') a.value = 'me1other'
    expect(reconcile(intentOf(cure), cure.txhash, tx).state).toBe('unreconciled')
  })

  it('a different attached amount, sender or extra message is not the reviewed transaction', () => {
    expect(reconcile({ ...intentOf(cure), funds: 200_000n }, cure.txhash, receipt(cure.txhash)).state).toBe('unreconciled')
    expect(reconcile({ ...intentOf(cure), payer: withdraw.signer }, cure.txhash, receipt(cure.txhash)).state).toBe('unreconciled')
    const tx = receipt(cure.txhash)
    tx.tx.body.messages.push(structuredClone(tx.tx.body.messages[0]))
    expect(reconcile(intentOf(cure), cure.txhash, tx).state).toBe('unreconciled')
  })

  it('an included refusal is a failure with its reason, not a success', () => {
    const stale = step(/old balance is refused/)
    const r = reconcile(intentOf(stale), stale.txhash, receipt(stale.txhash))
    expect(r.state).toBe('failed')
    expect(r.note).toMatch(/expected 200000, actual 100000/)
  })

  it('a withdrawal without a matching transfer to the payer stays unreconciled', () => {
    const tx = receipt(withdraw.txhash)
    tx.events = tx.events.filter((e) => e.type !== 'transfer')
    expect(reconcile(intentOf(withdraw), withdraw.txhash, tx).state).toBe('unreconciled')
  })

  it('a code-zero receipt that clears another obligation, or an impossible balance, is never "Done"', () => {
    const attr = (tx: TxResponse, key: string) => tx.events.find((e) => e.type === 'wasm')!.attributes.find((a) => a.key === key)!
    const variants: [string, (tx: TxResponse) => void, RegExp][] = [
      ['wrong creditor', (tx) => (attr(tx, 'creditor').value = '2'), /for another debt/],
      ['wrong debtor', (tx) => (attr(tx, 'debtor').value = '3'), /for another debt/],
      ['another payer', (tx) => (attr(tx, 'payer').value = withdraw.signer), /from another payer/],
      ['missing remaining', (tx) => (tx.events.find((e) => e.type === 'wasm')!.attributes = tx.events.find((e) => e.type === 'wasm')!.attributes.filter((a) => a.key !== 'remaining')), /remaining balance is missing/],
      ['impossible remaining', (tx) => (attr(tx, 'remaining').value = '9000000'), /remaining balance 9000000; expected 100000/],
      ['garbage amount', (tx) => (attr(tx, 'amount').value = '1e5'), /recorded 1e5 umec, not 100000/],
    ]
    for (const [name, change, note] of variants) {
      const tx = receipt(cure.txhash)
      change(tx)
      const r = reconcile(intentOf(cure), cure.txhash, tx)
      expect(r.state, name).toBe('unreconciled')
      expect(r.note, name).toMatch(note)
      expect(r.note, name).not.toMatch(/undefined/)
    }
  })

  it('a settlement whose parts do not add up is not reconciled', () => {
    const tx = receipt(withheld.txhash)
    tx.events.find((e) => e.type === 'wasm')!.attributes.find((a) => a.key === 'credited')!.value = '1'
    expect(reconcile(intentOf(withheld), withheld.txhash, tx)).toMatchObject({ state: 'unreconciled', note: 'included, but with a settlement that does not add up' })
  })

  it('a refusal without a reason still reads as refused, with its code', () => {
    const tx = receipt(cure.txhash)
    tx.code = 5
    tx.raw_log = ''
    expect(reconcile(intentOf(cure), cure.txhash, tx)).toEqual({ state: 'failed', note: 'code 5, no reason given' })
  })
})

describe('exact account numbers', () => {
  it('keeps every digit and refuses lossy or malformed values', async () => {
    const { exactInteger } = await import('../src/signer')
    expect(exactInteger('9007199254740993')).toBe(9007199254740993n)
    expect(exactInteger(9007199254740993n)).toBe(9007199254740993n)
    expect(exactInteger({ toString: () => '42' })).toBe(42n)
    expect(exactInteger(42)).toBe(42n)
    expect(exactInteger(2 ** 53 + 2)).toBeUndefined()
    expect(exactInteger({ low: 42, high: 0, unsigned: true })).toBeUndefined()
    expect(exactInteger('-1')).toBeUndefined()
    expect(exactInteger('1e3')).toBeUndefined()
    expect(exactInteger(undefined)).toBeUndefined()
  })
})

describe('every recorded success reconciles against its own receipt', () => {
  it('all included steps, locks included, are confirmed as their recorded effect', () => {
    const results = RECORDED.filter((s) => s.expect === 'ok').map((s) => [s.label, reconcile({ ...intentOf(s), kind: Object.keys(s.msg)[0] as 'cure' }, s.txhash, receipt(s.txhash))] as const)
    expect(results.filter(([, r]) => r.state !== 'reconciled')).toEqual([])
    expect(results.length).toBe(40)
  })
})

describe('pending records', () => {
  it('one malformed entry is skipped without hiding the others from the double-send guard', async () => {
    const store = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) })
    vi.stubGlobal('window', { dispatchEvent: () => true })
    const { readPending, pendingFor } = await import('../src/pending')
    const { obligation } = await import('../src/intent')
    const good = { hash: 'A'.repeat(64), key: 'k', chainId: 'mechain_400-1', contract: PINNED.contract, payer: 'me1payer', kind: 'cure', title: 't', msg: { cure: { circle: 1, debtor: 0, creditor: 1, expected_outstanding: '100000' } }, funds: '100000', denom: 'umec', at: 0 }
    const bad = { ...good, hash: 'B'.repeat(64), msg: {} }
    store.set('eranos.pending.v1', JSON.stringify([bad, good]))
    expect(readPending().map((r) => r.hash)).toEqual([good.hash])
    expect(pendingFor(obligation('mechain_400-1', PINNED.contract, 'me1other', { cure: { circle: 1, debtor: 0, creditor: 1, expected_outstanding: '50000' } }))).toBe(true)
    vi.unstubAllGlobals()
  })
})
