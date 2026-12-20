/**
 * The proof page's verifier, as one pure function of what was read from a public node. It reports two
 * scopes. The recorded run is fixed: the deployment, every recorded receipt, the agreements and the
 * settlement replay up to the recording's last block. The current state is whatever the contract holds
 * now, checked against a replay of its whole history inside one consistent read window. Within a scope,
 * any contradiction is a mismatch, any missing or malformed evidence makes it incomplete, and it is
 * verified only when every expected check ran and passed.
 */
import { canon, contractEvents, contractSends, executeMsg, type TxResponse } from './chain'
import { custodyOf, normalize, replay, type ReplayState, type ReplayTx, type Terms } from './replay'
import type { AccountView, CircleView, Config, CustodyView, ProposalView } from './types'

export type Status = 'pass' | 'mismatch' | 'incomplete'
export type Group = 'deployment' | 'coverage' | 'consent' | 'recorded' | 'accounting' | 'state'
export type Scope = 'recording' | 'current'

export const GROUPS: [Group, string][] = [
  ['deployment', 'Deployment'],
  ['recorded', 'Recorded transactions'],
  ['consent', 'Agreements and approvals'],
  ['accounting', 'Settlement replay'],
  ['coverage', 'History coverage'],
  ['state', 'Current state'],
]

export interface Check {
  scope: Scope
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
  time: string
  signer: string
  msg: Record<string, unknown>
  funds: string
  expect: 'ok' | 'refused'
  code?: number
  fee?: number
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
  creator: string
  instantiateTx: string
  instantiateHeight: number
  config: Config
  /** The last block of the recorded run. Later activity belongs to the current state only. */
  end: number
}

export interface ContractInfo {
  address: string
  code_id: string
  creator: string
  admin: string
  created_height: number
}

export interface CodeInfo {
  /** The checksum the node advertises. */
  dataHash: string
  /** SHA-256 of the code bytes the node actually returned. */
  bytesHash: string
}

export interface Head {
  height: number
  chainId: string
  time: string
}

export interface Inputs {
  pinned: Pinned
  head: Read<Head>
  contractInfo: Read<ContractInfo>
  code: Read<CodeInfo>
  config: Read<Config>
  history: Read<{ txs: TxResponse[]; total: number }>
  proposals: Read<ProposalView[]>
  circles: Read<CircleView[]>
  accounts: Read<AccountView[]>
  custody: Read<CustodyView>
  bank: Read<string>
  recorded: RecordedStep[]
  receipts: Record<string, Read<TxResponse>>
  /** Blocks between which current state was read with no Eranos transaction in between; absent if no consistent window was obtained. */
  window?: { from: number; to: number }
}

export interface Result {
  verdict: Status
  scopes: Record<Scope, Status>
  checks: Check[]
  groups: Record<Group, Status>
  /** Contradictions first, then missing evidence; the first is the decisive one. */
  reasons: Check[]
  replayed?: ReplayState
}

const EXECUTE = '/cosmwasm.wasm.v1.MsgExecuteContract'
const INSTANTIATE = '/cosmwasm.wasm.v1.MsgInstantiateContract'
const ACTIONS = new Set(['propose', 'approve', 'revoke', 'lock', 'deposit', 'repay', 'resolve', 'exit', 'cure', 'withdraw'])

async function sha256Hex(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

/** Mirrors `terms_digest` in contract.rs: LF-joined fields, no trailing LF. */
export function termsDigest(chainId: string, contract: string, p: ProposalView['proposal'], denom: string): Promise<string> {
  const seats = p.members.map((m, i) => `${m.did}:${p.limits[i]}`).join(',')
  return sha256Hex(['eranos-terms-v1', chainId, contract, p.id, denom, p.contribution, p.interval_secs, seats].join('\n'))
}

function combine(statuses: Status[]): Status {
  if (statuses.includes('mismatch')) return 'mismatch'
  if (statuses.includes('incomplete') || !statuses.length) return 'incomplete'
  return 'pass'
}

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000)
const coinsOf = (m: Record<string, unknown> | undefined) => (m?.funds as { denom: string; amount: string }[] | undefined) ?? []

