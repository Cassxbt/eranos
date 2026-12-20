import { useEffect, useState } from 'react'
import { ChainUnavailable, allProposals, explorerTx, formatMec, latestBlock, shortHash, smart, txByHash, units, UNIT } from './chain'
import { nameOf } from './history'
import { SIGNING, activeAccount, connect, feeFor, hasKeplr, onAccountChange } from './keplr'
import { actionsFor, plural, positionOf, when, withdrawAction, type Action, type Position } from './position'
import { Ring } from './Ring'
import type { AccountView, CircleView, IdentityView } from './types'
import demo from './demo-members.json'

interface Loaded {
  /** The address this snapshot was loaded for; never render it under another selection. */
  address: string
  identity: IdentityView
  account: AccountView
  circles: CircleView[]
  blocked: Set<string>
  now: number
}

async function load(address: string): Promise<Loaded> {
  const identity = await smart<IdentityView>({ identity: { address } })
  const [account, proposals, block] = await Promise.all([
    smart<AccountView>({ account: { did: identity.did } }),
    allProposals(),
    latestBlock(),
  ])
  const mine = proposals.filter((p) => p.proposal.locked && p.proposal.members.some((m) => m.did === identity.did))
  const circles = await Promise.all(mine.map((p) => smart<CircleView>({ circle: { id: p.proposal.id } })))
  const members = [...new Set(mine.flatMap((p) => p.proposal.members.map((m) => m.did)))]
  const accounts = await Promise.all(members.map((did) => smart<AccountView>({ account: { did } })))
  return {
    address,
    identity,
    account,
    circles,
    blocked: new Set(accounts.filter((a) => a.blocked).map((a) => a.did)),
    now: Math.floor(Date.parse(block.time) / 1000),
  }
}

function lookupError(e: unknown, address: string): string {
  if (e instanceof ChainUnavailable) return `${e.message}. Nothing is shown as live.`
  if (!/^me1[02-9ac-hj-np-z]{38}$/.test(address)) return 'That is not an ME Hub wallet address. It starts with me1 and has 41 characters.'
  const m = String((e as Error).message)
  if (/code: 111|not found|Querier contract error/.test(m)) return 'This wallet has no ME ID on the testnet. Claim one from the ME faucet, then come back.'
  return m
}

/** One plain account of the member's position in a circle, computed from contract state. */
function summary(view: CircleView, p: Position, blocked: Set<string>, now: number): string {
  const c = view.circle
  const me = c.seats[p.seat]
  const debtList = (mine: (d: CircleView['debts'][number]) => boolean, other: 'debtor' | 'creditor') =>
    view.debts
      .filter(mine)
      .map((d) => `${units(d.amount)} ${other === 'creditor' ? 'to' : 'from'} ${nameOf(c.seats[d[other]].did)}${d.overdue ? ' (overdue)' : ''}`)
  const parts: string[] = []
  const settled = view.finished || p.seat < c.round
  if (settled && p.advance > 0n && p.drawn === 0n) {
    const why = blocked.has(me.did)
      ? 'you had an overdue repayment in an Eranos circle'
      : c.savings_only
        ? 'the circle had become savings-only after a missed repayment'
        : 'a member funding it could not be confirmed eligible when the turn settled'
    parts.push(`Your turn settled. Your ${units(p.advance)}-unit advance was withheld because ${why}, so nothing was advanced to you.`)
  } else if (p.drawn > 0n) {
    parts.push(`You received ${plural(p.drawn)} early.`)
  } else if (settled) {
    parts.push('Your turn settled with no advance agreed.')
  }
  const owe = debtList((d) => d.debtor === p.seat, 'creditor')
  if (owe.length) parts.push(`You owe ${owe.join(', ')}.`)
  const owed = debtList((d) => d.creditor === p.seat, 'debtor')
  if (owed.length) parts.push(`You are owed ${owed.join(', ')}.`)
  if (!view.finished && now > c.cutoff) {
    const late = view.debts.filter((d) => !d.overdue && d.creditor === c.round && !c.seats[d.debtor].repaid)
    parts.push(
      late.length
        ? `Turn ${c.round + 1} closed at ${when(c.cutoff)} with ${late.map((d) => `${nameOf(c.seats[d.debtor].did)}'s ${units(d.amount)}`).join(', ')} unpaid; it becomes a missed repayment when anyone settles the turn.`
        : `Turn ${c.round + 1} closed at ${when(c.cutoff)} and is waiting for anyone to settle it.`,
    )
  }
  if (p.exited) parts.push('You left after the circle stopped and took back the savings that were never advanced.')
  else if (p.retained > 0n) parts.push(`${plural(p.retained)} of your savings is held for you and was never advanced to anyone.`)
  if (!parts.length) parts.push('Nothing has moved for you yet.')
  return parts.join(' ')
}

