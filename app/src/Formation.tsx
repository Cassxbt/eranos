/**
 * Forming a circle: draft the terms, see every member's exposure, propose, then let each member open the
 * proposal by number, check the terms digest in their own browser, and approve, revoke or lock. Every
 * action goes through the same frozen review and signer as the member console. In the read-only build
 * the same screens show exactly what each wallet would be asked to sign, and nothing is sent.
 */
import { useEffect, useMemo, useState } from 'react'
import { DEPLOYMENT, NETWORK, UNIT, canon, latestBlock, lookupError, shortHash, smart, units } from './chain'
import { obligation } from './intent'
import { SIGNING, activeAccount, connect, hasKeplr, onAccountChange } from './keplr'
import { SignatureCard } from './MemberPage'
import { parseUnits } from './money'
import { PendingPanel } from './PendingPanel'
import { onPendingChange, readPending } from './pending'
import { lockProblem, proposalActions, quotesProblem, type Readiness } from './formation-actions'
import { plural, when, type Action } from './position'
import type { AccountView, Config, IdentityView, ProposalView } from './types'
import { advancesOf, fundingRiskOf, termsDigest } from './verify'
import demo from './demo-members.json'

const ADDRESS = /^me1[02-9ac-hj-np-z]{38}$/
const MAX_INTERVAL = 2_592_000
const NAME = new Map(demo.map((m) => [m.address, m.name]))

type Lookup = { state: 'reading' } | { state: 'ok'; id: IdentityView } | { state: 'failed'; reason: string }