/** Why a history transaction cannot be replayed, or undefined if it is a single supported Eranos call. */
function unsupported(t: TxResponse, contract: string): string | undefined {
  const msgs = t.tx.body.messages
  if (msgs.length !== 1) return `${msgs.length} messages in one transaction`
  const m = msgs[0]
  if (m['@type'] === INSTANTIATE) return undefined
  if (m['@type'] !== EXECUTE || m.contract !== contract) return 'not a call to this contract'
  const action = Object.keys((m.msg as object) ?? {})[0]
  if (!ACTIONS.has(action)) return `unsupported action "${action}"`
  if (contractEvents(t, contract).length !== 1) return 'not exactly one event from this contract'
  return undefined
}

/** The parts of a transaction that the index and the by-hash receipt must agree on. */
function core(t: TxResponse, contract: string): string {
  return canon({ height: String(t.height), time: t.timestamp, code: t.code, messages: t.tx.body.messages, events: contractEvents(t, contract), sends: contractSends(t).map((x) => `${x.to}:${x.amount}`) })
}

export async function verify(inputs: Inputs): Promise<Result> {
  const checks: Check[] = []
  const { pinned } = inputs
  const add = (scope: Scope, group: Group, label: string, status: Status, detail: string, tx?: string) => checks.push({ scope, group, label, status, detail, tx })
  const scopeAt = (height: number): Scope => (height <= pinned.end ? 'recording' : 'current')

  // Deployment: the node's network, the instance, its code bytes and configuration.
  if (!inputs.head.ok) add('recording', 'deployment', 'network', 'incomplete', `the latest block could not be read (${inputs.head.error}), so the node's network is unknown`)
  else {
    const ok = inputs.head.value.chainId === pinned.chainId
    add('recording', 'deployment', 'network', ok ? 'pass' : 'mismatch', ok ? `the node serves ${pinned.chainId}` : `the node serves ${inputs.head.value.chainId}, not ${pinned.chainId}`)
  }
  if (!inputs.contractInfo.ok) {
    add('recording', 'deployment', 'contract metadata', 'incomplete', `unavailable (${inputs.contractInfo.error}); the code ID and admin are unknown`)
  } else {
    const info = inputs.contractInfo.value
    add('recording', 'deployment', 'instance address', info.address === pinned.contract ? 'pass' : 'mismatch', info.address === pinned.contract ? pinned.contract : `the node answered for ${info.address}, not ${pinned.contract}`)
    add('recording', 'deployment', 'instantiated code', Number(info.code_id) === pinned.codeId ? 'pass' : 'mismatch', `code ${info.code_id}; published code is ${pinned.codeId}`)
    add('recording', 'deployment', 'no admin', info.admin === '' ? 'pass' : 'mismatch', info.admin ? `admin ${info.admin} could migrate the contract` : 'no admin is set, so nobody can migrate or replace the code')
    const origin = info.creator === pinned.creator && info.created_height === pinned.instantiateHeight
    add('recording', 'deployment', 'creator and creation block', origin ? 'pass' : 'mismatch', `created by ${info.creator} at block ${info.created_height}${origin ? '' : `; pinned ${pinned.creator} at ${pinned.instantiateHeight}`}`)
  }
  if (!inputs.code.ok) add('recording', 'deployment', 'code bytes', 'incomplete', `unavailable (${inputs.code.error})`)
  else {
    const { dataHash, bytesHash } = inputs.code.value
    add('recording', 'deployment', 'advertised checksum', dataHash.toLowerCase() === pinned.checksum ? 'pass' : 'mismatch', `node advertises ${dataHash.toLowerCase().slice(0, 16)}…, published build ${pinned.checksum.slice(0, 16)}…`)
    add('recording', 'deployment', 'downloaded code bytes', bytesHash === pinned.checksum ? 'pass' : 'mismatch', `SHA-256 of the bytes served is ${bytesHash.slice(0, 16)}…, published build ${pinned.checksum.slice(0, 16)}…`)
  }
  if (!inputs.config.ok) add('recording', 'deployment', 'configuration', 'incomplete', `unavailable (${inputs.config.error})`)
  else {
    const ok = canon(inputs.config.value) === canon(pinned.config)
    add('recording', 'deployment', 'configuration', ok ? 'pass' : 'mismatch', ok ? `cap ${pinned.config.borrow_cap} umec per ME ID, KYC level ${pinned.config.min_kyc_level} or higher to form a circle` : `chain ${canon(inputs.config.value)} differs from instantiation`)
  }

  // History coverage: the complete index, its shape and its agreement with the by-hash receipts.
  let txs: ReplayTx[] = []
  const history = inputs.history.ok ? inputs.history.value.txs : []
  const byHash = new Map(history.map((t) => [t.txhash, t]))
  if (!inputs.history.ok) {
    add('current', 'coverage', 'contract history', 'incomplete', `unavailable (${inputs.history.error})`)
    add('recording', 'coverage', 'recorded range in the index', 'incomplete', 'the contract history could not be read')
  } else {
    const { total } = inputs.history.value
    add('current', 'coverage', 'every indexed transaction read', history.length === total && byHash.size === history.length ? 'pass' : 'incomplete', `${byHash.size} distinct of ${total} indexed${byHash.size !== history.length ? `, ${history.length - byHash.size} repeated` : ''}`)
    const first = history[0]
    const im = first?.tx.body.messages[0]
    const instantiated = !!first && first.txhash === pinned.instantiateTx && im?.['@type'] === INSTANTIATE && im.code_id === String(pinned.codeId) && im.sender === pinned.creator && canon(im.msg) === canon(pinned.config)
    add('recording', 'coverage', 'instantiation', instantiated ? 'pass' : 'incomplete', instantiated ? `history starts with the pinned instantiation at block ${first.height}` : 'the pinned instantiation is not the first indexed transaction', pinned.instantiateTx)
    const skipped = history.map((t) => [t, unsupported(t, pinned.contract)] as const).filter(([, why]) => why)
    add('current', 'coverage', 'every transaction is a supported Eranos call', skipped.length ? 'incomplete' : 'pass', skipped.length ? skipped.map(([t, why]) => `${t.txhash.slice(0, 8)}: ${why}`).join('; ') : 'one message and one Eranos event each')
    const heights = history.map((t) => Number(t.height))
    const ordered = heights.every((h, i) => i === 0 || h > heights[i - 1])
    add('current', 'coverage', 'execution order', ordered ? 'pass' : 'incomplete', ordered ? 'one Eranos transaction per block, in increasing height' : 'two transactions share a block or are out of order, so their order is taken from the index without proof')
    const joined = history.filter((t) => inputs.receipts[t.txhash]?.ok)
    const disagree = joined.filter((t) => core(t, pinned.contract) !== core((inputs.receipts[t.txhash] as { value: TxResponse }).value, pinned.contract))
    add('current', 'coverage', 'index agrees with receipts', disagree.length ? 'mismatch' : 'pass', disagree.length ? `the index and the receipt differ for ${disagree.map((t) => t.txhash.slice(0, 8)).join(', ')}` : `${joined.length} transactions identical in both`)
    const recordedOk = new Set([pinned.instantiateTx, ...inputs.recorded.filter((s) => s.expect === 'ok').map((s) => s.txhash)])
    const extra = history.filter((t) => Number(t.height) <= pinned.end && !recordedOk.has(t.txhash))
    const missing = [...recordedOk].filter((h) => !byHash.has(h))
    add(
      'recording',
      'coverage',
      'recorded range in the index',
      extra.length || missing.length ? 'mismatch' : 'pass',
      extra.length || missing.length ? `${missing.length} recorded ${missing.length === 1 ? 'transaction is' : 'transactions are'} missing from the index; ${extra.length} unrecorded ${extra.length === 1 ? 'one appears' : 'ones appear'} inside the recorded blocks` : `exactly the ${recordedOk.size} recorded successes up to block ${pinned.end.toLocaleString()}`,
    )
    txs = history.filter((t) => !unsupported(t, pinned.contract)).map((t) => normalize(t, pinned.contract)).filter((t): t is ReplayTx => !!t)
  }

  // Agreements: proposals, digests, member order, approvals in time, stored votes, full consent at lock.
  const terms = new Map<number, Terms>()
  const dids = new Map<string, string>()
  const proposals = inputs.proposals.ok ? inputs.proposals.value : []
  if (!inputs.proposals.ok) add('recording', 'consent', 'proposals', 'incomplete', `unavailable (${inputs.proposals.error})`)
  else {
    const proposed = txs.filter((t) => 'propose' in t.msg).map((t) => Number(t.attrs.proposal))
    const contiguous = proposals.every((p, i) => p.proposal.id === i + 1) && canon(proposed) === canon(proposals.map((p) => p.proposal.id))
    if (inputs.history.ok) add('current', 'coverage', 'every proposal accounted for', contiguous ? 'pass' : 'incomplete', `${proposals.length} stored (${proposals.map((p) => p.proposal.id).join(', ')}), ${proposed.length} proposed in history`)
    const denom = inputs.config.ok ? inputs.config.value.denom : pinned.config.denom
    for (const view of proposals) {
      const p = view.proposal
      terms.set(p.id, { members: p.members, limits: p.limits.map(BigInt), contribution: BigInt(p.contribution), interval: p.interval_secs })
      p.members.forEach((m) => dids.set(m.address, m.did))
      const propose = txs.find((t) => 'propose' in t.msg && Number(t.attrs.proposal) === p.id)
      const scope = propose ? scopeAt(propose.height) : 'current'
      if (!propose) {
        add(scope, 'consent', `proposal ${p.id} terms`, 'incomplete', 'its propose transaction is not in the history')
        continue
      }
      const digest = await termsDigest(pinned.chainId, pinned.contract, p, denom)
      const body = propose.msg.propose as { members: string[]; limits: string[]; contribution: string; interval_secs: number }
      const sameTerms = canon(body.limits) === canon(p.limits) && body.contribution === p.contribution && body.interval_secs === p.interval_secs
      const sameMembers = canon(body.members) === canon(p.members.map((m) => m.address))
      const ok = sameTerms && sameMembers && digest === p.digest && propose.attrs.digest === digest
      add(
        scope,
        'consent',
        `proposal ${p.id} terms digest`,
        ok ? 'pass' : 'mismatch',
        ok ? `members in order, limits and amounts match; digest ${digest.slice(0, 12)}…` : !sameMembers ? 'the proposed members, in order, differ from the stored proposal' : 'stored terms, emitted digest and recomputed digest disagree',
        propose.hash,
      )

      const approved = p.members.map(() => false)
      let bad = ''
      let lockTx: ReplayTx | undefined
      for (const t of txs) {
        const [action, b] = Object.entries(t.msg)[0] as [string, { proposal?: number; digest?: string }]
        if (b?.proposal !== p.id) continue
        if ((action === 'approve' || action === 'lock') && t.time > p.expires) bad ||= `${action} at ${t.time} came after the proposal expired at ${p.expires}; equality is allowed, later is not`
        if (action === 'approve') {
          const seat = Number(t.attrs.seat)
          if (b.digest !== digest || t.attrs.did !== p.members[seat]?.did) bad ||= `approval in ${t.hash.slice(0, 8)} names other terms or another ME ID`
          approved[seat] = true
        } else if (action === 'revoke') {
          approved[Number(t.attrs.seat)] = false
        } else if (action === 'lock') {
          lockTx = t
          break
        }
      }
      const stored = canon(p.approvals) === canon(approved)
      add(scope, 'consent', `proposal ${p.id} stored approvals`, stored ? 'pass' : 'mismatch', stored ? `${approved.filter(Boolean).length} of ${approved.length} approved, as replayed` : `stored [${p.approvals.join(', ')}] but the history gives [${approved.join(', ')}]`)
      if (p.locked && !lockTx) add(scope, 'consent', `proposal ${p.id} consent`, 'incomplete', 'locked on chain, but its lock transaction is not in the history')
      else if (lockTx || bad) {
        const missing = approved.map((a, i) => (a ? -1 : i)).filter((i) => i >= 0)
        const fine = !bad && missing.length === 0
        add(
          scope,
          'consent',
          `proposal ${p.id} consent at lock`,
          fine ? 'pass' : 'mismatch',
          bad || (missing.length ? `locked without an approval in history from seat ${missing.map((i) => i + 1).join(', ')}` : `all ${approved.length} members approved the exact digest before it locked, within its expiry`),
          lockTx?.hash,
        )
      }
    }
  }

  // The recorded run: every claimed transaction against its receipt, exactly.
  for (const step of inputs.recorded) {
    const receipt = inputs.receipts[step.txhash]
    if (!receipt?.ok) {
      add('recording', 'recorded', step.label, 'incomplete', `receipt unavailable${receipt ? ` (${receipt.error})` : ''}`, step.txhash)
      continue
    }
    const tx = receipt.value
    const msgs = tx.tx.body.messages
    const m = msgs[0]
    const problems: string[] = []
    if (tx.txhash.toUpperCase() !== step.txhash.toUpperCase()) problems.push(`the node returned transaction ${tx.txhash.slice(0, 12)}… for this hash`)
    if (Number(tx.height) !== step.height) problems.push(`block ${tx.height}, recorded ${step.height}`)
    if (seconds(tx.timestamp) !== seconds(step.time)) problems.push(`time ${tx.timestamp}, recorded ${step.time}`)
    if (msgs.length !== 1) problems.push(`${msgs.length} messages: an unsupported batch`)
    if (m?.['@type'] !== EXECUTE || m.contract !== pinned.contract) problems.push('not a call to this contract')
    if (m && m.sender !== step.signer) problems.push('different signer')
    if (canon(executeMsg(tx)) !== canon(step.msg)) problems.push('different message')
    const coins = coinsOf(m)
    const expected = step.funds === '0' ? [] : [{ denom: pinned.config.denom, amount: step.funds }]
    if (canon(coins) !== canon(expected)) problems.push(`attached ${coins.map((c) => c.amount + c.denom).join(' + ') || 'nothing'}, recorded ${step.funds}${pinned.config.denom}`)
    if (step.expect === 'refused') {
      if (tx.code === 0) problems.push('succeeded, but was recorded as refused')
      else {
        if (step.code !== undefined && tx.code !== step.code) problems.push(`refused with code ${tx.code}, recorded code ${step.code}`)
        if (!step.reason || !tx.raw_log.includes(step.reason)) problems.push(`refused for another reason: ${tx.raw_log.slice(0, 120)}`)
      }
    } else if (tx.code !== 0) problems.push('failed, but was recorded as included')
    else {
      const events = contractEvents(tx, pinned.contract)
      if (events.length !== 1) problems.push(`${events.length} events from this contract, expected one`)
      else if (canon(events[0]) !== canon(step.wasm)) problems.push('contract events differ from the recording')
    }
    const what = step.expect === 'refused' ? `refused with code ${tx.code}: ${step.reason}` : 'included with the recorded effects'
    add('recording', 'recorded', step.label, problems.length ? 'mismatch' : 'pass', problems.length ? problems.join('; ') : what, step.txhash)
  }

  // Settlement replay over the whole history; each check belongs to the scope of its block.
  let replayed: ReplayState | undefined
  if (inputs.history.ok && inputs.proposals.ok) {
    const r = replay(txs, terms, (a) => dids.get(a))
    replayed = r.state
    const heightOf = new Map(txs.map((t) => [t.hash, t.height]))
    for (const c of r.checks) add(c.tx ? scopeAt(heightOf.get(c.tx) ?? 0) : 'recording', 'accounting', c.label, c.status === 'recomputed' ? 'pass' : c.status === 'mismatch' ? 'mismatch' : 'incomplete', c.detail, c.tx)
  } else {
    add('recording', 'accounting', 'replay', 'incomplete', 'needs the full history and every proposal')
  }

  // Current state against the replay, inside one consistent read window.
  const unavailable = [inputs.circles, inputs.accounts, inputs.custody, inputs.bank].find((r) => !r.ok) as { error: string } | undefined
  if (!inputs.window) add('current', 'state', 'consistent read', 'incomplete', 'no consistent read window: the latest block could not be read, was behind the history, or the contract changed during every attempt')
  if (unavailable || !replayed) add('current', 'state', 'current state', 'incomplete', unavailable ? `unavailable (${unavailable.error})` : 'no replay to compare with')
  else if (inputs.window) {
    compareState(inputs, proposals, replayed).forEach((c) => checks.push(c))
    add('current', 'state', 'consistent read', 'pass', `read between blocks ${inputs.window.from.toLocaleString()} and ${inputs.window.to.toLocaleString()} with no Eranos transaction in between`)
  }

  const groups = Object.fromEntries(GROUPS.map(([g]) => [g, combine(checks.filter((c) => c.group === g).map((c) => c.status))])) as Record<Group, Status>
  const scopes = { recording: combine(checks.filter((c) => c.scope === 'recording').map((c) => c.status)), current: combine(checks.filter((c) => c.scope === 'current').map((c) => c.status)) }
  const verdict = combine([scopes.recording, scopes.current])
  // The most specific evidence leads: a contradicted receipt before the index disagreement it causes.
  const rank = (c: Check) => (c.status === 'mismatch' ? 0 : 100) + GROUPS.findIndex(([g]) => g === c.group)
  const reasons = checks.filter((c) => c.status !== 'pass').sort((a, b) => rank(a) - rank(b))
  return { verdict, scopes, checks, groups, reasons, replayed }
}

