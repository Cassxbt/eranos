/**
 * The local signing build against a scripted stand-in for Keplr and a scripted node. Every case counts
 * the wallet prompts (signDirect calls) and transaction POSTs it caused, and decodes what was sent.
 * Nothing reaches a real wallet or network: the node is the recording plus the scripted answers below.
 */
import { CHAIN, CONTRACT, MEMBERS, ORIGIN, decodeBroadcast, expect, launch, open, recorded, smartQuery, suite } from './harness.mjs'

const [ADA, BEN] = MEMBERS
const EXECUTE = '/cosmwasm.wasm.v1.MsgExecuteContract'
const browser = await launch()
const t = suite('signing build')

/** A scripted node. `ctl` is changed by each case while the page runs. */
function scripted() {
  const ctl = { balance: '1000000000', post: 'ok', receipt: 'effect', identity: (x) => x, head: (x) => x, circle1: (x) => x, adaAccount: (x) => x, delays: {}, sent: [] }
  const node = async (url, req) => {
    if (req.method() === 'POST') {
      const d = decodeBroadcast(req.postData())
      ctl.sent.push(d)
      if (ctl.post === 'abort') return { abort: true }
      if (ctl.post === 'reject') return { json: { tx_response: { txhash: d.hash, code: 13, raw_log: 'insufficient fee' } } }
      return { json: { tx_response: { txhash: d.hash, code: 0, raw_log: '' } } }
    }
    if (url.includes('/cosmos/auth/v1beta1/accounts/')) return { delay: ctl.delays.account, json: { account: { '@type': '/cosmos.auth.v1beta1.BaseAccount', account_number: '42', sequence: ctl.sequence ?? '7' } } }
    if (url.includes('/cosmos/bank/v1beta1/balances/') && !url.includes(CONTRACT)) return { json: { balance: { denom: ctl.balanceDenom ?? 'umec', amount: ctl.balance } } }
    if (url.includes('/cosmos/tx/v1beta1/txs?events=') && decodeURIComponent(url).includes('tx.acc_seq=')) return { json: { tx_responses: ctl.sequenceUsedBy ? [{ txhash: ctl.sequenceUsedBy(ctl) }] : [] } }
    const byHash = /\/cosmos\/tx\/v1beta1\/txs\/([0-9A-F]{64})$/.exec(url)
    const mine = byHash && ctl.sent.find((d) => d.hash === byHash[1])
    if (mine) return receipt(mine, ctl.receipt)
    if (url.endsWith('/blocks/latest')) {
      const r = recorded(url)
      return { json: ctl.head(structuredClone(r.json)) }
    }
    const q = smartQuery(url)
    if (q?.identity) {
      const m = MEMBERS.find((x) => x.address === q.identity.address)
      if (!m) return { status: 500, json: { code: 2, message: 'codespace: did, code: 111' } }
      return { delay: m === BEN ? ctl.delays.ben : undefined, json: { data: ctl.identity({ did: m.did, address: m.address, active: true, kyc_level: 2 }, m) } }
    }
    if (q?.circle?.id === 1) return { json: { data: ctl.circle1(structuredClone(recorded(url).json.data)) } }
    if (q?.account?.did === ADA.did) return { json: { data: ctl.adaAccount(structuredClone(recorded(url).json.data)) } }
    return undefined
  }
  return { ctl, node }
}

