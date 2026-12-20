/** Opt-in: the real loader and verifier against the live public node (`npm run live`). Never part of the default suite. */
import { expect, it } from 'vitest'
import { loadInputs } from '../src/proof-load'
import { verify } from '../src/verify'

it.runIf(process.env.LIVE === '1')('the live node verifies the recorded run and the current state', { timeout: 300_000 }, async () => {
  const result = await verify(await loadInputs())
  expect(result.reasons.map((r) => `${r.label}: ${r.detail}`)).toEqual([])
  expect(result.verdict).toBe('pass')
})
