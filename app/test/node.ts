/**
 * A recorded ME Hub node. `chain.json` holds 62 public read-only responses captured at block 5,951,497
 * (after the recorded run ended at 5,945,248), keyed by URL. `serve` answers from it and applies one named
 * fault, so the real loader and verifier run against altered evidence exactly as they would in a browser.
 * The faults are the 49 cases from the independent review (P01 to P49), changing one thing each.
 */
import { readFileSync } from 'node:fs'
import evidence from '../src/evidence.json'
import type { RecordedStep } from '../src/verify'

type Recorded = { status: number; body: string }
const CACHE: Record<string, Recorded> = JSON.parse(readFileSync(new URL('./chain.json', import.meta.url), 'utf8'))
const steps = evidence as unknown as RecordedStep[]
const cap = steps.find((s) => s.reason?.includes('capacity'))!
const withheld = steps.find((s) => s.wasm?.draw_refused?.includes('overdue'))!

type Json = Record<string, any>
const exec = (t: Json) => t.tx.body.messages[0]
const wasm = (t: Json) => t.events.find((e: Json) => e.type === 'wasm')
const down: Recorded = { status: 503, body: '{}' }
const notFound = Object.values(CACHE).find((r) => r.status === 500)!
const smartData = (pred: (d: Json) => boolean) => Object.values(CACHE).find((r) => r.status === 200 && (() => { try { return pred(JSON.parse(r.body).data ?? {}) } catch { return false } })())!

export const CASES: [id: string, name: string, want: 'Verified' | 'Mismatch' | 'Incomplete' | 'not Verified'][] = [
  ['P01', 'baseline', 'Verified'],
  ['P02', 'V2a missing approval', 'Mismatch'],
  ['P03', 'V2b missing capacity receipt', 'Incomplete'],
  ['P04', 'V2c different reason', 'Mismatch'],
  ['P05', 'V2d wrong code', 'Mismatch'],
  ['P06', 'V2e admin unavailable', 'Incomplete'],
  ['P07', 'V2e admin set', 'Mismatch'],
  ['P08', 'V2f checksum', 'Mismatch'],
  ['P09', 'V2g account cap', 'Mismatch'],
  ['P10', 'V2g config cap', 'Mismatch'],
  ['P11', 'V2h cutoff', 'Mismatch'],
  ['P12', 'V2i deposit', 'Mismatch'],
  ['P13', 'V2i withdrawal', 'Mismatch'],
  ['P14', 'V2j offline', 'Incomplete'],
  ['P15', 'V2j short', 'not Verified'],
  ['P16', 'V2j repeated', 'not Verified'],
  ['P17', 'V2j missing proposal', 'not Verified'],
  ['P18', 'V2j unavailable proposal', 'Incomplete'],
  ['P19', 'V2j malformed data', 'not Verified'],
  ['P20', 'V2j missing receipt data', 'not Verified'],
  ['P21', 'V2j batch', 'not Verified'],
  ['P22', 'V2k restored', 'Verified'],
  ['P23', 'V2f wasm bytes', 'Mismatch'],
  ['P24', 'window unavailable', 'Incomplete'],
  ['P25', 'window behind history', 'not Verified'],
  ['P26', 'other chain', 'Mismatch'],
  ['P27', 'other contract metadata', 'Mismatch'],
  ['P28', 'receipt hash', 'Mismatch'],
  ['P29', 'receipt height', 'Mismatch'],
  ['P30', 'receipt time', 'Mismatch'],
  ['P31', 'receipt extra denom', 'Mismatch'],
  ['P32', 'receipt code', 'Mismatch'],
  ['P33', 'receipt source', 'Mismatch'],
  ['P34', 'receipt extra execution', 'not Verified'],
  ['P35', 'history inconsistent signer', 'Mismatch'],
  ['P36', 'history other recipient order', 'Mismatch'],
  ['P37', 'history missing instantiate', 'not Verified'],
  ['P38', 'expired agreement', 'Mismatch'],
  ['P39', 'wrong stored approval', 'Mismatch'],
  ['P40', 'duplicate circle for Y', 'not Verified'],
  ['P41', 'duplicate ledger', 'not Verified'],
  ['P42', 'changed X seat DID', 'Mismatch'],
  ['P43', 'wrong reservation', 'Mismatch'],
  ['P44', 'wrong custody breakdown', 'Mismatch'],
  ['P45', 'wrong bank in custody', 'Mismatch'],
  ['P46', 'wrong ledger availability', 'Mismatch'],
  ['P47', 'broken debt', 'Mismatch'],
  ['P48', 'unknown call in history', 'not Verified'],
  ['P49', 'V2k final', 'Verified'],
]