/** What the scripted chain reports for a broadcast it accepted. */
function receipt(d, mode) {
  if (mode === 'pending') return { status: 404, json: { code: 5, message: 'tx not found' } }
  const action = Object.keys(d.msg)[0]
  const body = d.msg[action]
  const amount = d.funds[0]?.amount ?? '0'
  const attrs = {
    cure: { action: 'cure', circle: String(body.circle), debtor: String(body.debtor), creditor: String(body.creditor), payer: d.sender, amount, remaining: String(BigInt(body.expected_outstanding ?? 0) - BigInt(amount)) },
    resolve: { action: 'resolve', circle: String(body.circle), round: String(body.round), payee: '2', payee_did: 'x', saved: '0', repaid: '0', drawn: '0', credited: '0', savings_only: 'true' },
    withdraw: { action: 'withdraw', did: ADA.did, to: d.sender, amount: '100000' },
  }[action]
  if (mode === 'wrongcreditor' && attrs) attrs.creditor = '2'
  if (mode === 'badremaining' && attrs) attrs.remaining = '9000000'
  const events = mode === 'noeffect' ? [] : [{ type: 'wasm', attributes: [{ key: '_contract_address', value: CONTRACT }, ...Object.entries(attrs).map(([key, value]) => ({ key, value }))] }]
  if (action === 'withdraw' && mode !== 'noeffect') events.push({ type: 'transfer', attributes: [{ key: 'recipient', value: d.sender }, { key: 'sender', value: CONTRACT }, { key: 'amount', value: '100000umec' }] })
  return {
    json: {
      tx_response: {
        txhash: mode === 'other' ? 'F'.repeat(64) : d.hash,
        height: '5960000',
        code: mode === 'refused' ? 5 : 0,
        raw_log: mode === 'refused' ? 'outstanding balance changed: expected 100000, actual 0' : '',
        gas_used: '1',
        gas_wanted: '1',
        timestamp: '2026-12-20T18:00:00Z',
        events,
        tx: { body: { messages: [{ '@type': EXECUTE, sender: d.sender, contract: d.contract, msg: d.msg, funds: d.funds }] }, auth_info: { fee: { amount: [] } } },
      },
    },
  }
}

const debt = (amount) => (c) => {
  c.debts = c.debts.map((x) => (x.debtor === 0 && x.creditor === 1 ? { ...x, amount } : x))
  return c
}

/** Opens the member console as Ada with the stand-in wallet connected. */
async function asAda(setup = () => {}) {
  const { ctl, node } = scripted()
  setup(ctl)
  const env = await open(browser, { build: 'dist-signing', keplr: true, node })
  const { page } = env
  await page.goto(`${ORIGIN}/#/app`)
  await page.evaluate((a) => (window.__keplr.key = a), ADA.address)
  await page.getByRole('button', { name: 'Connect Keplr' }).click()
  await page.getByText(/Signing as .*This wallet controls/).waitFor({ timeout: 20000 })
  const card = (title) => page.locator('article.sig', { has: page.locator('h4', { hasText: typeof title === 'string' ? new RegExp(`^${title}`) : title }) })
  const prompts = () => page.evaluate(() => window.__keplr.calls.filter((c) => c.name === 'signDirect').length)
  const keplr = (patch) => page.evaluate((p) => Object.assign(window.__keplr, p), patch)
  return { ...env, ctl, card, prompts, keplr }
}

const cure = 'Pay Ben the overdue'
async function review(s, text = cure, amount) {
  const c = s.card(text)
  await c.waitFor({ timeout: 20000 })
  if (amount !== undefined) await c.locator('input').fill(amount)
  await c.getByRole('button', { name: 'Review' }).click()
  return c
}
const outcome = (c) => c.locator('p[role="status"]').last()

async function counts(s, prompts, posts) {
  await s.page.waitForTimeout(400)
  const p = await s.prompts()
  expect(p === prompts && s.seen.posts.length === posts, `${p} prompts and ${s.seen.posts.length} posts, expected ${prompts} and ${posts}`)
}

