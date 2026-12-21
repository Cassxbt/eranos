/**
 * The public, read-only build in a real browser: no wallet path anywhere, the proof verdict rendered for
 * all 71 evidence faults, the opening's first click, its replay timing and its reduced-motion stepping.
 */
import { CASES } from './faults.mjs'
import { EVIDENCE, ORIGIN, expect, launch, open, suite } from './harness.mjs'

const browser = await launch()
const t = suite('public build')
const withheld = EVIDENCE.find((s) => /overdue/.test(s.wasm.draw_refused ?? ''))

await t.case('R13', 'no wallet method, prompt or transaction POST on any route, even with an extension and deep links', async () => {
  const { page, seen, context } = await open(browser, { keplr: true })
  await page.addInitScript(() => localStorage.setItem('eranos.pending.v1', '[{"hash":"AA","payer":"x","msg":{}}]'))
  for (const route of ['#/', '#/limit', '#/app', '#/form', '#/proof', '#/judges', '#/app?sign=1&wallet=keplr']) {
    await page.goto(`${ORIGIN}/?signing=on${route}`)
    await page.waitForTimeout(400)
  }
  await page.goto(`${ORIGIN}/#/app`)
  await page.getByText("Ada's ME ID").waitFor({ timeout: 15000 })
  for (let i = 0; i < 12; i++) {
    const review = page.getByRole('button', { name: 'Review' }).first()
    if (!(await review.count())) break
    await review.click()
  }
  expect((await page.getByRole('button', { name: /Sign with Keplr|Connect Keplr/ }).count()) === 0, 'a signing control is rendered in the public build')
  const calls = await page.evaluate(() => window.__keplr.calls.length)
  expect(calls === 0, `${calls} wallet calls`)
  expect(seen.posts.length === 0, `${seen.posts.length} POSTs`)
  expect(seen.blocked.length === 0, `requests outside the node: ${seen.blocked.join(', ')}`)
  expect(seen.errors.length === 0, seen.errors.join('; '))
  await context.close()
})

await t.case('R30', 'View receipt before any history arrives opens Circle 3 at block 5,945,237, never the first refusal', async () => {
  const { page, context } = await open(browser, { node: () => ({ delay: 4000 }) })
  await page.goto(`${ORIGIN}/#/`)
  await page.getByRole('button', { name: 'View receipt' }).click()
  const card = page.locator('.receipt-card')
  await card.waitFor({ timeout: 2000 })
  const text = await card.innerText()
  expect(text.includes(withheld.txhash) && text.includes('5,945,237'), 'receipt is not the Circle 3 settlement')
  expect(!/no ME ID/.test(text), 'opened the no-ME-ID refusal')
  expect(/Checking this receipt|could not be reached/.test(text), 'claims a live check that has not happened')
  await context.close()
})

await t.case('R38', 'with the node unreachable, the recorded opening, receipt and simulation still work and say so', async () => {
  const { page, context } = await open(browser, { node: () => ({ abort: true }) })
  await page.goto(`${ORIGIN}/#/`)
  await page.getByRole('button', { name: 'View receipt' }).click()
  await page.getByText(/could not be reached just now/).waitFor({ timeout: 20000 })
  await page.getByText(/public node unreachable; recorded copy shown/i).waitFor({ timeout: 5000 })
  await page.locator('.limits label').first().click()
  expect((await page.locator('.rows output').first().innerText()) === '4', 'simulation unavailable offline')
  await context.close()
})

