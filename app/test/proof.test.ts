/**
 * The proof verdict under each of the 49 evidence faults from the independent review, through the real
 * loader and verifier. A case passes only if its fault was actually served, no request fell outside the
 * recording, and the verdict and its decisive reason are the expected ones.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { forgetReceipts } from '../src/chain'
import { loadInputs } from '../src/proof-load'
import { tamper, verify, type Result } from '../src/verify'
import { CASES, recordedNode } from './node'

const WORD = { pass: 'Verified', mismatch: 'Mismatch', incomplete: 'Incomplete' } as const

async function run(name: string) {
  forgetReceipts()
  const node = recordedNode(name)
  vi.stubGlobal('fetch', node.fetch)
  const inputs = await loadInputs()
  const result = await verify(inputs)
  return { inputs, result, stats: node.stats }
}

const first = (r: Result) => `${r.reasons[0]?.label}: ${r.reasons[0]?.detail}`

afterEach(() => vi.unstubAllGlobals())

describe('proof verdict on the recorded node', () => {
  it.each(CASES)('%s %s → %s', async (_id, name, want) => {
    const { result, stats } = await run(name)
    expect(stats.unknown).toEqual([])
    if (want !== 'Verified') expect(stats.mutated).toBeGreaterThan(0)
    const got = WORD[result.verdict]
    if (want === 'not Verified') expect(got).not.toBe('Verified')
    else expect(got, first(result)).toBe(want)
    if (want === 'Verified') {
      expect(result.scopes).toEqual({ recording: 'pass', current: 'pass' })
      expect(result.reasons).toEqual([])
    }
  })

  it('names the decisive fact for representative faults', async () => {
    const reason = async (name: string) => first((await run(name)).result)
    expect(await reason('V2a missing approval')).toMatch(/proposal 1 (stored approvals: stored \[true, true, true, true, true\] but the history gives \[false|consent at lock)/)
    expect(await reason('V2c different reason')).toMatch(/refused for another reason: failed to execute: unrelated error/)
    expect(await reason('V2d wrong code')).toMatch(/code 999; published code is 216/)
    expect(await reason('V2f wasm bytes')).toMatch(/downloaded code bytes: SHA-256 of the bytes served/)
    expect(await reason('other chain')).toMatch(/network: the node serves different-network/)
    expect(await reason('other contract metadata')).toMatch(/instance address: the node answered for different-contract/)
    expect(await reason('receipt hash')).toMatch(/returned transaction 000000000000/)
    expect(await reason('receipt height')).toMatch(/block 12345, recorded 5945237/)
    expect(await reason('receipt code')).toMatch(/refused with code 11, recorded code 5/)
    expect(await reason('receipt source')).toMatch(/0 events from this contract/)
    expect(await reason('expired agreement')).toMatch(/proposal 1 proposer and expiry: stored proposer \S+ and expiry 1; history gives/)
    expect(await reason('wrong stored approval')).toMatch(/stored \[false, true, true, true, true\]/)
    expect(await reason('wrong custody breakdown')).toMatch(/contract books vs replay: saved 0 \(replay 7600000\)/)
    expect(await reason('wrong ledger availability')).toMatch(/available 1000000/)
  })

  it('keeps the recorded run verified when only current state is unavailable', async () => {
    const { result } = await run('window unavailable')
    expect(result.scopes.current).toBe('incomplete')
    expect(result.checks.filter((c) => c.group === 'recorded').every((c) => c.status === 'pass')).toBe(true)
  })

  it('reports a malformed proposal as incomplete instead of failing to render', async () => {
    const { result } = await run('V2j malformed data')
    expect(result.verdict).toBe('incomplete')
    expect(first(result)).toMatch(/malformed proposal 2|malformed answer/)
  })
})

describe('built-in local manipulations', () => {
  it.each(['plus-one', 'swap-beneficiary', 'drop-approval'] as const)('%s breaks the verdict, and the untouched evidence still verifies', async (kind) => {
    const { inputs } = await run('baseline')
    expect((await verify(tamper(inputs, kind))).verdict).toBe('mismatch')
    expect((await verify(inputs)).verdict).toBe('pass')
  })
})
