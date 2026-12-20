/**
 * Opt-in live measurement (public reads only): five fresh and five repeat visits to /#/proof on the
 * production build, against the real public node. Records shell, first receipt and full verdict times,
 * node GETs, repeated receipt hashes and errors. Fonts load from the local build; nothing is written.
 */
import { existsSync } from 'node:fs'
import { extname, join } from 'node:path'
import { chromium } from 'playwright-core'

const ORIGIN = 'http://localhost:4173'
const ROOT = new URL('..', import.meta.url).pathname
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain' }
const browser = await chromium.launch({ channel: 'chrome', headless: true })
const rows = []

async function visit(context, label) {
  const page = await context.newPage()
  const gets = []
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => r.url().includes('explorer-testnet.me') && gets.push(r.url()))
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname
    const file = join(ROOT, 'dist', path === '/' ? 'index.html' : path)
    return existsSync(file) ? route.fulfill({ path: file, headers: { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' } }) : route.fulfill({ status: 404 })
  })
  const start = Date.now()
  await page.goto(`${ORIGIN}/#/proof`)
  await page.locator('h1').waitFor()
  const shell = Date.now() - start
  await page.locator('.story-key .chip:not(.chip-incomplete)').first().waitFor({ timeout: 60000 })
  const receipt = Date.now() - start
  await page.waitForFunction(() => /Verified|Mismatch|Incomplete/.test(document.querySelector('.verdict-word')?.textContent ?? ''), null, { timeout: 120000 })
  const full = Date.now() - start
  const verdict = await page.locator('.verdict-word').textContent()
  const hashes = gets.filter((u) => /\/txs\/[0-9A-F]{64}$/.test(u)).map((u) => u.slice(-64))
  const repeated = hashes.length - new Set(hashes).size
  rows.push({ label, shell, receipt, full, verdict, gets: gets.length, repeated, errors: errors.length })
  console.log(`${label.padEnd(9)} shell ${shell} ms · first receipt ${receipt} ms · verdict ${full} ms (${verdict}) · ${gets.length} node GETs · ${repeated} repeated receipts · ${errors.length} errors`)
  await page.close()
}

for (let i = 1; i <= 5; i++) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } })
  await visit(context, `fresh ${i}`)
  await visit(context, `repeat ${i}`)
  await context.close()
}
const median = (k, f) => {
  const v = rows.filter((r) => r.label.startsWith(f)).map((r) => r[k]).sort((a, b) => a - b)
  return v[Math.floor(v.length / 2)]
}
for (const f of ['fresh', 'repeat']) console.log(`${f} medians: shell ${median('shell', f)} ms · first receipt ${median('receipt', f)} ms · verdict ${median('full', f)} ms · ${median('gets', f)} GETs`)
await browser.close()
