import { describe, expect, it } from 'vitest'
import { simulate, type Miss } from '../src/simulate'
import { readFileSync } from 'node:fs'
import vectors from './choice-vectors.json'

const DIDS = ['ada', 'ben', 'chi', 'dara', 'eli']
const UNIT = 100_000n

/** Bit `t*(t-1)/2 + debtor` of the Rust mask means the debtor skips repaying turn `t`. */
function missesOf(mask: number): Miss[] {
  const out: Miss[] = []
  for (let t = 1; t <= 3; t++) for (let d = 0; d < t; d++) if (mask & (1 << ((t * (t - 1)) / 2 + d))) out.push({ debtor: d, round: t })
  return out
}

describe('simulator against the contract (tests/choice.rs)', () => {
  it('reproduces all 192 Rust runs', () => {
    expect(vectors).toHaveLength(192)
    for (const [q, mask, payouts] of vectors as [number, number, number[]][]) {
      const limits = [2, 2, 2, q, 0].map((v) => BigInt(v) * UNIT)
      const sim = simulate(DIDS, limits, 10n * UNIT, missesOf(mask))
      expect(sim.payouts.map((p) => Number(p / UNIT)), `q=${q} mask=${mask}`).toEqual(payouts)
    }
  })

  it('bounds what Dara can lose by three times her limit', () => {
    for (const q of [0, 1, 2]) {
      const limits = [2, 2, 2, q, 0].map((v) => BigInt(v) * UNIT)
      const worst = Array.from({ length: 64 }, (_, m) => simulate(DIDS, limits, 10n * UNIT, missesOf(m)).unpaid[3]).reduce((a, b) => (a > b ? a : b))
      expect(worst).toBe(BigInt(3 * q) * UNIT)
    }
  })
})

/** Rows written by contracts/eranos/tests/second_seat.rs with ERANOS_BEN_CSV set: Ben's limit varied, order unchanged. */
const ben = readFileSync(new URL('./second-seat.csv', import.meta.url), 'utf8')
  .trim()
  .split('\n')
  .slice(1)
  .map((line) => line.split(',').map(Number))

describe("Ben's seat against the contract (tests/second_seat.rs)", () => {
  it('reproduces all 192 Rust runs: every payout, what Ben drew and what Ada still owes him', () => {
    expect(ben).toHaveLength(192)
    for (const [q, mask, ...rest] of ben) {
      const [payouts, drawn, owed] = [rest.slice(0, 5), rest[5], rest[8]]
      const limits = [2, q, 2, 2, 0].map((v) => BigInt(v) * UNIT)
      const sim = simulate(DIDS, limits, 10n * UNIT, missesOf(mask))
      const label = `q=${q} mask=${mask}`
      expect(sim.payouts.map((p) => Number(p / UNIT)), label).toEqual(payouts)
      expect(Number((sim.drew[1] ? sim.advances[1] : 0n) / UNIT), label).toBe(drawn)
      expect(Number(sim.unpaid[1] / UNIT), label).toBe(owed)
    }
  })
})