await t.case('W01', 'a notified account switch invalidates the reviewed action: no prompt, no post', async () => {
  const s = await asAda()
  const c = await review(s)
  await s.keplr({ key: BEN.address })
  await s.page.evaluate(() => window.dispatchEvent(new Event('keplr_keystorechange')))
  await s.page.getByText(/Signing as .*does not control/).waitFor()
  expect((await c.getByRole('button', { name: 'Sign with Keplr' }).count()) === 0, 'the old review survived the switch')
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W02', 'a silent account switch is caught before the prompt', async () => {
  const s = await asAda()
  const c = await review(s)
  await s.keplr({ key: BEN.address })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /changed\. Nothing was signed/ }).waitFor()
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W03', 'Ben delayed by 1,150 ms, Ada chosen 90 ms later: only Ada appears through both answers', async () => {
  const s = await asAda((ctl) => (ctl.delays.ben = 1150))
  await s.page.locator('label.viewer', { hasText: 'Ben' }).click()
  await s.page.waitForTimeout(90)
  await s.page.locator('label.viewer', { hasText: 'Ada' }).click()
  await s.page.waitForTimeout(2000)
  const band = await s.page.locator('.band-id').textContent()
  expect(band.includes("Ada's ME ID") && band.includes(ADA.did), `shown: ${band}`)
  await s.context.close()
})

for (const [id, mode, what] of [
  ['W04', 'fee', 'changed fee'],
  ['W05', 'body', 'changed message'],
  ['W06', 'chain', 'changed network'],
  ['W07', 'account', 'changed account number'],
  ['R15', 'mutate', 'the reviewed document mutated in place'],
]) {
  await t.case(id, `a ${what} returned by the wallet is discarded: one prompt, no post`, async () => {
    const s = await asAda()
    const c = await review(s)
    await s.keplr({ mode })
    await c.getByRole('button', { name: 'Sign with Keplr' }).click()
    await outcome(c).filter({ hasText: /different transaction from the one you reviewed/ }).waitFor()
    await counts(s, 1, 0)
    await s.context.close()
  })
}

await t.case('W08', 'the key changes while the prompt is open: the signature is dropped', async () => {
  const s = await asAda()
  const c = await review(s)
  await s.keplr({ hold: true })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await s.page.waitForFunction(() => window.__keplr.release)
  await s.keplr({ key: BEN.address })
  await s.page.evaluate(() => window.__keplr.release())
  await outcome(c).filter({ hasText: /changed while the approval was open/ }).waitFor()
  await counts(s, 1, 0)
  await s.context.close()
})

await t.case('W09', 'declining in the wallet leaves the review in place and records nothing', async () => {
  const s = await asAda()
  const c = await review(s)
  await s.keplr({ mode: 'reject' })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /Not signed: Request rejected/ }).waitFor()
  await counts(s, 1, 0)
  expect((await c.getByRole('button', { name: 'Sign with Keplr' }).isEnabled()) && (await s.page.evaluate(() => localStorage.getItem('eranos.pending.v1') ?? '[]')) === '[]', 'review lost or a pending record was written')
  await s.context.close()
})

const withdrawable = (ctl) => (ctl.adaAccount = (a) => ({ ...a, claimable: '100000' }))

await t.case('W10', 'a new controller seen at preflight stops a personal withdrawal before any prompt', async () => {
  const s = await asAda(withdrawable)
  const c = await review(s, 'Withdraw')
  s.ctl.identity = (x) => ({ ...x, address: 'me1qnewcontrollerqqqqqqqqqqqqqqqqqqqqqqqq' })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /changed on chain|no longer the controller/ }).waitFor()
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W11', 'an inactive ME ID cannot ask to withdraw: no prompt, credit explained', async () => {
  const s = await asAda(withdrawable)
  const c = await review(s, 'Withdraw')
  s.ctl.identity = (x) => ({ ...x, active: false })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /inactive.*Credits stay recorded/ }).waitFor()
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W12', 'a node on another network stops the action before the prompt', async () => {
  const s = await asAda()
  const c = await review(s)
  s.ctl.head = (j) => ((j.block.header.chain_id = 'other_1-1'), j)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /reports network other_1-1/ }).waitFor()
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W13', 'too little to cover amount and fee: the shortfall is shown, nothing is asked', async () => {
  const s = await asAda()
  const c = await review(s)
  s.ctl.balance = '0'
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /Short by/ }).waitFor()
  expect(s.seen.gets.some((u) => u.includes(`/balances/${ADA.address}/`)), 'the balance was never read')
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W14', 'switching member while the prompt is open: no post and no stale status under the new member', async () => {
  const s = await asAda()
  const c = await review(s)
  await s.keplr({ hold: true })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await s.page.waitForFunction(() => window.__keplr.release)
  await s.page.locator('label.viewer', { hasText: 'Ben' }).click()
  await s.page.getByText("Ben's ME ID").waitFor()
  await s.page.evaluate(() => window.__keplr.release())
  await s.page.waitForTimeout(800)
  expect((await s.page.getByText(/Sent\.|discarded/).count()) === 0, 'an outcome for Ada appeared under Ben')
  await counts(s, 1, 0)
  await s.context.close()
})

