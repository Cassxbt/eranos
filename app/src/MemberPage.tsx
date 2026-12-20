import { useCallback, useEffect, useState } from 'react'
import { ChainUnavailable, explorerTx, latestBlock, shortHash, smart, txByHash, units } from './chain'
import { nameOf } from './history'
import { connect, execute, hasKeplr } from './keplr'
import { actionsFor, positionOf, withdrawAction, type Action, type Position } from './position'
import { Ring } from './Ring'
import type { AccountView, CircleView, IdentityView, ProposalView } from './types'
import demo from './demo-members.json'

interface Loaded {
  identity: IdentityView
  account: AccountView
  circles: CircleView[]
  blocked: Set<string>
  now: number
}

async function load(address: string): Promise<Loaded> {
  const identity = await smart<IdentityView>({ identity: { address } })
  const account = await smart<AccountView>({ account: { did: identity.did } })
  const circles: CircleView[] = []
  const members = new Set<string>()
  for (let id = 1; id < 50; id++) {
    let p: ProposalView
    try {
      p = await smart<ProposalView>({ proposal: { id } })
    } catch (e) {
      if (e instanceof ChainUnavailable) throw e
      break
    }
    if (!p.proposal.locked || !p.proposal.members.some((m) => m.did === identity.did)) continue
    circles.push(await smart<CircleView>({ circle: { id } }))
    p.proposal.members.forEach((m) => members.add(m.did))
  }
  const accounts = await Promise.all([...members].map((did) => smart<AccountView>({ account: { did } })))
  const block = await latestBlock()
  return {
    identity,
    account,
    circles,
    blocked: new Set(accounts.filter((a) => a.blocked).map((a) => a.did)),
    now: Math.floor(Date.parse(block.time) / 1000),
  }
}

/** One plain sentence per circle, computed from the member's position. */
function summary(view: CircleView, p: Position): string {
  const names = (pred: (d: CircleView['debts'][number]) => boolean, side: 'debtor' | 'creditor') =>
    view.debts
      .filter(pred)
      .map((d) => `${units(d.amount)} ${side === 'creditor' ? 'to' : 'from'} ${nameOf(view.circle.seats[side === 'creditor' ? d.creditor : d.debtor].did)}${d.overdue ? ' (overdue)' : ''}`)
  const parts: string[] = []
  if (p.drawn > 0n) parts.push(`You received ${units(p.drawn)} early.`)
  const owe = names((d) => d.debtor === p.seat, 'creditor')
  if (owe.length) parts.push(`You owe ${owe.join(', ')}.`)
  const owed = names((d) => d.creditor === p.seat, 'debtor')
  if (owed.length) parts.push(`You are owed ${owed.join(', ')}.`)
  if (p.exited) parts.push('You took back your unadvanced savings when the circle stopped.')
  else if (p.retained > 0n) parts.push(`${units(p.retained)} of your savings is held for you and was never advanced to anyone.`)
  if (!parts.length) parts.push(p.seat < view.circle.round ? 'Your turn has been paid.' : 'Nothing has moved for you yet.')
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

type Phase = { phase: 'idle' | 'signing' | 'pending' | 'done' | 'failed'; text?: string; hash?: string }

function SignatureCard({ action, signer, onDone }: { action: Action; signer: string | null; onDone: () => void }) {
  const [state, setState] = useState<Phase>({ phase: 'idle' })
  const sign = async () => {
    setState({ phase: 'signing' })
    try {
      const b = await execute(action.msg, action.funds, action.gas)
      if (b.code !== 0) return setState({ phase: 'failed', text: b.rawLog, hash: b.txhash })
      setState({ phase: 'pending', hash: b.txhash })
      for (let i = 0; i < 30; i++) {
        await new Promise((r) => setTimeout(r, 2500))
        try {
          const tx = await txByHash(b.txhash)
          if (tx.code !== 0) return setState({ phase: 'failed', text: tx.raw_log, hash: b.txhash })
          setState({ phase: 'done', hash: b.txhash })
          return onDone()
        } catch {
          /* not yet included */
        }
      }
      setState({ phase: 'failed', text: 'Not included after 75 s. Check the transaction before signing again.', hash: b.txhash })
    } catch (e) {
      setState({ phase: 'failed', text: (e as Error).message })
    }
  }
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
      </ul>
      <details>
        <summary className="micro">Exact message</summary>
        <pre>{JSON.stringify({ msg: action.msg, funds: `${action.funds} umec`, gas_limit: action.gas.toString() }, null, 2)}</pre>
      </details>
      <footer>
        {signer ? (
          <button className="button button-brass" onClick={sign} disabled={state.phase === 'signing' || state.phase === 'pending'}>
            {state.phase === 'signing' ? 'Waiting for Keplr…' : state.phase === 'pending' ? 'Waiting for the block…' : 'Sign with Keplr'}
          </button>
        ) : (
          <span className="dim small">Connect the wallet for this ME ID to sign.</span>
        )}
        {state.hash && (
          <a href={explorerTx(state.hash)} target="_blank" rel="noreferrer" className="mono small">
            {shortHash(state.hash)}
          </a>
        )}
        {state.phase === 'done' && <span className="tag tag-mint">Included</span>}
        {state.phase === 'failed' && <span className="warn small">Refused: {state.text}</span>}
      </footer>
    </article>
  )
}

