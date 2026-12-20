/**
 * A recorded ME Hub node for the unit suite: a fetch that answers from test/chain.json with one of the
 * 49 review faults applied (see e2e/faults.mjs), so the real loader and verifier run on altered evidence.
 */
import { answer, resetFaults } from '../e2e/faults.mjs'
export { CASES } from '../e2e/faults.mjs'

export function recordedNode(name: string) {
  resetFaults()
  const stats = { requests: 0, mutated: 0, unknown: [] as string[] }
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    // A browser percent-encodes the quotes in the history query; match the recording the same way.
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).href
    stats.requests++
    const a = answer(name, url)
    if (!a) {
      stats.unknown.push(url)
      throw new TypeError('Failed to fetch')
    }
    if (a.mutated) stats.mutated++
    return new Response(a.out.body, { status: a.out.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetch, stats }
}
