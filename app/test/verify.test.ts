/**
 * The proof page's verdict under each manipulation the reviewers listed. Every case starts from the
 * captured live evidence (test/fixture.json), changes one thing, and asserts the top-level verdict.
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { tamper, verify, type Inputs, type Group, type Status } from '../src/verify'

const path = new URL('./fixture.json', import.meta.url)
const fixture: Inputs | undefined = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
const fresh = () => structuredClone(fixture!) as Inputs
const down = { ok: false as const, error: '503 Service Unavailable' }

async function expectVerdict(inputs: Inputs, verdict: Status, group?: Group) {
  const r = await verify(inputs)
  expect(r.verdict).toBe(verdict)
  if (group) expect(r.groups[group]).toBe(verdict)
  return r
}

const refusal = (i: Inputs, pattern: RegExp) => i.recorded.find((s) => s.expect === 'refused' && pattern.test(s.reason ?? ''))!

describe.runIf(fixture)('proof verdict', () => {
  it('verifies the untouched evidence', async () => {
    const r = await expectVerdict(fresh(), 'pass')
    expect(r.checks.length).toBeGreaterThan(80)
  })

  it('V2a: a removed approval breaks consent even when the total is adjusted', async () => {
    await expectVerdict(tamper(fresh(), 'drop-approval'), 'mismatch', 'consent')
  })

  it('V2b: an unavailable refusal receipt is incomplete, not verified', async () => {
    const i = fresh()
    i.receipts[refusal(i, /capacity/).txhash] = down
    await expectVerdict(i, 'incomplete', 'recorded')
  })

  it('V2c: a refusal for another reason is a mismatch', async () => {
    const i = fresh()
    const step = refusal(i, /capacity/)
    const r = i.receipts[step.txhash]
    if (r.ok) r.value.raw_log = 'failed to execute message; message index: 0: out of gas'
    await expectVerdict(i, 'mismatch', 'recorded')
  })

  it('V2d: a different instantiated code is a deployment mismatch', async () => {
    const i = fresh()
    if (i.contractInfo.ok) i.contractInfo.value.code_id = '999'
    await expectVerdict(i, 'mismatch', 'deployment')
  })

  it('V2e: missing contract metadata leaves the admin unknown', async () => {
    const i = fresh()
    i.contractInfo = down
    const r = await expectVerdict(i, 'incomplete', 'deployment')
    expect(r.reasons[0].detail).toMatch(/admin unknown/)
  })

  it('V2e: an admin is a mismatch', async () => {
    const i = fresh()
    if (i.contractInfo.ok) i.contractInfo.value.admin = 'me1attacker'
    await expectVerdict(i, 'mismatch', 'deployment')
  })

  it('V2f: a different code checksum is a mismatch', async () => {
    const i = fresh()
    if (i.codeChecksum.ok) i.codeChecksum.value = 'ab' + i.codeChecksum.value.slice(2)
    await expectVerdict(i, 'mismatch', 'deployment')
  })

  it('V2g: a changed cap is a mismatch', async () => {
    const i = fresh()
    if (i.accounts.ok) i.accounts.value[0].cap = '2000000'
    await expectVerdict(i, 'mismatch', 'state')
    const j = fresh()
    if (j.config.ok) j.config.value.borrow_cap = '2000000'
    await expectVerdict(j, 'mismatch', 'deployment')
  })

  it('V2h: moved deadlines are a state mismatch', async () => {
    const i = fresh()
    if (i.circles.ok) i.circles.value.forEach((c) => (c.circle.cutoff += 50_000))
    await expectVerdict(i, 'mismatch', 'state')
  })

  it('V2i: one extra umec, or swapped recipients, is a mismatch', async () => {
    await expectVerdict(tamper(fresh(), 'plus-one'), 'mismatch')
    await expectVerdict(tamper(fresh(), 'swap-beneficiary'), 'mismatch')
  })

  it('V2j: a total outage is incomplete', async () => {
    const i = fresh()
    for (const k of ['contractInfo', 'codeChecksum', 'config', 'history', 'proposals', 'circles', 'accounts', 'custody', 'bank'] as const) (i as any)[k] = down
    for (const h of Object.keys(i.receipts)) i.receipts[h] = down
    await expectVerdict(i, 'incomplete')
  })

  it('V2j: a short page is incomplete', async () => {
    const i = fresh()
    if (i.history.ok) i.history.value.txs.pop()
    const r = await verify(i)
    expect(r.verdict).not.toBe('pass')
    expect(r.groups.coverage).toBe('incomplete')
  })

  it('V2j: a repeated page is incomplete', async () => {
    const i = fresh()
    if (i.history.ok) {
      i.history.value.txs.push(i.history.value.txs[3])
      i.history.value.total += 1
    }
    expect((await verify(i)).groups.coverage).toBe('incomplete')
  })

  it('V2j: a missing intermediate proposal is not verified', async () => {
    const i = fresh()
    if (i.proposals.ok) i.proposals.value.splice(1, 1)
    expect((await verify(i)).verdict).not.toBe('pass')
  })

  it('V2j: a batched transaction is reported, not silently replayed', async () => {
    const i = fresh()
    if (i.history.ok) {
      const t = i.history.value.txs.find((t) => t.tx.body.messages.some((m: any) => m.msg && 'deposit' in m.msg))!
      t.tx.body.messages.push(structuredClone(t.tx.body.messages[0]))
    }
    expect((await verify(i)).groups.coverage).toBe('incomplete')
  })

  it('V2k: restoring the evidence verifies again', async () => {
    for (const kind of ['plus-one', 'swap-beneficiary', 'drop-approval'] as const) {
      expect((await verify(tamper(fresh(), kind))).verdict).toBe('mismatch')
      expect((await verify(tamper(fresh(), 'none'))).verdict).toBe('pass')
    }
  })
})
