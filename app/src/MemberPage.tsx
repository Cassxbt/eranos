import { useEffect, useRef, useState } from 'react'
import { ChainUnavailable, DEPLOYMENT, NETWORK, everyProposal, canon, contractEvents, contractHistory, latestBlock, nodeTx, shortHash, smart, units, type TxResponse } from './chain'
import { nameOf } from './history'
import { describe, freeze, obligation, type Intent } from './intent'
import { SIGNING, activeAccount, connect, hasKeplr, onAccountChange } from './keplr'
import { parseUnits } from './money'
import { PendingPanel } from './PendingPanel'
import { onPendingChange, readPending } from './pending'
import { actionsFor, plural, positionOf, verb, when, withdrawAction, withheldBecause, type Action, type Position } from './position'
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
  /** Each settlement's event by `circle:round`, or undefined when the history could not be read. */
  settlements?: Map<string, Record<string, string>>
  now: number
  height: number
}

const ADDRESS = /^me1[02-9ac-hj-np-z]{38}$/

function settlementsOf({ txs }: { txs: TxResponse[] }): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>()
  for (const tx of txs) for (const a of contractEvents(tx, DEPLOYMENT.contract)) if (a.action === 'resolve') out.set(`${a.circle}:${a.round}`, a)
  return out
}