await t.case('W15', 'the outstanding balance changed after review: a new review is required', async () => {
  const s = await asAda()
  const c = await review(s)
  s.ctl.circle1 = debt('50000')
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await s.page.getByText(/changed on chain since you reviewed it/).waitFor()
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W16', 'switching key during the account read stops before the prompt', async () => {
  const s = await asAda((ctl) => (ctl.delays.account = 1200))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await s.page.waitForTimeout(500)
  await s.keplr({ key: BEN.address })
  await outcome(c).filter({ hasText: /changed while checking|changed\. Nothing was signed/ }).waitFor()
  await counts(s, 0, 0)
  await s.context.close()
})

await t.case('W17', 'a reviewed 2-unit payment is frozen: the amount cannot be edited and exactly 200,000 umec is sent once', async () => {
  const s = await asAda((ctl) => (ctl.circle1 = debt('200000')))
  const c = await review(s, 'Pay Ben the overdue 2 units', '2')
  expect((await c.locator('input').count()) === 0, 'the amount is still editable after review')
  expect((await c.innerText()).includes('2 units · 200,000 umec'), 'review does not show the frozen amount')
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /^Sent\./ }).waitFor()
  const sent = s.ctl.sent[0]
  expect(s.ctl.sent.length === 1 && sent.funds[0].amount === '200000' && sent.msg.cure.expected_outstanding === '200000' && sent.memo === 'eranos', JSON.stringify(sent))
  await counts(s, 1, 1)
  await s.context.close()
})

await t.case('W18', 'a definitive sync rejection says nothing moved and leaves no pending record', async () => {
  const s = await asAda((ctl) => (ctl.post = 'reject'))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /Rejected before inclusion/ }).waitFor()
  await counts(s, 1, 1)
  expect((await s.page.evaluate(() => localStorage.getItem('eranos.pending.v1'))) === '[]', 'pending record left behind')
  await s.context.close()
})

for (const [id, mode, text] of [
  ['W19', 'refused', /Included but refused by the contract, so no principal moved/],
  ['W20', 'noeffect', /Included, but not confirmed as the reviewed action: expected one Eranos event, found 0/],
  ['W21', 'other', /Included, but not confirmed as the reviewed action: the node returned a different transaction/],
]) {
  await t.case(id, `an included ${mode} receipt never shows as success`, async () => {
    const s = await asAda((ctl) => (ctl.receipt = mode))
    const c = await review(s)
    await c.getByRole('button', { name: 'Sign with Keplr' }).click()
    await s.page.locator('.pending').getByText(text).waitFor({ timeout: 15000 })
    expect((await s.page.locator('.pending').getByText(/^Done:/).count()) === 0, 'reported as done')
    await counts(s, 1, 1)
    await s.context.close()
  })
}

await t.case('W22', 'a lost broadcast response is unknown, keeps its hash and cannot be resent at once', async () => {
  const s = await asAda((ctl) => ((ctl.post = 'abort'), (ctl.receipt = 'pending')))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /answer was lost.*may have been sent/ }).waitFor()
  expect(!(await c.getByText('Not sent').count()), 'claimed not sent')
  expect(await c.getByRole('button', { name: 'Sign with Keplr' }).isDisabled(), 'resend possible while unknown')
  await counts(s, 1, 1)
  await s.context.close()
})