function Stat({ label, value, note, tone }: { label: string; value: string; note?: string; tone?: 'coral' | 'brass' }) {
  return (
    <div className={`stat ${tone ? `stat-${tone}` : ''}`}>
      <div className="micro">{label}</div>
      <div className="stat-value mono">{value}</div>
      {note && <div className="stat-note">{note}</div>}
    </div>
  )
}

type Phase =
  | { phase: 'idle' }
  | { phase: 'signing' }
  | { phase: 'pending'; hash: string }
  | { phase: 'included'; hash: string }
  | { phase: 'failed'; text: string; hash?: string }
  | { phase: 'unknown'; hash: string }

const key = (a: Action) => JSON.stringify(a.msg)

/**
 * A reviewed action. `signer` is set only when the connected wallet is the viewed ME ID's current
 * controller. Before signing, `recheck` reloads chain state; if this exact action is no longer
 * offered, nothing is signed.
 */
function SignatureCard({ action, signer, recheck, onDone }: { action: Action; signer: string | null; recheck: () => Promise<Action[]>; onDone: () => void }) {
  const [state, setState] = useState<Phase>({ phase: 'idle' })
  const [pay, setPay] = useState(action.outstanding ? action.outstanding / UNIT : 0n)
  const funds = action.outstanding ? pay * UNIT : action.funds
  const fee = feeFor(action.gas)

  const poll = async (hash: string) => {
    setState({ phase: 'pending', hash })
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 2500))
      try {
        const tx = await txByHash(hash)
        if (tx.code !== 0) return setState({ phase: 'failed', text: tx.raw_log, hash })
        setState({ phase: 'included', hash })
        return onDone()
      } catch {
        /* not indexed yet */
      }
    }
    setState({ phase: 'unknown', hash })
  }

  const sign = async () => {
    if (!__SIGNING__ || !signer) return
    setState({ phase: 'signing' })
    try {
      const fresh = await recheck()
      if (!fresh.some((a) => key(a) === key(action))) {
        setState({ phase: 'failed', text: 'This action changed on chain since you read it. Nothing was signed; the page has been refreshed.' })
        return onDone()
      }
      const { execute } = await import('./signer')
      const { txhash } = await execute(signer, action.msg, funds, action.gas)
      await poll(txhash)
    } catch (e) {
      setState({ phase: 'failed', text: (e as Error).message })
    }
  }

  const busy = state.phase === 'signing' || state.phase === 'pending' || state.phase === 'unknown'
  return (
    <article className={`sig sig-${action.kind}`}>
      <header>
        <span className="micro">You are about to sign</span>
        <h4>{action.title}</h4>
      </header>
      <ul>
        {action.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
        <li>
          Network fee: up to {fee.toLocaleString('en-US')} umec ({formatMec(fee)}), paid separately from the amount above, including when a transaction is refused.
        </li>
      </ul>
      {action.outstanding !== undefined && (
        <label className="pay-amount">
          <span className="micro">Pay now</span>
          <input
            type="number"
            min={1}
            max={Number(action.outstanding / UNIT)}
            step={1}
            value={pay.toString()}
            onChange={(e) => {
              const v = BigInt(Math.max(1, Math.min(Number(action.outstanding! / UNIT), Math.floor(Number(e.target.value) || 1))))
              setPay(v)
            }}
          />
          <span className="dim small">of {plural(action.outstanding)} · {plural(action.outstanding - funds)} would remain</span>
        </label>
      )}
      <details>
        <summary className="micro">Exact message</summary>
        <pre>
          {JSON.stringify(
            { contract: 'Eranos', msg: action.msg, funds: `${funds} umec`, gas_limit: action.gas.toString(), fee: `${fee} umec`, signer: signer ?? 'connect the wallet for this ME ID' },
            null,
            2,
          )}
        </pre>
      </details>
      <footer>
        {signer ? (
          <button className="button button-brass" onClick={sign} disabled={busy}>
            {state.phase === 'signing' ? 'Waiting for Keplr…' : state.phase === 'pending' ? 'Waiting for the block…' : 'Sign with Keplr'}
          </button>
        ) : (
          <span className="dim small">
            {SIGNING ? 'Read-only. Connect the wallet that controls this ME ID to sign.' : 'Read-only build: signing is switched off. This shows exactly what the controller would sign.'}
          </span>
        )}
        {'hash' in state && state.hash && (
          <a href={explorerTx(state.hash)} target="_blank" rel="noreferrer" className="mono small">
            {shortHash(state.hash)}
          </a>
        )}
        {state.phase === 'included' && <span className="tag tag-mint">Included</span>}
        {state.phase === 'failed' && <span className="warn small">{state.hash ? 'Refused on chain: ' : 'Not sent: '}{state.text}</span>}
        {state.phase === 'unknown' && (
          <span className="warn small">
            Status unknown: not indexed after 75 s. Check this hash before signing again.{' '}
            <button className="ghost" onClick={() => poll(state.hash)}>
              Check again
            </button>
          </span>
        )}
      </footer>
    </article>
  )
}

