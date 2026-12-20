/**
 * The proof page's verifier, as one pure function of what was read from chain. It returns a single
 * verdict across deployment, history coverage, consent, the recorded run, the accounting replay and
 * live state: any contradiction is a mismatch, any missing required evidence makes it incomplete,
 * and only complete matching evidence is verified.
 */
import { attachedFunds, executeMsg, wasmAttributes, type TxResponse } from './chain'
import { custodyOf, normalize, replay, type ReplayState, type ReplayTx, type Terms } from './replay'
import type { AccountView, CircleView, Config, CustodyView, ProposalView } from './types'

export type Status = 'pass' | 'mismatch' | 'incomplete'
export type Group = 'deployment' | 'coverage' | 'consent' | 'recorded' | 'accounting' | 'state'

export const GROUPS: [Group, string][] = [
  ['deployment', 'Deployment'],
  ['coverage', 'History coverage'],
  ['consent', 'Agreements and approvals'],
  ['recorded', 'Recorded run'],
  ['accounting', 'Accounting replay'],
  ['state', 'Live state'],
]

export interface Check {
  group: Group
  label: string
  status: Status
  detail: string
  tx?: string
}

export type Read<T> = { ok: true; value: T } | { ok: false; error: string }

export interface RecordedStep {
  label: string
  txhash: string
  height: number
  signer: string
  msg: Record<string, unknown>
  funds: string
  expect: 'ok' | 'refused'
  wasm: Record<string, string>
  reason?: string
  approval?: boolean
  key?: boolean
}

export interface Pinned {
  chainId: string
  contract: string
  codeId: number
  checksum: string
  config: Config
}

export interface ContractInfo {
  code_id: string
  admin: string
}

export interface Inputs {
  pinned: Pinned
  contractInfo: Read<ContractInfo>
  codeChecksum: Read<string>
  config: Read<Config>
  history: Read<{ txs: TxResponse[]; total: number }>
  proposals: Read<ProposalView[]>
  circles: Read<CircleView[]>
  accounts: Read<AccountView[]>
  custody: Read<CustodyView>
  bank: Read<string>
  recorded: RecordedStep[]
  receipts: Record<string, Read<TxResponse>>
  /** Blocks between which live state was read with no Eranos transaction in between. */
  window?: { from: number; to: number }
}

export interface Result {
  verdict: Status
  checks: Check[]
  groups: Record<Group, Status>
  reasons: Check[]
  replayed?: ReplayState
}

const EXECUTE = '/cosmwasm.wasm.v1.MsgExecuteContract'

/** Canonical JSON for comparing messages regardless of key order. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') {
    return `{${Object.keys(v)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canon((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(v)
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Mirrors `terms_digest` in contract.rs. */
export function termsDigest(chainId: string, contract: string, p: ProposalView['proposal'], denom: string): Promise<string> {
  const seats = p.members.map((m, i) => `${m.did}:${p.limits[i]}`).join(',')
  return sha256Hex(['eranos-terms-v1', chainId, contract, p.id, denom, p.contribution, p.interval_secs, seats].join('\n'))
}

function combine(statuses: Status[]): Status {
  if (statuses.includes('mismatch')) return 'mismatch'
  if (statuses.includes('incomplete')) return 'incomplete'
  return 'pass'
}