await t.case('W23', 'the unknown outcome survives a member switch and a reload, then reconciles once by its expected hash', async () => {
  const s = await asAda((ctl) => ((ctl.post = 'abort'), (ctl.receipt = 'pending')))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /may have been sent/ }).waitFor()
  await s.page.locator('label.viewer', { hasText: 'Ben' }).click()
  await s.page.locator('label.viewer', { hasText: 'Ada' }).click()
  await s.page.reload()
  await s.page.evaluate((a) => (window.__keplr.key = a), ADA.address)
  await s.page.getByRole('button', { name: 'Connect Keplr' }).click()
  await s.page.locator('.pending').waitFor({ timeout: 15000 })
  const again = await review(s)
  expect(await again.getByRole('button', { name: 'Sign with Keplr' }).isDisabled(), 'resend allowed after reload while unknown')
  s.ctl.receipt = 'effect'
  await s.page.locator('.pending').getByRole('button', { name: 'Check receipt' }).or(s.page.locator('.pending').getByText(/^Done:/)).first().waitFor({ timeout: 20000 })
  if (await s.page.locator('.pending').getByRole('button', { name: 'Check receipt' }).count()) await s.page.locator('.pending').getByRole('button', { name: 'Check receipt' }).click()
  await s.page.locator('.pending').getByText(/^Done: paid 100,000 umec/).waitFor({ timeout: 20000 })
  expect(s.ctl.sent.length === 1, `${s.ctl.sent.length} broadcasts`)
  await s.context.close()
})

await t.case('W24', 'a double click makes one prompt, one POST and one pending entry', async () => {
  const s = await asAda((ctl) => (ctl.receipt = 'pending'))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).dblclick()
  await outcome(c).filter({ hasText: /^Sent\./ }).waitFor()
  await counts(s, 1, 1)
  const pending = JSON.parse(await s.page.evaluate(() => localStorage.getItem('eranos.pending.v1')))
  expect(pending.length === 1, `${pending.length} pending entries`)
  await s.context.close()
})

await t.case('W25', 'on a finished circle every overdue debt stays payable and no new turn actions appear', async () => {
  const s = await asAda((ctl) => (ctl.circle1 = (v) => ((v.circle.round = 5), (v.finished = true), (v.debts = v.debts.map((d) => ({ ...d, overdue: true }))), v)))
  const block = s.page.locator('.circle-block', { hasText: 'Circle 1' })
  await block.locator('article.sig').first().waitFor({ timeout: 20000 })
  const titles = await block.locator('article.sig h4').allInnerTexts()
  expect(titles.length >= 3 && titles.every((x) => /overdue/.test(x)), titles.join(' | '))
  await s.context.close()
})

await t.case('W26', 'paying 1 of 2 sends 100,000 umec against an expected 200,000 and shows 1 left', async () => {
  const s = await asAda((ctl) => (ctl.circle1 = debt('200000')))
  const c = await review(s, 'Pay Ben the overdue 2 units', '1')
  expect((await c.innerText()).includes('Still owed afterwards') && (await c.innerText()).includes('1 unit'), 'remainder not shown')
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /^Sent\./ }).waitFor()
  const sent = s.ctl.sent[0]
  expect(sent.funds[0].amount === '100000' && sent.msg.cure.expected_outstanding === '200000', JSON.stringify(sent))
  await s.context.close()
})

await t.case('W27', 'Pay exact balance on 50,000 umec sends exactly 50,000 with the matching guard', async () => {
  const s = await asAda((ctl) => (ctl.circle1 = debt('50000')))
  const c = s.card('Pay Ben the overdue 0.5 units')
  await c.waitFor({ timeout: 20000 })
  await c.getByRole('button', { name: 'Pay exact balance' }).click()
  await c.getByRole('button', { name: 'Review' }).click()
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /^Sent\./ }).waitFor()
  const sent = s.ctl.sent[0]
  expect(sent.funds[0].amount === '50000' && sent.msg.cure.expected_outstanding === '50000', JSON.stringify(sent))
  await s.context.close()
})

