/**
 * Release evidence: screenshots and replay recordings of the production builds against the recorded
 * node, written to the folder given as the first argument. Deterministic and offline.
 */
import { mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import { MEMBERS, ORIGIN, launch, open } from './harness.mjs'

const out = process.argv[2]
if (!out) throw new Error('usage: node e2e/capture.mjs <folder>')
mkdirSync(join(out, 'video'), { recursive: true })
const browser = await launch()
const shot = async (page, name, fullPage = false) => {
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(600)
  await page.screenshot({ path: join(out, `${name}.png`), fullPage })
  console.log('wrote', name)
}

for (const [w, h] of [[1440, 900], [1280, 720], [390, 844], [320, 640]]) {
  const { page, context } = await open(browser, { viewport: { width: w, height: h } })
  await page.goto(`${ORIGIN}/#/`)
  await shot(page, `home-${w}x${h}`)
  if (w === 1440 || w === 390) await shot(page, `home-${w}-full`, true)
  for (const route of ['app', 'proof', 'judges']) {
    await page.goto(`${ORIGIN}/#/${route}`)
    if (route === 'proof') await page.waitForFunction(() => /Verified|Mismatch|Incomplete/.test(document.querySelector('.verdict-word')?.textContent ?? ''), null, { timeout: 30000 })
    if (route === 'app') await page.getByText("Ada's ME ID").waitFor({ timeout: 30000 })
    await shot(page, `${route}-${w}x${h}`)
  }
  await context.close()
}

{
  const { page, context } = await open(browser)
  await page.goto(`${ORIGIN}/#/`)
  await page.getByRole('button', { name: 'View receipt' }).click()
  await page.locator('.receipt-card').scrollIntoViewIfNeeded()
  await shot(page, 'receipt-circle3-1280')
  await page.goto(`${ORIGIN}/#/proof`)
  await page.waitForFunction(() => /Verified/.test(document.querySelector('.verdict-word')?.textContent ?? ''), null, { timeout: 30000 })
  await page.locator('.segmented label', { hasText: 'Remove one approval' }).click()
  await page.waitForFunction(() => /Mismatch/.test(document.querySelector('.verdict-word')?.textContent ?? ''))
  await shot(page, 'proof-tampered-mismatch')
  await page.locator('.segmented label', { hasText: 'As read from chain' }).click()
  await page.waitForFunction(() => /Verified/.test(document.querySelector('.verdict-word')?.textContent ?? ''))
  await shot(page, 'proof-restored-verified')
  await context.close()
}

{
  const { page, context } = await open(browser, { node: () => ({ abort: true }) })
  await page.goto(`${ORIGIN}/#/proof`)
  await page.waitForFunction(() => /Incomplete/.test(document.querySelector('.verdict-word')?.textContent ?? ''), null, { timeout: 60000 })
  await shot(page, 'proof-node-unreachable-incomplete')
  await context.close()
}

{
  const { page, context } = await open(browser, { reducedMotion: 'reduce' })
  await page.goto(`${ORIGIN}/#/`)
  await page.locator('button.play').click()
  await shot(page, 'home-reduced-motion-step1')
  await context.close()
}

{
  const { page, context } = await open(browser, { blockFonts: true })
  await page.goto(`${ORIGIN}/#/`)
  await shot(page, 'home-font-fallback-1280')
  await context.close()
}

{
  const { page, context } = await open(browser, { build: 'dist-signing', keplr: true, node: (url, req) => (req.method() === 'POST' ? { abort: true } : url.includes('/accounts/') ? { json: { account: { account_number: '42', sequence: '7' } } } : url.includes('/balances/me1kpe') ? { json: { balance: { denom: 'umec', amount: '1000000000' } } } : undefined) })
  await page.goto(`${ORIGIN}/#/app`)
  await page.evaluate((a) => (window.__keplr.key = a), MEMBERS[0].address)
  await page.getByRole('button', { name: 'Connect Keplr' }).click()
  const card = page.locator('article.sig', { hasText: 'Pay Ben the overdue' })
  await card.getByRole('button', { name: 'Review' }).click()
  await card.scrollIntoViewIfNeeded()
  await shot(page, 'signing-mock-review')
  await card.getByRole('button', { name: 'Sign with Keplr' }).click()
  await card.getByText(/may have been sent/).waitFor({ timeout: 20000 })
  await shot(page, 'signing-mock-unknown-outcome')
  await context.close()
}

for (const [name, viewport] of [['replay-1280x720', { width: 1280, height: 720 }], ['replay-390x844', { width: 390, height: 844 }]]) {
  const dir = join(out, 'video', name)
  const { page, context } = await open(browser, { viewport, video: dir })
  await page.goto(`${ORIGIN}/#/`)
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(1200)
  await page.getByRole('button', { name: 'Replay decision' }).click()
  await page.waitForTimeout(6500)
  const video = page.video()
  await context.close()
  renameSync(await video.path(), join(out, 'video', `${name}.webm`))
  console.log('wrote', name)
}
await browser.close()
