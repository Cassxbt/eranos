/** Opt-in live read: `npm run capture` saves what the proof page reads into test/fixture.json. */
import { writeFileSync } from 'node:fs'
import { it } from 'vitest'
import { loadInputs } from '../src/proof-load'

it.runIf(process.env.LIVE === '1')('captures the live evidence', { timeout: 300_000 }, async () => {
  const inputs = await loadInputs()
  writeFileSync(new URL('./fixture.json', import.meta.url), JSON.stringify(inputs))
})