await t.case('R33', 'replay states at 0, 2,099, 2,100, 4,379, 4,380 and 5,500 ms are the recorded ones, with no invented amounts', async () => {
  const { page, context } = await open(browser)
  await page.clock.install({ time: new Date('2026-12-21T00:00:00Z') })
  await page.goto(`${ORIGIN}/#/`)
  await page.getByRole('button', { name: 'Replay decision' }).waitFor()
  await page.clock.pauseAt(new Date('2026-12-21T00:01:00Z'))
  const state = async () => ({
    right: await page.locator('.decision-art text.num').nth(1).textContent(),
    word: await page.locator('.decision-art text.descr').nth(1).textContent(),
    when: await page.locator('.when').textContent(),
    current: await page.locator('.times [aria-current]').innerText(),
  })
  const idle = await state()
  expect(idle.right === '0' && idle.word === 'released' && /07:39:55/.test(idle.when), `idle frame ${JSON.stringify(idle)}`)
  await page.getByRole('button', { name: 'Replay decision' }).click()
  const want = [
    [0, '4', 'reserved', '07:39:28'],
    [2099, '4', 'reserved', '07:39:28'],
    [2100, '0', 'released', '07:39:55'],
    [4379, '0', 'released', '07:39:55'],
    [4380, '0', 'released', '07:40:05'],
  ]
  let elapsed = 0
  for (const [at, right, word, time] of want) {
    await page.clock.runFor(at - elapsed)
    elapsed = at
    const s = await state()
    expect(s.right === right && s.word === word && s.when.includes(time) && s.current.includes(time), `at ${at} ms ${JSON.stringify(s)}`)
  }
  await page.clock.runFor(5500 - elapsed)
  expect((await page.getByRole('button', { name: 'Replay decision' }).getAttribute('aria-pressed')) === 'false', 'replay did not stop at 5,500 ms')
  await context.close()
})

await t.case('R34', 'pausing, choosing a time, hiding the tab and ten rapid replays leave no stale timer', async () => {
  const { page, context } = await open(browser)
  await page.clock.install({ time: new Date('2026-12-21T00:00:00Z') })
  await page.goto(`${ORIGIN}/#/`)
  await page.clock.pauseAt(new Date('2026-12-21T00:01:00Z'))
  const play = page.locator('button.play')
  for (let i = 0; i < 10; i++) await play.click()
  await page.clock.runFor(1000)
  await page.locator('.times button').nth(2).click()
  await page.clock.runFor(6000)
  expect((await page.locator('.when').textContent()).includes('07:40:05'), 'a stale timer moved the chosen moment')
  await play.click()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })
  await page.clock.runFor(6000)
  expect((await page.locator('.when').textContent()).includes('07:39:28'), 'replay kept running in a hidden tab')
  await context.close()
})

await t.case('R35', 'reduced motion: no autoplay, manual stepping through all three moments, debts drawn', async () => {
  const { page, context } = await open(browser, { reducedMotion: 'reduce' })
  await page.goto(`${ORIGIN}/#/`)
  const button = page.locator('button.play')
  expect((await button.innerText()) === 'Step through', 'reduced-motion label missing')
  const seen = []
  for (let i = 0; i < 3; i++) {
    await button.click()
    seen.push(await page.locator('.when').textContent())
  }
  expect(seen[0].includes('07:39:28') && seen[1].includes('07:39:55') && seen[2].includes('07:40:05'), seen.join(' | '))
  await page.goto(`${ORIGIN}/#/`)
  await page.locator('#story .ring').waitFor({ timeout: 20000 })
  const paths = await page.locator('#story .ring path').count()
  expect(paths > 0, 'debt paths hidden under reduced motion')
  await context.close()
})

await t.case('R25', "Dara's prose and figures at 0, 1 and 2, with Ben and Chi advanced nothing when only Ada misses", async () => {
  const { page, context } = await open(browser)
  await page.goto(`${ORIGIN}/#/limit?seat=dara`)
  const want = { 0: ['4', '30', '30', '0'], 1: ['5', '29', '27', '3'], 2: ['6', '28', '24', '6'] }
  for (const q of [0, 1, 2]) {
    await page.locator('.limits label').nth(q).click()
    const out = await page.locator('.rows output').allInnerTexts()
    expect(want[q].every((v, i) => out[i] === v), `q=${q}: ${out.join(' ')}`)
    const prose = await page.locator('.choose-copy .small').first().innerText()
    expect(!/0\.0000/.test(prose) && (q === 0 || prose.startsWith(`${q} unit`)), `q=${q} prose "${prose}"`)
  }
  await page.locator('.choose-detail summary').click()
  const rows = await page.locator('.ledger tbody tr').allInnerTexts()
  expect(/Ben\s+2\s+4\s+0/.test(rows[1]) && /Chi\s+2\s+2\s+0/.test(rows[2]), `actual advances in the Ada-only case: ${rows.slice(1, 3).join(' | ')}`)
  await context.close()
})