await t.case('R17', 'zero, negatives, exponents, excess precision and overpayment are refused in the form', async () => {
  const s = await asAda((ctl) => (ctl.circle1 = debt('200000')))
  const c = s.card('Pay Ben the overdue 2 units')
  await c.waitFor({ timeout: 20000 })
  for (const bad of ['0', '-1', '1e0', '0.000001', '2.00001', 'abc', '']) {
    await c.locator('input').fill(bad)
    expect(await c.getByRole('button', { name: 'Review' }).isDisabled(), `accepted "${bad}"`)
  }
  await s.context.close()
})

const CIRCLE1 = Object.entries(CHAIN).map(([u, r]) => [smartQuery(u), r]).find(([q]) => q?.circle?.id === 1)[1]
const CUTOFF = JSON.parse(CIRCLE1.body).data.circle.cutoff
const at = (offset) => (j) => ((j.block.header.time = new Date((CUTOFF + offset) * 1000).toISOString()), j)

await t.case('W28', 'repayment is open at the cutoff second and disappears after it on the next read', async () => {
  const s = await asAda((ctl) => (ctl.head = at(0)))
  await s.card('Repay ').first().waitFor({ timeout: 20000 })
  s.ctl.head = at(1)
  await s.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await s.page.getByText(/recorded as a missed repayment only when someone settles the turn/).first().waitFor({ timeout: 20000 })
  expect((await s.card('Repay ').count()) === 0, 'the repayment action survived the cutoff')
  await s.context.close()
})

await t.case('W29', "Ada's withheld advance is explained by its own settlement event, even with her block not yet recorded", async () => {
  const s = await asAda((ctl) => (ctl.adaAccount = (a) => ({ ...a, blocked: false })))
  const text = await s.page.locator('.circle-block', { hasText: 'Circle 3' }).locator('.summary').innerText()
  expect(/withheld because the recipient was overdue on a repayment in another circle on this Eranos contract/.test(text), text)
  expect(!/funder|funds part of it/.test(text), 'blamed a funder')
  await s.context.close()
})

await t.case('R18', 'a wallet that does not control the ME ID can pay the debt only as an explicit payment on its behalf', async () => {
  const { ctl, node } = scripted()
  const env = await open(browser, { build: 'dist-signing', keplr: true, node })
  await env.page.goto(`${ORIGIN}/#/app`)
  await env.page.evaluate((b) => (window.__keplr.key = b), BEN.address)
  await env.page.getByRole('button', { name: 'Connect Keplr' }).click()
  await env.page.locator('label.viewer', { hasText: 'Ada' }).click()
  await env.page.getByText(/does not control the ME ID shown/).waitFor({ timeout: 20000 })
  const c = env.page.locator('article.sig', { hasText: "on Ada's behalf" }).first()
  await c.getByRole('button', { name: 'Review' }).click()
  expect((await c.innerText()).includes('acting for Ada'), 'payer and debtor not distinguished')
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await c.locator('p[role="status"]').filter({ hasText: /^Sent\./ }).waitFor()
  expect(ctl.sent[0].sender === BEN.address, `sent by ${ctl.sent[0].sender}`)
  await env.context.close()
})

/** Signs with the hash step paused, runs `during` while it is paused, then lets the signer continue. */
async function signWithHashHeld(s, c, during) {
  await s.keplr({ holdHash: true, hashHeld: false })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await s.page.waitForFunction(() => window.__keplr.hashHeld, null, { timeout: 15000 })
  await during()
  await s.page.evaluate(() => {
    window.__keplr.holdHash = false
    window.__keplr.releaseHash?.()
  })
}
const pendingCount = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('eranos.pending.v1') ?? '[]').length)

for (const trial of [1, 2, 3]) {
  await t.case(`L0${trial}`, `trial ${trial}: an account change after approval, while the hash is computed, sends nothing`, async () => {
    const s = await asAda()
    const c = await review(s)
    await signWithHashHeld(s, c, async () => {
      await s.keplr({ key: BEN.address })
      await s.page.evaluate(() => window.dispatchEvent(new Event('keplr_keystorechange')))
      await s.page.getByText(/Signing as .*does not control/).waitFor()
    })
    await counts(s, 1, 0)
    expect((await pendingCount(s.page)) === 0, 'a phantom pending record was left')
    await s.context.close()
  })
}

