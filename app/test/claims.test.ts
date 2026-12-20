/** Numbers quoted to judges must equal what actually runs. */
import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { CONTRACT_TESTS, EVIDENCE_FAULTS } from '../src/claims'
import { CASES } from './node'

const contract = new URL('../../contracts/eranos/', import.meta.url)
const rust = (dir: string) => readdirSync(new URL(dir, contract)).filter((f) => f.endsWith('.rs')).map((f) => readFileSync(new URL(`${dir}${f}`, contract), 'utf8'))

describe('quoted counts', () => {
  it('the contract test count matches every #[test] in the contract sources', () => {
    const count = [...rust('src/'), ...rust('tests/')].reduce((n, text) => n + (text.match(/#\[test\]/g)?.length ?? 0), 0)
    expect(CONTRACT_TESTS).toBe(count)
    expect(readFileSync(new URL('../../README.md', import.meta.url), 'utf8')).toContain(`CosmWasm contract (Rust), ${count} tests`)
  })

  it('the evidence-fault count matches the fault list', () => {
    expect(EVIDENCE_FAULTS).toBe(CASES.length)
  })
})