await t.case('R40', "Ben's seat opens at the recorded 2 and shows what he may borrow, withdraw and still be owed at 0, 1 and 2", async () => {
  const { page, context } = await open(browser)
  await page.goto(`${ORIGIN}/#/limit`)
  const first = await page.locator('.rows output').allInnerTexts()
  expect(first.join(' ') === '6 4 14 8 2', `fresh visit is not Ben at 2: ${first.join(' ')}`)
  const want = { 0: ['4', '0', '10', '10', '0'], 1: ['5', '2', '12', '9', '1'], 2: ['6', '4', '14', '8', '2'] }
  for (const q of [0, 1, 2, 0]) {
    await page.locator('.limits label').nth(q).click()
    const out = await page.locator('.rows output').allInnerTexts()
    expect(want[q].every((v, i) => out[i] === v), `Ben q=${q}: ${out.join(' ')}`)
  }
  await page.locator('.seat-pick label', { hasText: 'Dara' }).click()
  const dara = await page.locator('.rows output').allInnerTexts()
  expect(dara.slice(0, 4).join(' ') === '6 28 24 6', `switching seats did not reset Dara to 2: ${dara.join(' ')}`)
  expect(/seat=dara/.test(await page.evaluate(() => location.hash)), 'choosing Dara did not put her in the address')
  await page.reload()
  await page.getByText('You are Dara, fourth of five').waitFor({ timeout: 10000 })
  await page.goto(`${ORIGIN}/#/limit?seat=ben`)
  await page.getByText("You are Ben, second of five").waitFor({ timeout: 5000 })
  await context.close()
})

await t.case('R41', 'For judges: six of eight stops link out (two sit below), the Keplr receipts are listed, no stale status remains, and #/wallet and #/receipts open their sections', async () => {
  const { page, context } = await open(browser)
  await page.goto(`${ORIGIN}/#/judges`)
  await page.getByText('Eight stops.').waitFor({ timeout: 10000 })
  const hrefs = await page.locator('ol.path a').evaluateAll((as) => as.map((a) => a.getAttribute('href')))
  for (const want of ['#/', '#/limit', '#/limit?seat=dara', '#/form', '#/wallet', '#/receipts', '#/proof']) expect(hrefs.includes(want), `missing ${want}`)
  const text = await page.locator('main').innerText()
  expect(!/pending|not shipped yet|90 seconds/i.test(text), 'stale status text')
  const keplr = await page.locator('#keplr a[href*="/cosmos/tx/v1beta1/txs/"]').count()
  expect(keplr === 5, `Keplr receipts: ${keplr}`)
  for (const [route, id] of [['#/wallet', 'wallet-move'], ['#/receipts', 'receipts']]) {
    await page.goto(`${ORIGIN}/${route}`)
    await page.waitForFunction((target) => Math.abs(document.getElementById(target)?.getBoundingClientRect().top ?? 9999) < 200, id, { timeout: 10000 })
  }
  await context.close()
})

await t.case('R37', 'arrow keys move the member selection and the limit; the member route has no self link', async () => {
  const { page, context } = await open(browser)
  await page.goto(`${ORIGIN}/#/app`)
  await page.locator('input[name="member"]').first().focus()
  await page.keyboard.press('ArrowRight')
  expect(await page.locator('input[name="member"]').nth(1).isChecked(), 'ArrowRight did not select Ben')
  expect((await page.getByRole('link', { name: 'Open the app' }).count()) === 0, 'self link present')
  await page.goto(`${ORIGIN}/#/limit`)
  await page.locator('input[name="seat-limit"]').first().focus()
  await page.keyboard.press('ArrowRight')
  expect(await page.locator('input[name="seat-limit"]').nth(1).isChecked(), 'ArrowRight did not change the limit')
  await context.close()
})

await t.case('R36', 'no horizontal overflow on every route at 320, 390, 768, 1280 and 1440 px', async () => {
  for (const width of [320, 390, 768, 1280, 1440]) {
    const { page, context } = await open(browser, { viewport: { width, height: 800 } })
    for (const route of ['#/', '#/app', '#/form', '#/proof', '#/judges']) {
      await page.goto(`${ORIGIN}/${route}`)
      await page.waitForTimeout(1500)
      const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
      expect(over <= 0, `${route} at ${width}px overflows by ${over}px`)
    }
    await context.close()
  }
})