export async function verify(inputs: Inputs): Promise<Result> {
  const checks: Check[] = []
  const add = (group: Group, label: string, status: Status, detail: string, tx?: string) => checks.push({ group, label, status, detail, tx })
  const { pinned } = inputs

  // Deployment
  if (!inputs.contractInfo.ok) {
    add('deployment', 'contract metadata', 'incomplete', `unavailable (${inputs.contractInfo.error}); code id and admin unknown`)
  } else {
    const info = inputs.contractInfo.value
    add('deployment', 'instantiated code', Number(info.code_id) === pinned.codeId ? 'pass' : 'mismatch', `code ${info.code_id}, published ${pinned.codeId}`)
    add('deployment', 'no admin', info.admin === '' ? 'pass' : 'mismatch', info.admin ? `admin ${info.admin} could migrate the contract` : 'nobody can migrate or replace the code')
  }
  if (!inputs.codeChecksum.ok) add('deployment', 'code checksum', 'incomplete', `unavailable (${inputs.codeChecksum.error})`)
  else {
    const ok = inputs.codeChecksum.value.toLowerCase() === pinned.checksum
    add('deployment', 'code checksum', ok ? 'pass' : 'mismatch', ok ? `matches the published build ${pinned.checksum.slice(0, 16)}…` : `chain reports ${inputs.codeChecksum.value.slice(0, 16)}…, build is ${pinned.checksum.slice(0, 16)}…`)
  }
  if (!inputs.config.ok) add('deployment', 'configuration', 'incomplete', `unavailable (${inputs.config.error})`)
  else {
    const ok = canon(inputs.config.value) === canon(pinned.config)
    add('deployment', 'configuration', ok ? 'pass' : 'mismatch', ok ? `cap ${pinned.config.borrow_cap} umec per ME ID, KYC level ${pinned.config.min_kyc_level}+` : `chain ${canon(inputs.config.value)} differs from instantiation`)
  }

  // History coverage
  let txs: ReplayTx[] = []
  const historyHashes = new Set<string>()
  if (!inputs.history.ok) add('coverage', 'contract history', 'incomplete', `unavailable (${inputs.history.error})`)
  else {
    const { txs: raw, total } = inputs.history.value
    raw.forEach((t) => historyHashes.add(t.txhash))
    add('coverage', 'every indexed transaction read', raw.length === total ? 'pass' : 'incomplete', `${raw.length} of ${total}`)
    if (historyHashes.size !== raw.length) add('coverage', 'no duplicate pages', 'incomplete', `${raw.length - historyHashes.size} repeated transactions`)
    const unsupported = raw.filter((t) => {
      const msgs = t.tx.body.messages
      const ours = msgs.filter((m) => m['@type'] === EXECUTE && m.contract === pinned.contract)
      return msgs.some((m) => m['@type'] === EXECUTE) && (ours.length !== 1 || msgs.length !== 1)
    })
    add('coverage', 'one Eranos message per transaction', unsupported.length ? 'incomplete' : 'pass', unsupported.length ? `${unsupported.length} batched transactions not replayed` : 'every transaction is a single Eranos call')
    txs = raw.filter((t) => !unsupported.includes(t)).map(normalize).filter((t): t is ReplayTx => !!t)
  }

  // Agreements: proposals, digests, approvals in order, full consent at lock.
  const terms = new Map<number, Terms>()
  const dids = new Map<string, string>()
  if (!inputs.proposals.ok) add('consent', 'proposals', 'incomplete', `unavailable (${inputs.proposals.error})`)
  else {
    const proposals = inputs.proposals.value
    const proposed = txs.filter((t) => 'propose' in t.msg).map((t) => Number(t.attrs.proposal))
    const contiguous = proposals.every((p, i) => p.proposal.id === i + 1) && proposed.length === proposals.length
    if (inputs.history.ok) add('coverage', 'every proposal accounted for', contiguous ? 'pass' : 'incomplete', `${proposals.length} stored, ${proposed.length} proposed in history`)
    const denom = inputs.config.ok ? inputs.config.value.denom : pinned.config.denom
    for (const view of proposals) {
      const p = view.proposal
      terms.set(p.id, { members: p.members, limits: p.limits.map(BigInt), contribution: BigInt(p.contribution), interval: p.interval_secs })
      p.members.forEach((m) => dids.set(m.address, m.did))
      const digest = await termsDigest(pinned.chainId, pinned.contract, p, denom)
      const propose = txs.find((t) => 'propose' in t.msg && Number(t.attrs.proposal) === p.id)
      if (!propose) {
        add('consent', `proposal ${p.id} terms`, 'incomplete', 'propose transaction not in history')
        continue
      }
      const body = propose.msg.propose as { limits: string[]; contribution: string; interval_secs: number }
      const sameTerms = canon(body.limits) === canon(p.limits) && body.contribution === p.contribution && body.interval_secs === p.interval_secs
      const ok = sameTerms && digest === p.digest && propose.attrs.digest === digest
      add('consent', `proposal ${p.id} terms digest`, ok ? 'pass' : 'mismatch', ok ? `recomputed ${digest.slice(0, 12)}…` : 'stored terms, emitted digest and recomputed digest disagree', propose.hash)

      const approved = p.members.map(() => false)
      let bad = ''
      let lockTx: ReplayTx | undefined
      for (const t of txs) {
        const [action, b] = Object.entries(t.msg)[0] as [string, { proposal?: number; digest?: string }]
        if (b?.proposal !== p.id) continue
        if (action === 'approve') {
          const seat = Number(t.attrs.seat)
          if (b.digest !== digest || t.attrs.did !== p.members[seat]?.did) bad = `approval in ${t.hash.slice(0, 8)} names other terms or another ME ID`
          approved[seat] = true
        } else if (action === 'revoke') {
          approved[Number(t.attrs.seat)] = false
        } else if (action === 'lock') {
          lockTx = t
          break
        }
      }
      if (p.locked && !lockTx) add('consent', `proposal ${p.id} consent`, 'incomplete', 'locked on chain, lock transaction not in history')
      else if (lockTx) {
        const missing = approved.map((a, i) => (a ? -1 : i)).filter((i) => i >= 0)
        const ok = !bad && missing.length === 0
        add(
          'consent',
          `proposal ${p.id} consent at lock`,
          ok ? 'pass' : 'mismatch',
          bad || (missing.length ? `locked without an approval in history from seat ${missing.map((i) => i + 1).join(', ')}` : `all ${approved.length} members approved the exact digest before it locked`),
          lockTx.hash,
        )
      }
    }
  }

  // The recorded run: every claimed transaction, its outcome, message, signer and effects.
  for (const step of inputs.recorded) {
    const receipt = inputs.receipts[step.txhash]
    if (!receipt?.ok) {
      add('recorded', step.label, 'incomplete', `receipt unavailable${receipt ? ` (${receipt.error})` : ''}`, step.txhash)
      continue
    }
    const tx = receipt.value
    const m = tx.tx.body.messages.find((x) => x['@type'] === EXECUTE)
    const problems: string[] = []
    if (!m || m.contract !== pinned.contract) problems.push('not a call to this contract')
    if (m && m.sender !== step.signer) problems.push('different signer')
    if (canon(executeMsg(tx)) !== canon(step.msg)) problems.push('different message')
    if (attachedFunds(tx).toString() !== step.funds) problems.push('different funds')
    if (step.expect === 'refused') {
      if (tx.code === 0) problems.push('succeeded, but was recorded as refused')
      else if (!step.reason || !tx.raw_log.includes(step.reason)) problems.push(`refused for another reason: ${tx.raw_log.slice(0, 120)}`)
    } else if (tx.code !== 0) problems.push('failed, but was recorded as included')
    else if (canon(wasmAttributes(tx)) !== canon(step.wasm)) problems.push('contract events differ from the recording')
    if (step.expect === 'ok' && inputs.history.ok && !historyHashes.has(step.txhash)) problems.push('missing from the contract history')
    const what = step.expect === 'refused' ? `refused: ${step.reason}` : 'included with the recorded effects'
    add('recorded', step.label, problems.length ? 'mismatch' : 'pass', problems.length ? problems.join('; ') : what, step.txhash)
  }

  // Accounting replay.
  let replayed: ReplayState | undefined
  if (inputs.history.ok && inputs.proposals.ok) {
    const r = replay(txs, terms, (a) => dids.get(a))
    replayed = r.state
    for (const c of r.checks) add('accounting', c.label, c.status === 'recomputed' ? 'pass' : c.status === 'mismatch' ? 'mismatch' : 'incomplete', c.detail, c.tx)
  } else {
    add('accounting', 'replay', 'incomplete', 'needs the full history and every proposal')
  }

  // Live state against the replay.
  const live = [inputs.circles, inputs.accounts, inputs.custody, inputs.bank]
  if (!replayed || live.some((r) => !r.ok)) {
    add('state', 'live state', 'incomplete', live.find((r) => !r.ok && 'error' in r) ? `unavailable (${(live.find((r) => !r.ok) as { error: string }).error})` : 'no replay to compare with')
  } else {
    compareState(inputs, replayed).forEach((c) => checks.push(c))
    if (inputs.window) add('state', 'consistent read', 'pass', `read between blocks ${inputs.window.from.toLocaleString()} and ${inputs.window.to.toLocaleString()} with no Eranos transaction in between`)
  }

  const groups = Object.fromEntries(GROUPS.map(([g]) => [g, combine(checks.filter((c) => c.group === g).map((c) => c.status))])) as Record<Group, Status>
  const verdict = combine(Object.values(groups))
  const reasons = [...checks.filter((c) => c.status === 'mismatch'), ...checks.filter((c) => c.status === 'incomplete')]
  return { verdict, checks, groups, reasons, replayed }
}