function CircleBlock({ view, data, signer, recheck, refresh }: { view: CircleView; data: Loaded; signer: string | null; recheck: () => Promise<Loaded>; refresh: () => void }) {
  const p = positionOf(view, data.identity.did)!
  const c = view.circle
  const actions = actionsFor(view, data.identity.did, data.now, nameOf)
  const closed = !view.finished && data.now > c.cutoff
  const status = view.finished ? 'Finished' : c.savings_only ? 'Savings only' : closed ? `Turn ${c.round + 1} closed · awaiting settlement` : `Turn ${c.round + 1} of ${c.seats.length}`
  const freshActions = async () => {
    const d = await recheck()
    const v = d.circles.find((x) => x.circle.id === c.id)
    return v ? actionsFor(v, d.identity.did, d.now, nameOf) : []
  }
  return (
    <section className="circle-block rise">
      <div className="circle-ring">
        <Ring view={view} nameOf={nameOf} focus={data.identity.did} blocked={data.blocked} size={420} />
      </div>
      <div className="circle-detail">
        <div className="circle-title">
          <h2>
            Circle {c.id}
            <span className="dim"> · seat {p.seat + 1} of {c.seats.length}</span>
          </h2>
          <span className={`tag ${c.savings_only ? 'tag-coral' : view.finished ? '' : closed ? 'tag-brass' : 'tag-mint'}`}>{status}</span>
        </div>
        <p className="summary">{summary(view, p, data.blocked, data.now)}</p>
        {c.savings_only && !view.finished && (
          <p className="notice">A member missed a repayment. No new advances happen here; members still waiting may take back their own savings.</p>
        )}
        <div className="stats">
          <Stat label="You saved" value={units(p.deposited)} note={`${p.deposited / BigInt(c.contribution)} × ${units(c.contribution)}`} />
          <Stat label="Held for you" value={units(p.retained)} note="never advanced" />
          <Stat
            label="Owed to you"
            value={units(p.owedToYou)}
            note={p.owedToYouOverdue > 0n ? `${units(p.owedToYouOverdue)} overdue` : `your agreed maximum: ${units(p.maxFundingRisk)}`}
            tone={p.owedToYouOverdue > 0n ? 'coral' : undefined}
          />
          <Stat
            label="You owe"
            value={units(p.youOwe)}
            note={p.youOweOverdue > 0n ? `${units(p.youOweOverdue)} overdue` : `agreed advance: ${units(p.advance)}`}
            tone={p.youOweOverdue > 0n ? 'coral' : undefined}
          />
        </div>
        {p.maxFundingRisk > 0n && p.advance === 0n && (
          <p className="dim small">
            Your limit lets up to {plural(p.maxFundingRisk)} of your savings be advanced to earlier members, with no early payout for you. That is the price
            of helping the group; zero was always an option.
          </p>
        )}
        {actions.length > 0 ? (
          <div className="sigs">
            {actions.map((a) => (
              <SignatureCard key={key(a)} action={a} signer={signer} recheck={freshActions} onDone={refresh} />
            ))}
          </div>
        ) : (
          !view.finished && <p className="dim small">Nothing for you to do this turn.</p>
        )}
      </div>
    </section>
  )
}