/** Applies fault `name` to the recorded answer for `url`; returns the (possibly replaced) response. */
function change(name: string, url: string, j: Json): Recorded | undefined {
  const h = j.tx_responses as Json[] | undefined
  const tx = j.tx_response as Json | undefined
  const d = j.data as Json | undefined
  switch (name) {
    case 'V2a missing approval':
      if (h) {
        const i = h.findIndex((t) => exec(t).msg?.approve)
        h.splice(i, 1)
        j.txs.splice(i, 1)
        j.total = String(h.length)
      }
      break
    case 'V2b missing capacity receipt':
      if (tx?.txhash === cap.txhash) return down
      break
    case 'V2c different reason':
      if (tx?.txhash === cap.txhash) tx.raw_log = 'failed to execute: unrelated error'
      break
    case 'V2d wrong code':
      if (j.contract_info) j.contract_info.code_id = '999'
      break
    case 'V2e admin unavailable':
      if (j.contract_info) return down
      break
    case 'V2e admin set':
      if (j.contract_info) j.contract_info.admin = j.contract_info.creator
      break
    case 'V2f checksum':
      if (j.code_info) j.code_info.data_hash = '0'.repeat(64)
      break
    case 'V2f wasm bytes':
      if (j.code_info) {
        const bytes = Buffer.from(j.data, 'base64')
        bytes[bytes.length - 1] ^= 1
        j.data = bytes.toString('base64')
      }
      break
    case 'V2g account cap':
      if (d?.cap) d.cap = '2000000'
      break
    case 'V2g config cap':
      if (d?.borrow_cap) d.borrow_cap = '2000000'
      break
    case 'V2h cutoff':
      if (d?.circle) d.circle.cutoff += 50000
      break
    case 'V2i deposit':
      if (h) exec(h.find((t) => exec(t).msg?.deposit)!).funds[0].amount = '1000001'
      break
    case 'V2i withdrawal':
      if (h) {
        const outs = h.filter((t) => exec(t).msg?.withdraw).map((t) => t.events.filter((e: Json) => e.type === 'transfer').at(-1).attributes.find((a: Json) => a.key === 'recipient'))
        ;[outs[0].value, outs[1].value] = [outs[1].value, outs[0].value]
      }
      break
    case 'V2j offline':
      return down
    case 'V2j short':
      if (h) j.total = String(h.length * 2 + 1)
      if (url.includes('page=2&')) {
        j.tx_responses = []
        j.txs = []
      }
      break
    case 'V2j repeated':
      if (h) {
        h.push(h[2])
        j.txs.push(j.txs[2])
        j.total = String(h.length)
      }
      break
    case 'V2j missing proposal':
      if (d?.proposal?.id === 2) return notFound
      break
    case 'V2j unavailable proposal':
      if (d?.proposal?.id === 2) return down
      break
    case 'V2j malformed data':
      if (d?.proposal?.id === 2) return { status: 200, body: '{}' }
      break
    case 'V2j missing receipt data':
      if (tx?.txhash === cap.txhash) return { status: 200, body: '{}' }
      break
    case 'V2j batch':
      if (h) h[3].tx.body.messages.push(exec(h[3]))
      break
    case 'window unavailable':
      if (j.block) return down
      break
    case 'window behind history':
      if (j.block) j.block.header.height = '5945094'
      break
    case 'other chain':
      if (j.block) j.block.header.chain_id = 'different-network'
      break
    case 'other contract metadata':
      if (j.contract_info) j.address = 'different-contract'
      break
    case 'receipt hash':
      if (tx?.txhash === cap.txhash) tx.txhash = '0'.repeat(64)
      break
    case 'receipt height':
      if (tx?.txhash === withheld.txhash) tx.height = '12345'
      break
    case 'receipt time':
      if (tx?.txhash === withheld.txhash) tx.timestamp = '2026-12-20T07:39:20Z'
      break
    case 'receipt extra denom':
      if (tx?.txhash === withheld.txhash) exec(tx).funds.push({ amount: '1', denom: 'utest' })
      break
    case 'receipt code':
      if (tx?.txhash === cap.txhash) tx.code = 11
      break
    case 'receipt source':
      if (tx?.txhash === withheld.txhash) wasm(tx).attributes.find((a: Json) => a.key === '_contract_address').value = 'other'
      break
    case 'receipt extra execution':
      if (tx?.txhash === withheld.txhash) tx.tx.body.messages.push({ ...exec(tx) })
      break
    case 'history inconsistent signer':
      if (h) exec(h[2]).sender = exec(h[3]).sender
      break
    case 'history other recipient order':
      if (h) exec(h[1]).msg.propose.members.reverse()
      break
    case 'history missing instantiate':
      if (h) {
        h.shift()
        j.txs.shift()
        j.total = String(h.length)
      }
      break
    case 'expired agreement':
      if (d?.proposal?.id === 1) d.proposal.expires = 1
      break
    case 'wrong stored approval':
      if (d?.proposal?.id === 1) d.proposal.approvals[0] = false
      break
    case 'duplicate circle for Y':
      if (d?.circle?.id === 3) return smartData((x) => x.circle?.id === 1)
      break
    case 'duplicate ledger':
      if (d?.used === '500000') return smartData((x) => x.used === '300000')
      break
    case 'changed X seat DID':
      if (d?.circle?.id === 1) d.circle.seats[0].did = d.circle.seats[1].did
      break
    case 'wrong reservation':
      if (d?.circle?.id === 1) d.circle.seats[2].reserved = '900000'
      break
    case 'wrong custody breakdown':
      if (d?.total) {
        d.saved = '0'
        d.claimable = d.total
      }
      break
    case 'wrong bank in custody':
      if (d?.total) d.bank = '99'
      break
    case 'wrong ledger availability':
      if (d?.used === '500000') d.available = '1000000'
      break
    case 'broken debt':
      if (d?.circle?.id === 1) d.debts[0].amount = '200001'
      break
    case 'unknown call in history':
      if (h) {
        const x = structuredClone(h[1])
        x.txhash = '1'.repeat(64)
        exec(x).msg = { unhandled: {} }
        h.push(x)
        j.txs.push(x.tx)
        j.total = String(h.length)
      }
      break
  }
  return undefined
}

/** A fetch that answers from the recording with fault `name` applied, and counts what it served. */
export function recordedNode(name: string) {
  const stats = { requests: 0, mutated: 0, unknown: [] as string[] }
  const fetch = async (input: string | URL | Request): Promise<Response> => {
    // A browser percent-encodes the quotes in the history query; match the recording the same way.
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url).href
    stats.requests++
    const rec = CACHE[url.replace('page=2&', 'page=1&')]
    if (!rec) {
      stats.unknown.push(url)
      throw new TypeError('Failed to fetch')
    }
    const j = JSON.parse(rec.body)
    const replaced = change(name, url, j)
    const out = replaced ?? { status: rec.status, body: JSON.stringify(j) }
    if (out.status !== rec.status || out.body !== JSON.stringify(JSON.parse(rec.body))) stats.mutated++
    return new Response(out.body, { status: out.status, headers: { 'content-type': 'application/json' } })
  }
  return { fetch, stats }
}
