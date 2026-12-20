import { describe, expect, it } from 'vitest'
import { units } from '../src/chain'
import { parseUnits } from '../src/money'

const ok = (input: string, max: bigint) => {
  const r = parseUnits(input, max)
  if (!r.ok) throw new Error(`${input}: ${r.error}`)
  return r.umec
}
const err = (input: string, max: bigint) => {
  const r = parseUnits(input, max)
  if (r.ok) throw new Error(`${input} was accepted as ${r.umec}`)
  return r.error
}

describe('parseUnits: decimal demo units to integer umec, never through Number', () => {
  it('accepts every exact amount from 1 umec to the outstanding balance', () => {
    expect(ok('0.00001', 200_000n)).toBe(1n)
    expect(ok('0.49999', 200_000n)).toBe(49_999n)
    expect(ok('0.5', 200_000n)).toBe(50_000n)
    expect(ok('0.50001', 200_000n)).toBe(50_001n)
    expect(ok('0.99999', 200_000n)).toBe(99_999n)
    expect(ok('1', 200_000n)).toBe(100_000n)
    expect(ok('1.5', 200_000n)).toBe(150_000n)
    expect(ok('2', 200_000n)).toBe(200_000n)
    expect(ok(' 2.00000 ', 200_000n)).toBe(200_000n)
  })

  it('takes the exact 0.5 left after 1.5 of 2 was paid, and refuses 1 against it', () => {
    expect(ok('0.5', 50_000n)).toBe(50_000n)
    expect(err('1', 50_000n)).toMatch(/more than the 0.5 still owed/)
    expect(err('0.50001', 50_000n)).toMatch(/more than/)
  })

  it('refuses zero, negatives, exponents, excess precision, non-numbers and empty input', () => {
    expect(err('0', 200_000n)).toMatch(/more than zero/)
    expect(err('0.00000', 200_000n)).toMatch(/more than zero/)
    expect(err('-1', 200_000n)).toMatch(/plain amount/)
    expect(err('1e0', 200_000n)).toMatch(/plain amount/)
    expect(err('0.000001', 200_000n)).toMatch(/five decimal places/)
    expect(err('Infinity', 200_000n)).toMatch(/plain amount/)
    expect(err('NaN', 200_000n)).toMatch(/plain amount/)
    expect(err('1,5', 200_000n)).toMatch(/plain amount/)
    expect(err('', 200_000n)).toMatch(/Enter/)
    expect(err('.', 200_000n)).toMatch(/plain amount/)
  })

  it('handles amounts beyond the safe integer range exactly', () => {
    const huge = 10n ** 30n + 1n
    expect(ok('10000000000000000000000000.00001', huge)).toBe(huge)
  })

  it('formats an outstanding balance as an input string that parses back to itself', () => {
    for (const v of [1n, 49_999n, 50_000n, 100_000n, 150_000n, 123_456_789n]) expect(ok(units(v), v)).toBe(v)
  })
})