function compareState(inputs: Inputs, proposals: ProposalView[], state: ReplayState): Check[] {
  const out: Check[] = []
  const push = (label: string, ok: boolean, detail: string) => out.push({ scope: 'current', group: 'state', label, status: ok ? 'pass' : 'mismatch', detail })
  const circles = (inputs.circles as { value: CircleView[] }).value
  const accounts = (inputs.accounts as { value: AccountView[] }).value
  const custody = (inputs.custody as { value: CustodyView }).value
  const bank = BigInt((inputs.bank as { value: string }).value)

  const expectedCircles = proposals.filter((p) => p.proposal.locked).map((p) => p.proposal.id)
  const returned = circles.map((c) => c.circle.id)
  const sameCircles = canon(returned) === canon(expectedCircles) && canon([...state.circles.keys()].sort((a, b) => a - b)) === canon(expectedCircles)
  push('circles', sameCircles, sameCircles ? `circles ${expectedCircles.join(', ')}, each once` : `expected circles ${expectedCircles.join(', ')}; the node returned ${returned.join(', ')}`)

  const seatKey = (s: { did: string; limit: unknown; advance: unknown; reserved: unknown; drawn: unknown; saved: unknown; deposits: number; deposited: boolean; repaid: boolean; skipped: boolean; exited: boolean }) =>
    [s.did, s.limit, s.advance, s.reserved, s.drawn, s.saved, s.deposits, s.deposited, s.repaid, s.skipped, s.exited].map(String).join('/')
  for (const view of circles) {
    const r = state.circles.get(view.circle.id)
    if (!r) continue
    const mine = r.seats.map(seatKey)
    const theirs = view.circle.seats.map(seatKey)
    const differ = theirs.map((s, i) => (s === mine[i] ? -1 : i)).filter((i) => i >= 0)
    const seatsOk = theirs.length === mine.length && differ.length === 0
    push(`circle ${view.circle.id} seats`, seatsOk, seatsOk ? "each seat's ME ID, limit, reservation, advance, savings and flags match" : `seat ${differ.map((i) => i + 1).join(', ')} differs: contract [${differ.map((i) => theirs[i]).join(' ')}] · replay [${differ.map((i) => mine[i]).join(' ')}]`)
    const timing = view.circle.round === r.round && view.circle.cutoff === r.cutoff && BigInt(view.circle.pending) === r.pending
    const utc = (s: number) => new Date(s * 1000).toISOString().slice(11, 19)
    push(`circle ${view.circle.id} turn and deadline`, timing, `turn ${view.circle.round + 1}, cutoff ${utc(view.circle.cutoff)} UTC${timing ? '' : ` · replay turn ${r.round + 1}, cutoff ${utc(r.cutoff)} UTC`}`)
    const debts = view.debts.map((d) => `${d.debtor}>${d.creditor}:${d.amount}${d.overdue ? '!' : ''}`).sort().join(' ')
    const rd = [...[...r.debts].map(([k, v]) => `${k.replace(':', '>')}:${v}`), ...[...r.arrears].map(([k, v]) => `${k.replace(':', '>')}:${v}!`)].sort().join(' ')
    push(`circle ${view.circle.id} debts`, debts === rd, debts === rd ? debts || 'none' : `contract ${debts || 'none'} · replay ${rd || 'none'}`)
    push(`circle ${view.circle.id} savings-only flag`, view.circle.savings_only === r.savingsOnly, String(view.circle.savings_only))
  }

  const expectedDids = [...new Set(proposals.flatMap((p) => p.proposal.members.map((m) => m.did)))]
  const sameDids = canon(accounts.map((a) => a.did)) === canon(expectedDids)
  push('ME ID ledgers', sameDids, sameDids ? `${expectedDids.length} ME IDs, each once` : `expected ${expectedDids.join(', ')}; the node returned ${accounts.map((a) => a.did).join(', ')}`)
  const cap = BigInt(inputs.pinned.config.borrow_cap)
  for (const a of accounts) {
    const used = state.used.get(a.did) ?? 0n
    const claim = state.claimable.get(a.did) ?? 0n
    const active = [...(state.active.get(a.did) ?? [])].sort((x, y) => x - y)
    const ok =
      BigInt(a.used) === used &&
      BigInt(a.claimable) === claim &&
      a.blocked === state.blocked.has(a.did) &&
      BigInt(a.cap) === cap &&
      BigInt(a.available) === (cap > used ? cap - used : 0n) &&
      canon(a.active_circles) === canon(active)
    push(
      `ME ID ${a.did} ledger`,
      ok,
      `used ${a.used} (replay ${used}) · available ${a.available} of cap ${a.cap} · claimable ${a.claimable} (replay ${claim}) · ${a.blocked ? 'blocked' : 'not blocked'}${a.blocked !== state.blocked.has(a.did) ? ' (replay differs)' : ''} · active circles ${a.active_circles.join(', ') || 'none'}`,
    )
  }

  let saved = 0n
  let pending = 0n
  for (const c of state.circles.values()) {
    pending += c.pending
    for (const s of c.seats) saved += s.saved
  }
  const claimable = [...state.claimable.values()].reduce((s, v) => s + v, 0n)
  const total = custodyOf(state)
  const parts = BigInt(custody.saved) === saved && BigInt(custody.pending) === pending && BigInt(custody.claimable) === claimable && BigInt(custody.total) === total
  push('contract books vs replay', parts, `saved ${custody.saved} (replay ${saved}) · pending ${custody.pending} (replay ${pending}) · claimable ${custody.claimable} (replay ${claimable}) · total ${custody.total} (replay ${total}) umec`)
  const surplus = bank > total ? bank - total : 0n
  const bankOk = custody.bank !== undefined && BigInt(custody.bank) === bank && BigInt(custody.surplus ?? '0') === surplus && bank >= total
  push('bank balance vs contract books', bankOk, `bank ${bank} umec; the contract reports bank ${custody.bank ?? 'missing'} and surplus ${custody.surplus ?? 'missing'}${surplus > 0n ? `; ${surplus} arrived outside any Eranos action` : ''}`)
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