function compareState(inputs: Inputs, state: ReplayState): Check[] {
  const out: Check[] = []
  const push = (label: string, ok: boolean, detail: string) => out.push({ group: 'state', label, status: ok ? 'pass' : 'mismatch', detail })
  const circles = (inputs.circles as { value: CircleView[] }).value
  const accounts = (inputs.accounts as { value: AccountView[] }).value
  const custody = (inputs.custody as { value: CustodyView }).value
  const bank = BigInt((inputs.bank as { value: string }).value)

  for (const view of circles) {
    const r = state.circles.get(view.circle.id)
    if (!r) {
      push(`circle ${view.circle.id}`, false, 'on chain but missing from the replay')
      continue
    }
    const seats = view.circle.seats.map((s) => `${s.saved}/${s.deposits}/${s.exited}`).join(' ')
    const mine = r.seats.map((s) => `${s.saved}/${s.deposits}/${s.exited}`).join(' ')
    push(`circle ${view.circle.id} seats`, seats === mine, `savings, deposits and exits per seat ${seats === mine ? 'match' : `contract [${seats}] · replay [${mine}]`}`)
    const timing = view.circle.round === r.round && view.circle.cutoff === r.cutoff && BigInt(view.circle.pending) === r.pending
    push(`circle ${view.circle.id} turn and deadline`, timing, `turn ${view.circle.round + 1}, cutoff ${view.circle.cutoff}${timing ? '' : ` · replay turn ${r.round + 1}, cutoff ${r.cutoff}`}`)
    const debts = view.debts.map((d) => `${d.debtor}>${d.creditor}:${d.amount}${d.overdue ? '!' : ''}`).sort().join(' ')
    const rd = [...[...r.debts].map(([k, v]) => `${k.replace(':', '>')}:${v}`), ...[...r.arrears].map(([k, v]) => `${k.replace(':', '>')}:${v}!`)].sort().join(' ')
    push(`circle ${view.circle.id} debts`, debts === rd, debts || 'none')
    push(`circle ${view.circle.id} savings-only flag`, view.circle.savings_only === r.savingsOnly, String(view.circle.savings_only))
  }
  for (const a of accounts) {
    const used = state.used.get(a.did) ?? 0n
    const claim = state.claimable.get(a.did) ?? 0n
    const ok = BigInt(a.used) === used && BigInt(a.claimable) === claim && a.blocked === state.blocked.has(a.did) && a.cap === inputs.pinned.config.borrow_cap
    push(`ME ID ${a.did} ledger`, ok, `used ${a.used} (replay ${used}) · claimable ${a.claimable} (replay ${claim}) · blocked ${a.blocked} · cap ${a.cap}`)
  }
  const total = custodyOf(state)
  push('contract books vs replay', BigInt(custody.total) === total, `${custody.total} vs ${total} umec`)
  const surplus = BigInt(custody.surplus ?? '0')
  push('bank balance vs contract books', bank === BigInt(custody.total) + surplus, `${bank} umec held${surplus > 0n ? `, of which ${surplus} arrived outside any Eranos action` : ''}`)
  return out
}

