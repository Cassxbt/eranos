/** Exact demo-unit amounts. One unit is 100,000 umec, so five decimal places reach a single umec. */
import { UNIT, units } from './chain'

export type Parsed = { ok: true; umec: bigint } | { ok: false; error: string }

const DECIMALS = 5

/** Parses what a member typed into integer umec, refusing anything that is not exactly payable. */
export function parseUnits(input: string, max: bigint): Parsed {
  const text = input.trim()
  if (!text) return { ok: false, error: 'Enter an amount.' }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(text)
  if (!m || (!m[1] && !m[2])) return { ok: false, error: 'Enter a plain amount such as 1 or 0.5.' }
  const frac = m[2] ?? ''
  if (frac.length > DECIMALS) return { ok: false, error: 'Amounts go to five decimal places at most (1 umec).' }
  const umec = BigInt(m[1] || '0') * UNIT + BigInt(frac.padEnd(DECIMALS, '0') || '0')
  if (umec === 0n) return { ok: false, error: 'Enter more than zero.' }
  if (umec > max) return { ok: false, error: `That is more than the ${units(max)} still owed.` }
  return { ok: true, umec }
}

