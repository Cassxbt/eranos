/**
 * Browser acceptance harness. The production build is served from disk, the ME Hub node is answered
 * from the recorded responses in test/chain.json, and every other request is blocked, so nothing leaves
 * the machine. A scriptable stand-in for Keplr records every call; broadcasts are decoded and counted.
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium } from 'playwright-core'
import { TxBody, TxRaw } from 'cosmjs-types/cosmos/tx/v1beta1/tx'
import { MsgExecuteContract } from 'cosmjs-types/cosmwasm/wasm/v1/tx'

export const ORIGIN = 'http://localhost:4173'
export const LCD = 'https://beta-hub-1317.explorer-testnet.me'
const ROOT = new URL('..', import.meta.url).pathname
export const CHAIN = JSON.parse(readFileSync(join(ROOT, 'test/chain.json'), 'utf8'))
export const EVIDENCE = JSON.parse(readFileSync(join(ROOT, 'src/evidence.json'), 'utf8'))
export const MEMBERS = JSON.parse(readFileSync(join(ROOT, 'src/demo-members.json'), 'utf8'))
export const CONTRACT = JSON.parse(readFileSync(join(ROOT, 'src/deployment.json'), 'utf8')).contract
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain', '.json': 'application/json' }

/** The contract query a smart-query URL carries, or undefined for any other URL. */
export function smartQuery(url) {
  const m = /\/smart\/([^?]+)/.exec(url)
  return m ? JSON.parse(Buffer.from(decodeURIComponent(m[1]), 'base64').toString()) : undefined
}
export const recorded = (url) => {
  const r = CHAIN[url]
  return r && { status: r.status, json: JSON.parse(r.body) }
}

/** Decodes a broadcast's tx bytes into what was actually sent. */
export function decodeBroadcast(body) {
  const { tx_bytes } = JSON.parse(body)
  const bytes = Buffer.from(tx_bytes, 'base64')
  const raw = TxRaw.decode(bytes)
  const tx = TxBody.decode(raw.bodyBytes)
  const m = MsgExecuteContract.decode(tx.messages[0].value)
  return {
    hash: createHash('sha256').update(bytes).digest('hex').toUpperCase(),
    sender: m.sender,
    contract: m.contract,
    msg: JSON.parse(Buffer.from(m.msg).toString()),
    funds: m.funds.map((c) => ({ denom: c.denom, amount: c.amount })),
    memo: tx.memo,
  }
}

/** The fake extension, installed before any page script runs. Its behaviour is switched from the test. */
const KEPLR = `(() => {
  const state = { calls: [], key: null, mode: 'ok', hold: null, release: null, onSign: null, holdHash: false, hashHeld: false, releaseHash: null }
  window.__keplr = state
  // Lets a test pause the signer right after it computes the transaction hash, before it decides to send.
  const digest = crypto.subtle.digest.bind(crypto.subtle)
  crypto.subtle.digest = async (alg, data) => {
    const out = await digest(alg, data)
    if (state.holdHash) {
      state.hashHeld = true
      await new Promise((r) => (state.releaseHash = r))
    }
    return out
  }
  // Keplr's provider hands the account number back as a Long: an object whose toString gives the digits.
  const long = (v) => ({ low: Number(BigInt.asUintN(32, BigInt(v))), high: 0, unsigned: false, toString: () => String(v) })
  const hexToBytes = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)))
  const log = (name, args) => state.calls.push({ name, at: Date.now(), args })
  window.keplr = {
    async experimentalSuggestChain(c) { log('experimentalSuggestChain', [c.chainId]) },
    async enable(id) { log('enable', [id]) },
    async getKey(id) { log('getKey', [id]); return { bech32Address: state.key, pubKey: hexToBytes('02' + '11'.repeat(32)), name: 'test' } },
    async signDirect(chainId, signer, doc, opts) {
      log('signDirect', [chainId, signer])
      if (state.onSign) state.onSign()
      if (state.hold) await new Promise((r) => (state.release = r))
      if (state.mode === 'reject') throw new Error('Request rejected')
      const signed = { bodyBytes: doc.bodyBytes.slice(), authInfoBytes: doc.authInfoBytes.slice(), chainId: doc.chainId, accountNumber: long(doc.accountNumber.toString()) }
      if (state.mode === 'fee') signed.authInfoBytes[signed.authInfoBytes.length - 3] ^= 1
      if (state.mode === 'body') signed.bodyBytes[signed.bodyBytes.length - 2] ^= 1
      if (state.mode === 'chain') signed.chainId = 'other_1-1'
      if (state.mode === 'account') signed.accountNumber = long((BigInt(doc.accountNumber.toString()) + 1n).toString())
      if (state.mode === 'mutate') {
        doc.bodyBytes[doc.bodyBytes.length - 2] ^= 1
        return { signed: doc, signature: { signature: btoa(String.fromCharCode(...new Uint8Array(64))) } }
      }
      return { signed, signature: { signature: btoa(String.fromCharCode(...new Uint8Array(64))) } }
    },
  }
})()`