export type Tamper = 'none' | 'plus-one' | 'swap-beneficiary' | 'drop-approval'

export const TAMPERS: [Tamper, string][] = [
  ['none', 'As read from chain'],
  ['plus-one', '+1 umec on a deposit'],
  ['swap-beneficiary', 'Swap two recipients'],
  ['drop-approval', 'Remove one approval'],
]

/** Local manipulations of the evidence, run through the same verifier. Each must break the verdict. */
export function tamper(inputs: Inputs, kind: Tamper): Inputs {
  if (kind === 'none' || !inputs.history.ok) return inputs
  const copy = structuredClone(inputs)
  const h = (copy.history as { value: { txs: TxResponse[]; total: number } }).value
  const exec = (t: TxResponse) => t.tx.body.messages.find((m) => m['@type'] === EXECUTE) as { msg: Record<string, unknown>; funds: { denom: string; amount: string }[] } | undefined
  if (kind === 'plus-one') {
    const m = h.txs.map(exec).find((x) => x && 'deposit' in x.msg)
    if (m) m.funds = m.funds.map((c) => ({ ...c, amount: (BigInt(c.amount) + 1n).toString() }))
  }
  if (kind === 'swap-beneficiary') {
    const recipient = (t: TxResponse) =>
      t.events
        .filter((e) => e.type === 'transfer' && e.attributes.some((a) => a.key === 'sender' && a.value === copy.pinned.contract))
        .flatMap((e) => e.attributes)
        .find((a) => a.key === 'recipient')
    const withdrawals = h.txs.filter((t) => exec(t) && 'withdraw' in exec(t)!.msg && recipient(t))
    const a = withdrawals[0]
    const b = withdrawals.find((t) => recipient(t)!.value !== recipient(a)!.value)
    if (a && b) [recipient(a)!.value, recipient(b)!.value] = [recipient(b)!.value, recipient(a)!.value]
  }
  if (kind === 'drop-approval') {
    const i = h.txs.findIndex((t) => exec(t) && 'approve' in exec(t)!.msg)
    if (i >= 0) {
      h.txs.splice(i, 1)
      h.total -= 1
    }
  }
  return copy
}