export function MemberPage() {
  const [address, setAddress] = useState(demo[0].address)
  const [wallet, setWallet] = useState<string | null>(null)
  const [version, setVersion] = useState(0)
  // Each read is tagged with the address and version it was made for; a late answer for an earlier selection is dropped.
  const [snap, setSnap] = useState<{ address: string; version: number; data?: Loaded; error?: string } | null>(null)
  const [walletError, setWalletError] = useState<string | null>(null)
  const refresh = () => setVersion((v) => v + 1)

  useEffect(() => {
    let current = true
    load(address).then(
      (data) => current && setSnap({ address, version, data }),
      (e) => current && setSnap({ address, version, error: lookupError(e, address) }),
    )
    return () => {
      current = false
    }
  }, [address, version])

  useEffect(
    () =>
      onAccountChange(async () => {
        setWallet(await activeAccount())
      }),
    [],
  )

  const connectWallet = async () => {
    try {
      const key = await connect()
      setWallet(key.bech32Address)
      setAddress(key.bech32Address)
      setWalletError(null)
    } catch (e) {
      setWalletError((e as Error).message)
    }
  }

  const current_ = snap && snap.address === address ? snap : null
  const view = current_?.data ?? null
  const error = walletError ?? current_?.error ?? null
  // Viewing a member grants no signing authority: the connected wallet must be that ME ID's controller.
  const signer = view && wallet && wallet === view.identity.address && wallet === address ? wallet : null
  const recheck = () => load(address)
  const withdraw = view ? withdrawAction(view.account) : undefined
  const current = demo.find((m) => m.address === address)
  const used = view ? BigInt(view.account.used) : 0n
  const cap = view ? BigInt(view.account.cap) : 1n

  return (
    <div className="page">
      <section className="page-head rise">
        <h1 className="sr-only">Member console</h1>
        <p className="eyebrow">Viewing as</p>
        <div className="viewers" role="radiogroup" aria-label="Member">
          {demo.map((m) => (
            <button
              key={m.address}
              role="radio"
              aria-checked={address === m.address}
              className={`viewer ${address === m.address ? 'viewer-on' : ''}`}
              onClick={() => setAddress(m.address)}
            >
              <span className="viewer-mono" aria-hidden>
                {m.name[0]}
              </span>
              {m.name}
            </button>
          ))}
          {SIGNING && (
            <button className="viewer viewer-wallet" onClick={connectWallet} disabled={!hasKeplr()} title={hasKeplr() ? '' : 'Keplr is not installed'}>
              {wallet ? `Keplr ${wallet.slice(0, 9)}…` : 'Connect Keplr'}
            </button>
          )}
        </div>
        <details className="lookup">
          <summary className="micro">Look up any wallet</summary>
          <input value={address} onChange={(e) => setAddress(e.target.value.trim())} spellCheck={false} aria-label="Wallet address" />
        </details>
        {wallet && !signer && view && <p className="dim small">Viewing only. The connected Keplr account does not control this ME ID, so nothing here can be signed with it.</p>}
      </section>

      {!current_ && <div className="skeleton band-skeleton" aria-label="Reading the contract" />}
      {error && <p className="warn">{error}</p>}

      {view && (
        <>
          <section className={`band rise ${view.account.blocked ? 'band-blocked' : ''}`}>
            <div className="band-id">
              <div className="micro">{current ? `${current.name}'s ME ID` : 'ME ID'}</div>
              <div className="band-did mono">{view.identity.did}</div>
              <div className="dim small">
                <span className={`dot ${view.identity.active ? 'dot-mint' : 'dot-coral'}`} aria-hidden /> {view.identity.active ? 'Active' : 'Inactive'} · KYC level{' '}
                {view.identity.kyc_level} · {view.identity.address === address ? 'controlled by this wallet' : 'now controlled by another wallet'}
              </div>
            </div>
            <div className="band-cap">
              <div className="micro">Borrowing across every Eranos circle</div>
              <div className="band-cap-row">
                <span className="stat-value mono">
                  {units(used)}
                  <span className="dim"> / {units(cap)}</span>
                </span>
                {view.account.blocked && <span className="tag tag-coral">Blocked after a missed repayment</span>}
              </div>
              <div className="meter-track wide" aria-hidden>
                <span className="meter-fill" style={{ width: `${Number((used * 100n) / cap)}%` }} />
              </div>
            </div>
            <div className="band-claim">
              <Stat label="Ready to withdraw" value={units(view.account.claimable)} tone={BigInt(view.account.claimable) > 0n ? 'brass' : undefined} />
            </div>
          </section>
          {withdraw && (
            <SignatureCard
              key={key(withdraw) + view.account.claimable}
              action={withdraw}
              signer={signer}
              recheck={async () => {
                const d = await recheck()
                const w = withdrawAction(d.account)
                return w && w.funds === withdraw.funds && d.account.claimable === view.account.claimable ? [w] : []
              }}
              onDone={refresh}
            />
          )}
          {view.circles.length === 0 && <p className="dim">This ME ID is not in any circle yet.</p>}
          {view.circles.map((v) => (
            <CircleBlock key={`${address}-${v.circle.id}`} view={v} data={view} signer={signer} recheck={recheck} refresh={refresh} />
          ))}
          <p className="dim small units-note">
            One unit is 100,000 umec, which is 0.001 test MEC. Every figure is read from the Eranos contract at block time {when(view.now)}; amounts exclude network
            fees.
          </p>
        </>
      )}
    </div>
  )
}