for (const trial of [1, 2, 3]) {
  await t.case(`L0${trial + 3}`, `trial ${trial}: leaving for the judges page after approval sends nothing`, async () => {
    const s = await asAda()
    const c = await review(s)
    await signWithHashHeld(s, c, async () => {
      await s.page.goto(`${ORIGIN}/#/judges`)
      await s.page.locator('h1').waitFor()
    })
    await counts(s, 1, 0)
    expect((await pendingCount(s.page)) === 0, 'a phantom pending record was left')
    await s.context.close()
  })
}

await t.case('L07', 'switching away and back to the same account (A to B to A) during the hash still sends nothing', async () => {
  const s = await asAda()
  const c = await review(s)
  await signWithHashHeld(s, c, async () => {
    for (const key of [BEN.address, ADA.address]) {
      await s.keplr({ key })
      await s.page.evaluate(() => window.dispatchEvent(new Event('keplr_keystorechange')))
      await s.page.waitForTimeout(300)
    }
  })
  await counts(s, 1, 0)
  await s.context.close()
})

await t.case('L08', 'control: with the hash paused and nothing changed, exactly the reviewed transaction is sent once', async () => {
  const s = await asAda()
  const c = await review(s)
  await signWithHashHeld(s, c, async () => {})
  await outcome(c).filter({ hasText: /^Sent\./ }).waitFor()
  const sent = s.ctl.sent
  expect(sent.length === 1 && sent[0].sender === ADA.address && sent[0].funds[0].amount === '100000' && sent[0].msg.cure.expected_outstanding === '100000' && sent[0].memo === 'eranos', JSON.stringify(sent))
  await counts(s, 1, 1)
  await s.context.close()
})

await t.case('L09', 'a second tab cannot sign the same debt while the first holds the wallet prompt', async () => {
  const s = await asAda((ctl) => (ctl.receipt = 'pending'))
  const c = await review(s)
  await s.keplr({ hold: true })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await s.page.waitForFunction(() => window.__keplr.release)
  const other = await s.tab()
  await other.goto(`${ORIGIN}/#/app`)
  await other.evaluate((a) => (window.__keplr.key = a), ADA.address)
  await other.getByRole('button', { name: 'Connect Keplr' }).click()
  const c2 = other.locator('article.sig', { has: other.locator('h4', { hasText: /^Pay Ben the overdue/ }) })
  await c2.getByRole('button', { name: 'Review' }).click()
  await c2.getByRole('button', { name: 'Sign with Keplr' }).click()
  await c2.locator('p[role="status"]').filter({ hasText: /already being signed in another tab/ }).waitFor()
  expect((await other.evaluate(() => window.__keplr.calls.filter((x) => x.name === 'signDirect').length)) === 0, 'the second tab prompted the wallet')
  await s.page.evaluate(() => window.__keplr.release())
  await outcome(c).filter({ hasText: /^Sent\./ }).waitFor()
  expect(s.seen.posts.length === 1, `${s.seen.posts.length} posts`)
  await s.context.close()
})

await t.case('L10', 'a record for the same debt added by another tab during the prompt stops the send', async () => {
  const s = await asAda()
  const c = await review(s)
  await s.keplr({ hold: true })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await s.page.waitForFunction(() => window.__keplr.release)
  // Another tab's record for the same debt, with a different amount: the obligation, not the amount, decides.
  await s.page.evaluate(({ payer, contract }) => {
    const record = { hash: 'E'.repeat(64), key: 'other-tab', chainId: 'mechain_400-1', contract, payer, kind: 'cure', title: 'Pay Ben (other tab)', msg: { cure: { circle: 1, debtor: 0, creditor: 1, expected_outstanding: '50000' } }, funds: '50000', denom: 'umec', at: Date.now() }
    localStorage.setItem('eranos.pending.v1', JSON.stringify([record]))
  }, { payer: ADA.address, contract: CONTRACT })
  await s.page.evaluate(() => window.__keplr.release())
  await outcome(c).filter({ hasText: /recorded while you were approving/ }).waitFor()
  await counts(s, 1, 0)
  await s.context.close()
})