/**
 * Opens a page on `build` ('dist' or 'dist-signing') with the recorded node behind `node(url, req)`.
 * `node` may return { status, json } or { abort: true } or undefined to fall through to the recording.
 */
export async function open(browser, { build = 'dist', node, keplr = false, reducedMotion = 'no-preference', viewport = { width: 1280, height: 800 }, video, blockFonts = false } = {}) {
  const context = await browser.newContext({ viewport, reducedMotion, ...(video ? { recordVideo: { dir: video, size: viewport } } : {}) })
  const seen = { posts: [], gets: [], blocked: [], errors: [] }
  const tab = async () => {
    const page = await context.newPage()
    page.on('pageerror', (e) => seen.errors.push(e.message))
    if (keplr) await page.addInitScript(KEPLR)
    await page.route('**/*', async (route) => {
      const req = route.request()
      const url = req.url()
      if (url.startsWith(ORIGIN + '/')) {
        const path = new URL(url).pathname
        if (blockFonts && path.startsWith('/fonts/')) return route.abort()
        const file = join(ROOT, build, path === '/' ? 'index.html' : path)
        if (!existsSync(file)) return route.fulfill({ status: 404, body: 'not found' })
        return route.fulfill({ status: 200, path: file, headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' } })
      }
      if (url.startsWith(LCD + '/')) {
        if (req.method() === 'POST') seen.posts.push({ url, body: req.postData() })
        else seen.gets.push(url)
        const answer = (await node?.(url, req)) ?? (req.method() === 'GET' ? recorded(url.replace('page=2&', 'page=1&')) : undefined)
        if (!answer) return route.fulfill({ status: 404, body: '{"code":5,"message":"not recorded"}' })
        if (answer.abort) return route.abort()
        if (answer.delay) await new Promise((r) => setTimeout(r, answer.delay))
        return route.fulfill({ status: answer.status ?? 200, contentType: 'application/json', body: typeof answer.json === 'string' ? answer.json : JSON.stringify(answer.json) })
      }
      seen.blocked.push(url)
      return route.abort()
    })
    return page
  }
  const page = await tab()
  /** Another tab of the same browser profile: shared storage and locks, the same scripted node and counters. */
  return { context, page, seen, tab }
}

export async function launch() {
  return chromium.launch({ channel: 'chrome', headless: true })
}

/** A tiny test runner: named cases, assertion counts, a non-zero exit on any failure. */
export function suite(name) {
  const results = []
  return {
    async case(id, title, fn) {
      const started = Date.now()
      try {
        await fn()
        results.push({ id, title, ok: true, ms: Date.now() - started })
        console.log(`  ✓ ${id} ${title}`)
      } catch (e) {
        results.push({ id, title, ok: false, error: String(e?.message ?? e).slice(0, 400) })
        console.log(`  ✗ ${id} ${title}\n      ${String(e?.message ?? e).split('\n')[0].slice(0, 300)}`)
      }
    },
    done() {
      const failed = results.filter((r) => !r.ok)
      console.log(`${name}: ${results.length - failed.length} of ${results.length} passed`)
      if (failed.length) process.exitCode = 1
      return results
    },
  }
}

export function expect(cond, message) {
  if (!cond) throw new Error(message)
}