/** The connected Keplr wallet and its own ME ID, refreshed when the account changes. */
function useWallet() {
  const [wallet, setWallet] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [id, setId] = useState<Lookup | null>(null)
  useEffect(() => onAccountChange(async () => setWallet(await activeAccount())), [])
  useEffect(() => {
    if (!wallet) return
    let live = true
    smart<IdentityView>({ identity: { address: wallet } }).then(
      (v) => live && setId({ state: 'ok', id: v }),
      (e) => live && setId({ state: 'failed', reason: lookupError(e) }),
    )
    return () => {
      live = false
    }
  }, [wallet])
  const link = async () => {
    try {
      setWallet((await connect()).bech32Address)
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const own = wallet && id?.state === 'ok' && id.id.address === wallet ? id.id : null
  return { wallet, own, ownLookup: wallet ? id : null, error, link }
}

function usePending(): ReturnType<typeof readPending> {
  const [pending, setPending] = useState(readPending)
  useEffect(() => onPendingChange(() => setPending(readPending())), [])
  return pending
}

/** Limits and contributions in display units, parsed exactly; a limit may be zero. */
function parseLimit(text: string, max: bigint): { ok: true; umec: bigint } | { ok: false; error: string } {
  return /^(0+\.?0*|\.0+)$/.test(text.trim()) ? { ok: true, umec: 0n } : parseUnits(text, max)
}

export function FormationPage() {
  const w = useWallet()
  const pending = usePending()
  // undefined while reading, null when the node could not answer: no terms are checked against guessed settings.
  const [config, setConfig] = useState<Config | null | undefined>(undefined)
  const [settled, setSettled] = useState(0)
  useEffect(() => {
    smart<Config>({ config: {} }).then(setConfig, () => setConfig(null))
  }, [])
  const inFlight = (a: Action) => !!w.wallet && pending.some((r) => r.obligation === obligation(NETWORK.chainId, DEPLOYMENT.contract, w.wallet!, a.msg))

  return (
    <div className="page formation">
      <section className="page-head rise">
        <p className="kicker">Form a circle · {SIGNING ? 'local signing build' : 'practice: nothing is signed or sent'}</p>
        <h1>
          Agree first.
          <br />
          <em>Then lock.</em>
        </h1>
        <p className="intro">
          A circle starts as a proposal. Every member, the proposer included, approves the exact terms from their own wallet. Anyone may then lock it, and only then does the
          contract reserve each advance against every member's cap. Terms never change after proposing: new terms are a new proposal.
        </p>
        {SIGNING && (
          <p className="small">
            {w.wallet ? (
              <>
                <span className="micro">Connected wallet</span> <span className="mono wrap">{w.wallet}</span> ·{' '}
                {w.own ? `ME ID ${w.own.did}, ${w.own.active ? 'active' : 'inactive'}, KYC level ${w.own.kyc_level}` : w.ownLookup?.state === 'failed' ? w.ownLookup.reason : 'reading its ME ID…'}
              </>
            ) : (
              <button className="button button-line" onClick={w.link} disabled={!hasKeplr()}>
                Connect Keplr
              </button>
            )}
            {w.error && <span className="warn"> {w.error}</span>}
          </p>
        )}
      </section>
      {SIGNING && w.wallet && <PendingPanel payer={w.wallet} onSettled={() => setSettled((n) => n + 1)} />}
      {config === null && <p className="warn">The contract's settings could not be read just now, so no terms can be checked. Reload to try again.</p>}
      <Draft wallet={w.wallet} own={w.own} config={config} inFlight={inFlight} />
      <OpenProposal wallet={w.wallet} own={w.own} config={config} inFlight={inFlight} settled={settled} />
    </div>
  )
}

interface Props {
  wallet: string | null
  own: IdentityView | null
  config: Config | null | undefined
  inFlight: (a: Action) => boolean
}

function Draft({ wallet, own, config, inFlight }: Props) {
  const [members, setMembers] = useState('')
  const [limits, setLimits] = useState<string[]>([])
  const [contribution, setContribution] = useState('10')
  const [interval, setInterval] = useState('150')
  const [lookups, setLookups] = useState<Record<string, Lookup>>({})

  const addresses = members
    .split(/[\s,]+/)
    .map((a) => a.trim())
    .filter(Boolean)
  const key = addresses.join(',')
  useEffect(() => {
    let live = true
    const wanted = key ? key.split(',').filter((a) => ADDRESS.test(a)) : []
    for (const a of wanted) {
      smart<IdentityView>({ identity: { address: a } }).then(
        (id) => live && setLookups((l) => ({ ...l, [a]: { state: 'ok', id } })),
        (e) => live && setLookups((l) => ({ ...l, [a]: { state: 'failed', reason: lookupError(e) } })),
      )
    }
    return () => {
      live = false
    }
  }, [key])

  const c = parseUnits(contribution, 1_000_000n * UNIT)
  const cap = c.ok ? c.umec / 5n : 0n
  const parsedLimits = addresses.map((_, i) => parseLimit(limits[i] ?? '0', cap))
  const secs = Number(interval)
  const minInterval = config?.min_interval_secs ?? 30
  const values = parsedLimits.map((p) => (p.ok ? p.umec : 0n))
  const advance = advancesOf(values)
  const risk = fundingRiskOf(values)

  const problems: string[] = []
  const maxSeats = config?.max_seats ?? 15
  if (addresses.length < 3 || addresses.length > maxSeats) problems.push(`A circle needs 3 to ${maxSeats} members, in payout order.`)
  addresses.forEach((a, i) => {
    if (!ADDRESS.test(a)) problems.push(`Seat ${i + 1} is not an ME Hub address.`)
  })
  if (new Set(addresses).size !== addresses.length) problems.push('The same wallet is listed twice.')
  const ids = addresses.map((a) => lookups[a])
  ids.forEach((l, i) => {
    if (!ADDRESS.test(addresses[i])) return
    if (!l || l.state === 'reading') problems.push(`Seat ${i + 1}: reading its ME ID…`)
    else if (l.state === 'failed') problems.push(`Seat ${i + 1}: ${l.reason}`)
    else if (!l.id.active || l.id.address !== addresses[i]) problems.push(`Seat ${i + 1}: its ME ID is not active for this wallet.`)
    else if (config && l.id.kyc_level < config.min_kyc_level) problems.push(`Seat ${i + 1}: KYC level ${l.id.kyc_level}, below the ${config.min_kyc_level} this deployment requires.`)
  })
  const dids = ids.map((l) => (l?.state === 'ok' ? l.id.did : '')).filter(Boolean)
  if (new Set(dids).size !== dids.length) problems.push('Two seats hold the same ME ID: one person, one seat.')
  if (!c.ok) problems.push(`Contribution: ${c.error.replace('still owed', 'allowed')}`)
  parsedLimits.forEach((p, i) => {
    if (!p.ok) problems.push(`Seat ${i + 1} limit: ${p.error.replace('still owed', 'allowed (20% of the contribution)')}`)
  })
  if (!Number.isInteger(secs) || secs < minInterval || secs > MAX_INTERVAL) problems.push(`Each turn lasts ${minInterval} to ${MAX_INTERVAL.toLocaleString()} seconds.`)
  if (addresses.length >= 3 && advance.every((a) => a === 0n)) problems.push('At least two members need a nonzero limit, or no advance is possible: the contract refuses a circle without one.')
  if (!config) problems.push(config === null ? 'The contract settings could not be read.' : 'Reading the contract settings…')
  if (SIGNING && wallet && !addresses.includes(wallet)) problems.push('The proposer must be one of the members: add your connected wallet to a seat.')

  const msg = { propose: { members: addresses, limits: values.map(String), contribution: c.ok ? c.umec.toString() : '0', interval_secs: secs } }
  const action: Action = {
    kind: 'propose',
    title: `Propose a ${addresses.length}-member circle of ${c.ok ? plural(c.umec) : '?'} a turn`,
    msg,
    funds: 0n,
    gas: 600_000n,
    lines: [
      'Creates a proposal with these members, in this order, and these limits. Nobody has approved it yet, the proposer included.',
      'Nothing is reserved or paid now. Each member approves the exact terms from their own wallet; anyone may lock it once all have, within one hour.',
      'The contract checks every member\'s active ME ID and KYC level again when it is proposed and when it locks.',
    ],
    anyone: false,
  }
  const recheck = async (): Promise<Action[]> => {
    const fresh = await Promise.all(addresses.map((a) => smart<IdentityView>({ identity: { address: a } })))
    return fresh.every((id, i) => id.active && id.address === addresses[i] && (!config || id.kyc_level >= config.min_kyc_level)) ? [action] : []
  }

  const example = () => {
    const ben = demo.find((m) => m.name === 'Ben')!.address
    const chi = demo.find((m) => m.name === 'Chi')!.address
    setContribution('10')
    if (SIGNING && wallet) {
      setMembers([ben, wallet, chi].join('\n'))
      setLimits(['2', '0', '2'])
      setInterval('300')
    } else {
      setMembers(demo.map((m) => m.address).join('\n'))
      setLimits(['2', '2', '2', '2', '0'])
      setInterval('150')
    }
  }

  return (
    <section className="block formation-draft">
      <p className="kicker">1 · Start a circle</p>
      <h2>
        Who, in what order, <em>and how much each may advance.</em>
      </h2>
      <div className="draft-grid">
        <label>
          <span className="micro">Members, in payout order (one ME Hub address per line)</span>
          <textarea rows={5} value={members} onChange={(e) => setMembers(e.target.value)} spellCheck={false} placeholder="me1…" />
        </label>
        <div className="draft-terms">
          <label>
            <span className="micro">Each member saves, per turn (units)</span>
            <input inputMode="decimal" value={contribution} onChange={(e) => setContribution(e.target.value)} />
          </label>
          <label>
            <span className="micro">Each turn lasts (seconds)</span>
            <input inputMode="numeric" value={interval} onChange={(e) => setInterval(e.target.value)} />
          </label>
          <button className="ghost" onClick={example}>
            {SIGNING && wallet ? 'Example: three seats, you in the middle' : 'Example: the recorded five members'}
          </button>
          <p className="dim small">One unit is {UNIT.toLocaleString('en-US')} umec. A limit runs from 0 to 20% of the contribution{c.ok ? `, here 0 to ${units(cap)}` : ''}.</p>
        </div>
      </div>
      {addresses.length > 0 && (
        <table className="quote">
          <thead>
            <tr>
              <th>Seat</th>
              <th>Member</th>
              <th>ME ID</th>
              <th>Limit (units)</th>
              <th>Most received early</th>
              <th>Most left unpaid to them</th>
            </tr>
          </thead>
          <tbody>
            {addresses.map((a, i) => {
              const l = lookups[a]
              return (
                <tr key={`${a}-${i}`}>
                  <td>{i + 1}</td>
                  <td className="mono">
                    {NAME.get(a) ?? (a === wallet ? 'you' : shortHash(a))}
                  </td>
                  <td className="mono small">{!ADDRESS.test(a) ? 'not an address' : !l || l.state === 'reading' ? 'reading…' : l.state === 'failed' ? 'none' : `${l.id.did}${l.id.active ? '' : ' (inactive)'}`}</td>
                  <td>
                    <input
                      className="limit-input"
                      inputMode="decimal"
                      aria-label={`Seat ${i + 1} limit`}
                      value={limits[i] ?? '0'}
                      onChange={(e) => setLimits((ls) => Object.assign([...ls], { [i]: e.target.value }))}
                    />
                  </td>
                  <td>{plural(advance[i])}</td>
                  <td>{plural(risk[i])}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      )}
      <p className="dim small">
        Between two members the advance is the smaller of their two limits. An advance is paid only if every member funding it saved that turn, nobody involved is overdue and
        their ME IDs are active. Network fees are separate and paid by whoever signs.
      </p>
      {problems.length > 0 && addresses.length > 0 && (
        <ul className="warn small problems">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      {problems.length === 0 && (
        <SignatureCard
          key={`${wallet}|${canon(msg)}`}
          action={action}
          did={own?.did ?? ''}
          owner="you"
          wallet={wallet}
          controller={!!own}
          inFlight={inFlight(action)}
          recheck={recheck}
          onDone={() => undefined}
          onNotice={() => undefined}
        />
      )}
    </section>
  )
}

type Read = { view: ProposalView; digest: string; now: number; ready: Readiness }
type Loaded = Read | { error: string }

/** The proposal, its digest recomputed here, the chain time, and every member's current identity and account. */
async function readProposal(id: number, config: Config): Promise<Read> {
  const [view, head] = await Promise.all([smart<ProposalView>({ proposal: { id } }), latestBlock()])
  if (view.proposal?.id !== id || !Array.isArray(view.proposal.members) || !Array.isArray(view.seats)) throw new Error(`malformed proposal ${id}`)
  const digest = await termsDigest(NETWORK.chainId, DEPLOYMENT.contract, view.proposal, config.denom)
  const settle = <T,>(r: PromiseSettledResult<T>) => (r.status === 'fulfilled' ? r.value : undefined)
  const [identities, accounts] = await Promise.all([
    Promise.allSettled(view.proposal.members.map((m) => smart<IdentityView>({ identity: { address: m.address } }))),
    Promise.allSettled(view.proposal.members.map((m) => smart<AccountView>({ account: { did: m.did } }))),
  ])
  return { view, digest, now: Math.floor(Date.parse(head.time) / 1000), ready: { identities: identities.map(settle), accounts: accounts.map(settle) } }
}

function OpenProposal({ wallet, own, config, inFlight, settled }: Props & { settled: number }) {
  const [input, setInput] = useState('')
  const [round, setRound] = useState(0)
  const [loaded, setLoaded] = useState<{ id: number; data: Loaded } | null>(null)
  const id = /^[1-9]\d{0,6}$/.test(input.trim()) ? Number(input.trim()) : null

  useEffect(() => {
    if (id === null || !config) return
    let live = true
    readProposal(id, config)
      .then((data) => live && setLoaded({ id, data }))
      .catch((e) => live && setLoaded({ id, data: { error: /not found/.test(String((e as Error)?.message)) ? `There is no proposal ${id} on this contract.` : lookupError(e) } }))
    return () => {
      live = false
    }
  }, [id, round, config, settled])

  const data = loaded && loaded.id === id ? loaded.data : null
  const actions = useMemo(() => (data && 'view' in data && config ? proposalActions(data.view, data.digest, data.now, own, config, data.ready) : []), [data, own, config])
  const recheck = async (): Promise<Action[]> => {
    if (id === null || !config) return []
    const fresh = await readProposal(id, config)
    setRound((r) => r + 1)
    return proposalActions(fresh.view, fresh.digest, fresh.now, own, config, fresh.ready)
  }

  return (
    <section className="block formation-open">
      <p className="kicker">2 · Open a proposal</p>
      <h2>
        Check the terms yourself, <em>then approve.</em>
      </h2>
      <label className="proposal-id">
        <span className="micro">Proposal number</span>
        <input inputMode="numeric" value={input} onChange={(e) => setInput(e.target.value)} placeholder="e.g. 2" />
      </label>
      {!SIGNING && <p className="dim small">The recorded run has proposals 1, 2 and 3. Proposal 2 is the one that could not lock: Ada's 6 in use plus 6 more would have passed her cap.</p>}
      {id !== null && !data && <p className="dim small">Reading proposal {id}…</p>}
      {data && 'error' in data && <p className="warn small">{data.error}</p>}
      {data && 'view' in data && <ProposalCard data={data} wallet={wallet} config={config ?? null} />}
      {data && 'view' in data && (
        <div className="sigs">
          {actions.map((a) => (
            <SignatureCard
              key={`${wallet}|${canon(a.msg)}`}
              action={a}
              did={own?.did ?? ''}
              owner="you"
              wallet={wallet}
              controller={a.anyone || !!own}
              inFlight={inFlight(a)}
              recheck={recheck}
              onDone={() => setRound((r) => r + 1)}
              onNotice={() => undefined}
            />
          ))}
        </div>
      )}
    </section>
  )
}

function ProposalCard({ data, wallet, config }: { data: Read; wallet: string | null; config: Config | null }) {
  const p = data.view.proposal
  const expired = data.now > p.expires
  const approved = p.approvals.filter(Boolean).length
  const quotes = quotesProblem(data.view)
  const held = !p.locked && !expired && approved === p.members.length && config ? lockProblem(data.view, config, data.ready) : null
  const status = p.locked ? `Locked as Circle ${p.id}. Open the member app to see it.` : expired ? `Expired at ${when(p.expires)}: it can no longer be approved or locked.` : `Open until ${when(p.expires)}.`
  return (
    <div className="proposal">
      <p>
        <strong>Proposal {p.id}</strong> · {approved} of {p.members.length} approved · {status}
      </p>
      <p className={data.digest === p.digest ? 'small' : 'warn small'}>
        Terms digest recomputed in your browser: <span className="mono">{data.digest.slice(0, 16)}…</span> {data.digest === p.digest ? 'matches the stored proposal.' : `differs from the stored ${p.digest.slice(0, 16)}…; do not approve.`}
      </p>
      <p className="small">
        Each member saves {plural(p.contribution)} a turn; each turn lasts {p.interval_secs} seconds; proposed by <span className="mono">{NAME.get(p.proposer) ?? shortHash(p.proposer)}</span>.
      </p>
      {quotes && <p className="warn small">Not shown as agreed: {quotes}. Do not approve.</p>}
      {held && <p className="warn small">Every member has approved, but the contract would refuse to lock it now. {held}.</p>}
      <table className="quote">
        <thead>
          <tr>
            <th>Seat</th>
            <th>Member</th>
            <th>ME ID</th>
            <th>Limit</th>
            <th>Most received early</th>
            <th>Most left unpaid to them</th>
            <th>Approved</th>
          </tr>
        </thead>
        <tbody>
          {data.view.seats.map((s, i) => (
            <tr key={s.did} className={s.address === wallet ? 'me' : undefined}>
              <td>{i + 1}</td>
              <td className="mono">{NAME.get(s.address) ?? (s.address === wallet ? 'you' : shortHash(s.address))}</td>
              <td className="mono small">{s.did}</td>
              <td>{units(s.limit)}</td>
              <td>{plural(s.advance)}</td>
              <td>{plural(s.max_funding_risk)}</td>
              <td>{s.approved ? 'yes' : 'not yet'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