function CircleBlock({ view, data, signer, refresh }: { view: CircleView; data: Loaded; signer: string | null; refresh: () => void }) {
  const p = positionOf(view, data.identity.did)!
  const c = view.circle
  const actions = actionsFor(view, data.identity.did, data.now, nameOf)
  const status = view.finished ? 'Finished' : c.savings_only ? 'Savings only' : `Turn ${c.round + 1} of ${c.seats.length}`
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
          <span className={`tag ${c.savings_only ? 'tag-coral' : view.finished ? '' : 'tag-mint'}`}>{status}</span>
        </div>
        <p className="summary">{summary(view, p)}</p>
        {c.savings_only && <p className="notice">A member missed a repayment. No new advances happen here; members still waiting may take back their own savings.</p>}
        <div className="stats">
          <Stat label="You saved" value={units(p.deposited)} note={`${p.deposited / BigInt(c.contribution)} × ${units(c.contribution)}`} />
          <Stat label="Held for you" value={units(p.retained)} note="never advanced" />
          <Stat label="Owed to you" value={units(p.owedToYou)} note={p.owedToYouOverdue > 0n ? `${units(p.owedToYouOverdue)} overdue` : `at most ${units(p.maxFundingRisk)} by your limit`} tone={p.owedToYouOverdue > 0n ? 'coral' : undefined} />
          <Stat label="You owe" value={units(p.youOwe)} note={p.youOweOverdue > 0n ? `${units(p.youOweOverdue)} overdue` : `early payout agreed: ${units(p.advance)}`} tone={p.youOweOverdue > 0n ? 'coral' : undefined} />
        </div>
        {p.maxFundingRisk > 0n && p.advance === 0n && (
          <p className="dim small">
            Your limit lets up to {units(p.maxFundingRisk)} of your savings be advanced to earlier members, with no early payout for you. That is the
            price of helping the group; zero was always an option.
          </p>
        )}
        {actions.length > 0 ? (
          <div className="sigs">
            {actions.map((a) => (
              <SignatureCard key={a.title} action={a} signer={signer} onDone={refresh} />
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
  const [signer, setSigner] = useState<string | null>(null)
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const refresh = useCallback(() => {
    setLoading(true)
    setError(null)
    load(address)
      .then(setData)
      .catch((e) => {
        setData(null)
        setError(
          e instanceof ChainUnavailable
            ? `${e.message}. Nothing is shown as live.`
            : String(e.message).includes('111')
              ? 'This wallet has no ME ID on the testnet. Claim one from the ME faucet, then come back.'
              : (e as Error).message,
        )
      })
      .finally(() => setLoading(false))
  }, [address])

  useEffect(refresh, [refresh])

  const connectWallet = async () => {
    try {
      const key = await connect()
      setSigner(key.bech32Address)
      setAddress(key.bech32Address)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const withdraw = data ? withdrawAction(data.account) : undefined
  const canSign = signer !== null && signer === address
  const current = demo.find((m) => m.address === address)
  const used = data ? BigInt(data.account.used) : 0n
  const cap = data ? BigInt(data.account.cap) : 1n

  return (
    <div className="page">
      <section className="page-head rise">
        <p className="eyebrow">Viewing as</p>
        <div className="viewers" role="radiogroup" aria-label="Member">
          {demo.map((m) => (
            <button key={m.address} role="radio" aria-checked={address === m.address} className={`viewer ${address === m.address ? 'viewer-on' : ''}`} onClick={() => setAddress(m.address)}>
              <span className="viewer-mono" aria-hidden>
                {m.name[0]}
              </span>
              {m.name}
            </button>
          ))}
          <button className="viewer viewer-wallet" onClick={connectWallet} disabled={!hasKeplr()} title={hasKeplr() ? '' : 'Keplr is not installed'}>
            {signer ? `Keplr ${signer.slice(0, 9)}…` : 'Connect Keplr'}
          </button>
        </div>
        <details className="lookup">
          <summary className="micro">Look up any wallet</summary>
          <input value={address} onChange={(e) => setAddress(e.target.value.trim())} spellCheck={false} aria-label="Wallet address" />
        </details>
      </section>

      {loading && !data && <div className="skeleton band-skeleton" aria-label="Reading the contract" />}
      {error && <p className="warn">{error}</p>}

      {data && (
        <>
          <section className={`band rise ${data.account.blocked ? 'band-blocked' : ''}`}>
            <div className="band-id">
              <div className="micro">{current ? `${current.name}'s ME ID` : 'ME ID'}</div>
              <div className="band-did mono">{data.identity.did}</div>
              <div className="dim small">
                <span className={`dot ${data.identity.active ? 'dot-mint' : 'dot-coral'}`} aria-hidden /> {data.identity.active ? 'Active' : 'Inactive'} · KYC level{' '}
                {data.identity.kyc_level} · {data.identity.address === address ? 'controlled by this wallet' : 'controlled by another wallet'}
              </div>
            </div>
            <div className="band-cap">
              <div className="micro">Borrowing across every circle</div>
              <div className="band-cap-row">
                <span className="stat-value mono">
                  {units(used)}
                  <span className="dim"> / {units(cap)}</span>
                </span>
                {data.account.blocked && <span className="tag tag-coral">Blocked after a missed repayment</span>}
              </div>
              <div className="meter-track wide" aria-hidden>
                <span className="meter-fill" style={{ width: `${Number((used * 100n) / cap)}%` }} />
              </div>
            </div>
            <div className="band-claim">
              <Stat label="Ready to withdraw" value={units(data.account.claimable)} tone={BigInt(data.account.claimable) > 0n ? 'brass' : undefined} />
            </div>
          </section>
          {withdraw && <SignatureCard action={withdraw} signer={canSign ? signer : null} onDone={refresh} />}
          {data.circles.length === 0 && <p className="dim">This ME ID is not in any circle yet.</p>}
          {data.circles.map((v) => (
            <CircleBlock key={v.circle.id} view={v} data={data} signer={canSign ? signer : null} refresh={refresh} />
          ))}
          <p className="dim small units-note">One unit is 100,000 umec, which is 0.001 test MEC. Every figure is read live from the Eranos contract.</p>
        </>
      )}
    </div>
  )
}