await t.case('R36b', 'no horizontal overflow at 2x CSS zoom on a 1,350 px viewport, every route', async () => {
  const { page, context } = await open(browser, { viewport: { width: 1350, height: 900 } })
  for (const route of ['#/', '#/app', '#/form', '#/proof', '#/judges']) {
    await page.goto(`${ORIGIN}/${route}`)
    await page.evaluate(() => (document.documentElement.style.zoom = '2'))
    await page.waitForTimeout(1500)
    const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(over <= 0, `${route} at 2x zoom overflows by ${over}px`)
  }
  await context.close()
})

await t.case('R38b', 'a receipt read that failed once can be checked again from the opening, and then matches', async () => {
  const withheld = EVIDENCE.find((s) => s.wasm?.draw_refused?.includes('overdue'))
  let failures = 1
  const { page, context } = await open(browser, { node: (url) => (url.endsWith(withheld.txhash) && failures-- > 0 ? { abort: true } : undefined) })
  await page.goto(`${ORIGIN}/#/`)
  await page.locator('.provenance').getByText(/public node unreachable/).waitFor({ timeout: 20000 })
  await page.locator('.provenance').getByRole('button', { name: 'check again' }).click()
  await page.locator('.provenance').getByText(/receipt matches the public node/).waitFor({ timeout: 20000 })
  await context.close()
})

await t.case('R29', 'replay and receipt within the first screen at 1280×720, 390×844 and 320×640', async () => {
  for (const [width, height] of [
    [1280, 720],
    [390, 844],
    [320, 640],
  ]) {
    const { page, context } = await open(browser, { viewport: { width, height } })
    await page.goto(`${ORIGIN}/#/`)
    await page.evaluate(() => document.fonts.ready)
    for (const name of ['Replay decision', 'View receipt']) {
      const box = await page.getByRole('button', { name }).boundingBox()
      expect(box && box.y + box.height <= height, `${name} ends at ${box && Math.round(box.y + box.height)} on ${width}×${height}`)
    }
    if (width === 390) {
      const band = await page.locator('.moments-band .note').boundingBox()
      expect(band && band.y + band.height <= height, `the reason ends at ${band && Math.round(band.y + band.height)} on 390×844`)
    }
    await context.close()
  }
})

await t.case('R32', 'local fonts load with no third-party request', async () => {
  const { page, seen, context } = await open(browser)
  await page.goto(`${ORIGIN}/#/`)
  const faces = await page.evaluate(async () => {
    await document.fonts.ready
    return [...document.fonts].filter((f) => f.status === 'loaded').map((f) => `${f.family} ${f.style}`)
  })
  expect(faces.length === 4, `loaded faces: ${faces.join(', ')}`)
  expect(seen.blocked.length === 0, `third-party requests: ${seen.blocked.join(', ')}`)
  await context.close()
})

const proof = suite('proof page, rendered')
for (const [id, name, want] of CASES) {
  await proof.case(id, `${name} → ${want}`, async () => {
    const { node, served } = (await import('./faults.mjs')).recordedNode(name)
    const { page, seen, context } = await open(browser, { node, reducedMotion: 'reduce' })
    await page.goto(`${ORIGIN}/#/proof`)
    const word = page.locator('.verdict-word')
    await page.waitForFunction(() => /Verified|Mismatch|Incomplete/.test(document.querySelector('.verdict-word')?.textContent ?? ''), null, { timeout: 25000 })
    const got = (await word.textContent()).trim()
    expect(want === 'not Verified' ? got !== 'Verified' : got === want, `rendered ${got}`)
    if (want !== 'Verified') {
      expect(served() > 0, 'the fault was never served')
      const reasons = await page.locator('.verdict-reasons li').count()
      expect(reasons > 0, 'no reason rendered')
    }
    expect(seen.errors.length === 0, seen.errors.join('; '))
    await context.close()
  })
}

t.done()
proof.done()
await browser.close()