async function load(address: string): Promise<Loaded> {
  const identity = await smart<IdentityView>({ identity: { address } })
  const [account, proposals, block, settlements] = await Promise.all([
    smart<AccountView>({ account: { did: identity.did } }),
    everyProposal(),
    latestBlock(),
    contractHistory().then(settlementsOf, () => undefined),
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
    settlements,
    now: Math.floor(Date.parse(block.time) / 1000),
    height: block.height,
  }
}

/** Only a confirmed missing-DID answer means "no ME ID". Anything else is the provider, and says so. */
function lookupError(e: unknown): string {
  if (e instanceof ChainUnavailable) return `${e.message}. Nothing is shown, and this says nothing about the wallet.`
  if (/codespace: did, code: 111/.test(String((e as Error)?.message))) return 'This wallet has no ME ID on ME Hub testnet. Claim one from the ME faucet, then look it up again.'
  return 'The node could not answer this lookup just now. That is a provider error, not a missing ME ID.'
}

/** One plain account of the member's position in a circle, computed from contract state and the settlement events. */
function summary(view: CircleView, p: Position, data: Loaded): string {
  const c = view.circle
  const seatName = (seat: number) => nameOf(c.seats[seat].did)
  const debtList = (mine: (d: CircleView['debts'][number]) => boolean, other: 'debtor' | 'creditor') =>
    view.debts.filter(mine).map((d) => `${units(d.amount)} ${other === 'creditor' ? 'to' : 'from'} ${seatName(d[other])}${d.overdue ? ' (overdue)' : ''}`)
  const parts: string[] = []
  const settled = view.finished || p.seat < c.round
  if (settled && p.advance > 0n && p.drawn === 0n) {
    const event = data.settlements?.get(`${c.id}:${p.seat}`)
    const why = event?.draw_refused
      ? withheldBecause(event.draw_refused, seatName)
      : data.settlements
        ? 'of a reason the settlement record does not state'
        : 'of a reason that could not be read just now'
    parts.push(`Your turn settled. Your agreed ${units(p.advance)}-unit advance was withheld because ${why}, so no advance was paid to you.`)
  } else if (p.drawn > 0n) {
    parts.push(`You were advanced ${plural(p.drawn)} early.`)
  } else if (settled) {
    parts.push('Your turn settled with no advance agreed.')
  }
  const owe = debtList((d) => d.debtor === p.seat, 'creditor')
  if (owe.length) parts.push(`You owe ${owe.join(', ')}.`)
  const owed = debtList((d) => d.creditor === p.seat, 'debtor')
  if (owed.length) parts.push(`You are owed ${owed.join(', ')}.`)
  if (!view.finished && data.now > c.cutoff) {
    const late = view.debts.filter((d) => !d.overdue && d.creditor === c.round && !c.seats[d.debtor].repaid)
    parts.push(
      late.length
        ? `Turn ${c.round + 1} closed at ${when(c.cutoff)} with ${late.map((d) => `${seatName(d.debtor)}'s ${units(d.amount)}`).join(', ')} unpaid. It is recorded as a missed repayment only when someone settles the turn.`
        : `Turn ${c.round + 1} closed at ${when(c.cutoff)} and is waiting for anyone to settle it.`,
    )
  }
  if (p.exited) parts.push('You left after the circle stopped. Your savings that were never advanced were credited to you in the contract; a withdrawal sends them to your wallet.')
  else if (p.retained > 0n) parts.push(`${plural(p.retained)} of your savings ${verb(p.retained)} in the contract and ${p.retained === 100_000n ? 'was' : 'were'} never advanced to anyone.`)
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

type Note = { tone: 'info' | 'warn'; text: string; hash?: string }

interface Card {
  did: string
  owner: string
  wallet: string | null
  controller: boolean
  onDone: () => void
  /** A message that must outlive the card, which a refresh may replace. */
  onNotice: (text: string) => void
}

/**
 * One action. Review freezes it into an intent: the amount can no longer change, and what is shown is
 * what the signer encodes. The card is keyed by member, wallet and message, so a change to any of them
 * unmounts it and its unfinished work is dropped. Before the prompt the chain is re-read and this exact
 * action must still be on offer.
 */
function SignatureCard({ action, did, owner, wallet, controller, inFlight, recheck, onDone, onNotice }: Card & { action: Action; inFlight: boolean; recheck: () => Promise<Action[]> }) {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const [amount, setAmount] = useState(action.outstanding !== undefined ? units(action.outstanding) : '')
  const [intent, setIntent] = useState<Intent | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<Note | null>(null)
  const parsed = action.outstanding !== undefined ? parseUnits(amount, action.outstanding) : null
  const funds = parsed ? (parsed.ok ? parsed.umec : null) : action.funds
  const onBehalf = !!wallet && !controller
  const allowed = SIGNING && !!wallet && (controller || action.anyone)
  const title = onBehalf && action.anyone ? `${action.title} · on ${owner}'s behalf` : action.title
  const why = !SIGNING
    ? 'Read-only build: signing is switched off. This is exactly what the wallet would be asked to sign.'
    : !wallet
      ? 'Connect the wallet that controls this ME ID to sign.'
      : 'Only the wallet that controls this ME ID can do this.'

  const review = () => {
    if (funds === null) return
    setIntent(freeze(action, wallet ?? '', did, funds, onBehalf))
    setNote(null)
  }

  const sign = async () => {
    if (!__SIGNING__ || !intent || !allowed || busy || inFlight) return
    const current = () => alive.current
    setBusy(true)
    setNote(null)
    try {
      const fresh = await recheck()
      if (!current()) return
      const offered = fresh.some((a) => canon(a.msg) === canon(intent.msg) && (a.outstanding === undefined ? a.funds === intent.funds : intent.funds <= a.outstanding))
      if (!offered) {
        setIntent(null)
        onNotice(`“${action.title}” changed on chain since you reviewed it. Nothing was signed; review the updated action below.`)
        onDone()
        return
      }
      const signer = await import('./signer')
      try {
        const hash = await signer.send(intent, current)
        if (current()) setNote({ tone: 'info', text: 'Sent. It is tracked above until its receipt confirms the reviewed effect.', hash })
      } catch (e) {
        if (!current()) return
        const text = (e as Error).message
        if (e instanceof signer.Unknown) setNote({ tone: 'warn', text: `${text} It is tracked above by its expected hash; do not send it again until that is checked.`, hash: e.hash })
        else setNote({ tone: 'warn', text })
      }
    } catch (e) {
      if (current()) setNote({ tone: 'warn', text: `Could not re-read the chain (${(e as Error).message}). Nothing was signed.` })
    } finally {
      if (alive.current) setBusy(false)
    }
  }

  return (
    <article className={`sig sig-${action.kind}`}>
      <header>
        <span className="micro">{intent ? 'Review' : action.anyone && !controller ? 'Anyone may do this' : 'Action'}</span>
        <h4>{title}</h4>
      </header>
      {!intent ? (
        <>
          <ul>
            {action.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          {action.outstanding !== undefined && (
            <div className="pay-amount">
              <label>
                <span className="micro">Pay now, in units</span>
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} aria-invalid={parsed ? !parsed.ok : undefined} spellCheck={false} />
              </label>
              <button className="ghost" onClick={() => setAmount(units(action.outstanding!))}>
                Pay exact balance
              </button>
              <span className={parsed?.ok ? 'dim small' : 'warn small'} role="status">
                {parsed?.ok ? `${parsed.umec.toLocaleString('en-US')} umec · ${plural(action.outstanding - parsed.umec)} would still be owed` : parsed?.error}
              </span>
            </div>
          )}
          <footer>
            <button className="button button-line" onClick={review} disabled={funds === null}>
              Review
            </button>
          </footer>
        </>
      ) : (
        <>
          <dl className="review">
            <dt>Network</dt>
            <dd className="mono">{intent.chainId}</dd>
            <dt>Contract</dt>
            <dd className="mono wrap">{intent.contract}</dd>
            <dt>Signer and payer</dt>
            <dd className="mono wrap">
              {intent.payer || 'the wallet that controls this ME ID'}
              {intent.onBehalf ? ` · acting for ${owner}` : ''}
            </dd>
            <dt>For ME ID</dt>
            <dd className="mono">{intent.did}</dd>
            <dt>Amount attached</dt>
            <dd>{intent.funds > 0n ? `${plural(intent.funds)} · ${intent.funds.toLocaleString('en-US')} umec` : 'none'}</dd>
            {intent.outstanding !== undefined && (
              <>
                <dt>Still owed afterwards</dt>
                <dd>{plural(intent.outstanding - intent.funds)}</dd>
              </>
            )}
            <dt>Network fee</dt>
            <dd>up to {intent.fee.toLocaleString('en-US')} umec, paid by the signer, also if the contract refuses it</dd>
          </dl>
          <ul>
            {intent.lines.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
          <details>
            <summary className="micro">Exact request</summary>
            <pre>{describe(intent)}</pre>
          </details>
          <footer>
            {allowed ? (
              <button className="button button-brass" onClick={sign} disabled={busy || inFlight}>
                {busy ? 'Waiting for Keplr…' : 'Sign with Keplr'}
              </button>
            ) : (
              <span className="dim small">{why}</span>
            )}
            <button className="ghost" onClick={() => (setIntent(null), setNote(null))} disabled={busy}>
              Edit
            </button>
          </footer>
        </>
      )}
      {inFlight && <p className="warn small">A transaction for this is already in flight from this wallet. Check it above before sending again.</p>}
      {note && (
        <p className={note.tone === 'warn' ? 'warn small' : 'dim small'} role="status">
          {note.text}{' '}
          {note.hash && (
            <a className="mono" href={nodeTx(note.hash)} target="_blank" rel="noreferrer">
              {shortHash(note.hash)}
            </a>
          )}
        </p>
      )}
    </article>
  )
}

function CircleBlock({
  view,
  data,
  card,
  stale,
  recheck,
  inFlight,
}: {
  view: CircleView
  data: Loaded
  card: Card
  stale: boolean
  recheck: () => Promise<Loaded>
  inFlight: (a: Action) => boolean
}) {
  const p = positionOf(view, data.identity.did)!
  const c = view.circle
  const actions = stale ? [] : actionsFor(view, data.identity.did, data.now, nameOf)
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
        <p className="summary">{summary(view, p, data)}</p>
        {c.savings_only && !view.finished && (
          <p className="notice">A member missed a repayment. No new advances happen here; members still waiting may exit and have their own savings credited back.</p>
        )}
        <div className="stats">
          <Stat label="You saved" value={units(p.deposited)} note={`${p.deposited / BigInt(c.contribution)} × ${units(c.contribution)}`} />
          <Stat label="In the contract for you" value={units(p.retained)} note="saved, never advanced" />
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
            Your limit lets up to {plural(p.maxFundingRisk)} of your savings be advanced to earlier members, with no early payout for you. Zero was always an
            option.
          </p>
        )}
        {actions.length > 0 ? (
          <div className="sigs">
            {actions.map((a) => (
              <SignatureCard key={`${data.address}|${card.wallet}|${canon(a.msg)}`} action={a} recheck={freshActions} inFlight={inFlight(a)} {...card} />
            ))}
          </div>
        ) : stale ? (
          <p className="dim small">Actions are hidden until the contract can be read again.</p>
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
  // A read is applied only if its address is still selected; on failure the last good read stays visible without its actions.
  const [snap, setSnap] = useState<{ address: string; data?: Loaded; error?: string } | null>(null)
  const [walletError, setWalletError] = useState<string | null>(null)
  const [pending, setPending] = useState(readPending)
  const [notice, setNotice] = useState<{ address: string; text: string } | null>(null)
  const refresh = () => setVersion((v) => v + 1)
  const malformed = !ADDRESS.test(address)

  useEffect(() => {
    if (malformed) return
    let current = true
    load(address).then(
      (data) => current && setSnap({ address, data }),
      (e) => current && setSnap((prev) => ({ address, data: prev?.address === address ? prev.data : undefined, error: lookupError(e) })),
    )
    return () => {
      current = false
    }
  }, [address, version, malformed])

  useEffect(() => onPendingChange(() => setPending(readPending())), [])
  useEffect(() => onAccountChange(async () => setWallet(await activeAccount())), [])

  // Re-read when the member comes back to the tab, so a passed cutoff never leaves an old action on screen.
  useEffect(() => {
    const back = () => document.visibilityState === 'visible' && setVersion((v) => v + 1)
    window.addEventListener('focus', back)
    document.addEventListener('visibilitychange', back)
    return () => {
      window.removeEventListener('focus', back)
      document.removeEventListener('visibilitychange', back)
    }
  }, [])

  const shown = snap && snap.address === address && !malformed ? snap : null
  const view = shown?.data ?? null
  const stale = !!shown?.error

  // Re-read one second after the next cutoff, when repayments close and settlement opens.
  useEffect(() => {
    if (!view) return
    const next = Math.min(...view.circles.filter((c) => !c.finished && c.circle.cutoff >= view.now).map((c) => c.circle.cutoff))
    if (!Number.isFinite(next)) return
    const id = setTimeout(() => setVersion((v) => v + 1), Math.min((next - view.now + 1) * 1000, 2 ** 31 - 1))
    return () => clearTimeout(id)
  }, [view])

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

  const error = walletError ?? (malformed ? 'That is not an ME Hub wallet address. It starts with me1 and has 41 characters.' : (shown?.error ?? null))
  const controller = !!view && !!wallet && wallet === view.identity.address && wallet === address
  const recheck = () => load(address)
  const withdraw = view && !stale ? withdrawAction(view.account) : undefined
  const member = demo.find((m) => m.address === address)
  const owner = member?.name ?? `ME ID …${view?.identity.did.slice(-4) ?? ''}`
  const used = view ? BigInt(view.account.used) : 0n
  const cap = view ? BigInt(view.account.cap) : 1n
  const inFlight = (a: Action) => !!wallet && pending.some((r) => r.obligation === obligation(NETWORK.chainId, DEPLOYMENT.contract, wallet, a.msg))
  const card: Card = { did: view?.identity.did ?? '', owner, wallet, controller, onDone: refresh, onNotice: (text) => setNotice({ address, text }) }

  return (
    <div className="page">
      <section className="page-head rise">
        <h1 className="sr-only">Member console</h1>
        <fieldset className="viewers">
          <legend className="eyebrow">Viewing as</legend>
          {demo.map((m) => (
            <label key={m.address} className={`viewer ${address === m.address ? 'viewer-on' : ''}`}>
              <input type="radio" name="member" checked={address === m.address} onChange={() => setAddress(m.address)} />
              <span className="viewer-mono" aria-hidden>
                {m.name[0]}
              </span>
              {m.name}
            </label>
          ))}
          {SIGNING && (
            <button className="viewer viewer-wallet" onClick={connectWallet} disabled={!hasKeplr()} title={hasKeplr() ? '' : 'Keplr is not installed'}>
              {wallet ? `Keplr ${wallet.slice(0, 9)}…` : 'Connect Keplr'}
            </button>
          )}
        </fieldset>
        <details className="lookup">
          <summary className="micro">Look up any wallet</summary>
          <input value={address} onChange={(e) => setAddress(e.target.value.trim())} spellCheck={false} aria-label="Wallet address" />
        </details>
        <p className="dim small">
          {SIGNING
            ? wallet
              ? `Signing as ${shortHash(wallet)}. ${controller ? 'This wallet controls the ME ID shown.' : 'This wallet does not control the ME ID shown, so only actions anyone may take can be signed, as payments on its behalf.'}`
              : 'Not signing: connect Keplr to sign as the wallet that controls an ME ID.'
            : 'Read-only build: viewing grants no signing authority and no wallet is ever contacted.'}
          {view && ` Read at block ${view.height.toLocaleString()}, chain time ${when(view.now)}.`}
        </p>
        {SIGNING && wallet && (
          <p className="small wallet-address">
            <span className="micro">Connected wallet</span> <span className="mono wrap">{wallet}</span>{' '}
            <button className="ghost" onClick={() => navigator.clipboard.writeText(wallet)}>
              Copy
            </button>
          </p>
        )}
      </section>

      {SIGNING && wallet && <PendingPanel payer={wallet} onSettled={refresh} />}
      {notice && notice.address === address && (
        <p className="warn" role="status">
          {notice.text}{' '}
          <button className="ghost" onClick={() => setNotice(null)}>
            Dismiss
          </button>
        </p>
      )}

      {!shown && !malformed && !walletError && <div className="skeleton band-skeleton" aria-label="Reading the contract" />}
      {error && (
        <p className="warn" role="alert">
          {error}
          {stale && view ? ` The figures below are from block ${view.height.toLocaleString()}; actions stay hidden until a fresh read.` : ''}{' '}
          {stale && (
            <button className="ghost" onClick={refresh}>
              Try again
            </button>
          )}
        </p>
      )}

      {view && (
        <>
          <section className={`band rise ${view.account.blocked ? 'band-blocked' : ''}`}>
            <div className="band-id">
              <div className="micro">{member ? `${member.name}'s ME ID` : 'ME ID'}</div>
              <div className="band-did mono">{view.identity.did}</div>
              <div className="dim small">
                <span className={`dot ${view.identity.active ? 'dot-mint' : 'dot-coral'}`} aria-hidden /> {view.identity.active ? 'Active' : 'Inactive'} · KYC level{' '}
                {view.identity.kyc_level} · {view.identity.address === address ? 'controlled by this wallet' : 'now controlled by another wallet'}
              </div>
            </div>
            <div className="band-cap">
              <div className="micro">Borrowing on this Eranos contract</div>
              <div className="band-cap-row">
                <span className="stat-value mono">
                  {units(used)}
                  <span className="dim"> / {units(cap)}</span>
                </span>
                {view.account.blocked && <span className="tag tag-coral">Blocked from new borrowing after a missed repayment</span>}
              </div>
              <div className="meter-track wide" aria-hidden>
                <span className="meter-fill" style={{ width: `${Number((used * 100n) / cap)}%` }} />
              </div>
            </div>
            <div className="band-claim">
              <Stat label="Credited, ready to withdraw" value={units(view.account.claimable)} tone={BigInt(view.account.claimable) > 0n ? 'brass' : undefined} />
            </div>
          </section>
          {withdraw && (
            <SignatureCard
              key={`${address}|${wallet}|withdraw|${view.account.claimable}`}
              action={withdraw}
              inFlight={inFlight(withdraw)}
              recheck={async () => {
                const d = await recheck()
                const w = withdrawAction(d.account)
                return w && d.account.claimable === view.account.claimable ? [w] : []
              }}
              {...card}
            />
          )}
          {view.circles.length === 0 && <p className="dim">This ME ID is not in any circle yet.</p>}
          {view.circles.map((v) => (
            <CircleBlock key={`${address}-${v.circle.id}`} view={v} data={view} card={card} stale={stale} recheck={recheck} inFlight={inFlight} />
          ))}
          <p className="dim small units-note">
            One unit is 100,000 umec, which is 0.001 test MEC. Every figure is read from the Eranos contract; amounts exclude network fees, which the signer of
            each transaction pays.
          </p>
        </>
      )}
    </div>
  )
}