await t.case('L11', 'storage that refuses the record stops the send: nothing goes out without a way to trace it', async () => {
  const s = await asAda()
  const c = await review(s)
  await s.page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('Storage disabled', 'QuotaExceededError')
    }
  })
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /would not save the record.*nothing was sent/ }).waitFor()
  await counts(s, 1, 0)
  await s.context.close()
})

await t.case('L12', 'a lost answer reads as possibly sent everywhere: the card and the tracking panel agree', async () => {
  const s = await asAda((ctl) => ((ctl.post = 'abort'), (ctl.receipt = 'pending')))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /may have been sent/ }).waitFor()
  await s.page.locator('.pending').getByText(/Possibly sent/).waitFor({ timeout: 15000 })
  expect((await s.page.locator('.pending').getByText(/^Sent\./).count()) === 0, 'the panel claims it was sent')
  await s.context.close()
})

await t.case('L13', 'a balance answered in another denomination is not trusted: no prompt', async () => {
  const s = await asAda()
  const c = await review(s)
  s.ctl.balanceDenom = 'other'
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /Could not read this wallet's balance/ }).waitFor()
  await counts(s, 0, 0)
  await s.context.close()
})

for (const [id, mode, note] of [
  ['L14', 'wrongcreditor', /for another debt/],
  ['L15', 'badremaining', /remaining balance 9000000/],
]) {
  await t.case(id, `an included receipt that ${mode === 'wrongcreditor' ? 'credits another creditor' : 'reports an impossible balance'} is held, never "Done"`, async () => {
    const s = await asAda((ctl) => (ctl.receipt = mode))
    const c = await review(s)
    await c.getByRole('button', { name: 'Sign with Keplr' }).click()
    await s.page.locator('.pending').getByText(note).waitFor({ timeout: 15000 })
    const text = await s.page.locator('.pending').innerText()
    expect(!/Done:|undefined/.test(text), text)
    await s.context.close()
  })
}

await t.case('L16', 'a possibly-sent transaction resolves as not included once the wallet has used its sequence number, and can be cleared', async () => {
  const s = await asAda((ctl) => ((ctl.post = 'abort'), (ctl.receipt = 'pending')))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /may have been sent/ }).waitFor()
  s.ctl.sequenceUsedBy = () => 'F'.repeat(64)
  const panel = s.page.locator('.pending')
  await panel.getByText(/Not included: the wallet has since used this transaction's sequence number/).waitFor({ timeout: 20000 })
  await panel.getByRole('button', { name: 'Clear' }).click()
  await s.page.waitForFunction(() => JSON.parse(localStorage.getItem('eranos.pending.v1') ?? '[]').length === 0)
  await s.context.close()
})

await t.case('L17', 'control: when the node names this very transaction for its sequence, it is never called not included', async () => {
  const s = await asAda((ctl) => ((ctl.post = 'abort'), (ctl.receipt = 'pending'), (ctl.sequenceUsedBy = (c) => c.sent[0].hash)))
  const c = await review(s)
  await c.getByRole('button', { name: 'Sign with Keplr' }).click()
  await outcome(c).filter({ hasText: /may have been sent/ }).waitFor()
  // The account has moved past this sequence because of this very transaction, not indexed yet.
  s.ctl.sequence = '8'
  const panel = s.page.locator('.pending')
  // Long enough for at least one more poll after the move, and for a guess to make its second read.
  await panel.getByText(/no receipt yet for the expected hash/).waitFor({ timeout: 30000 })
  await s.page.waitForTimeout(12000)
  expect(!(await panel.getByText(/Not included/).count()), await panel.innerText())
  await s.context.close()
})

t.done()
await browser.close()
