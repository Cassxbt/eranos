import { useCallback, useEffect, useState } from 'react'
import { ChainUnavailable, explorerTx, latestBlock, shortHash, smart, txByHash, units } from './chain'
import { connect, execute, hasKeplr } from './keplr'
import { actionsFor, positionOf, type Action } from './position'
import type { AccountView, CircleView, IdentityView } from './types'
import demo from './demo-members.json'

interface Loaded {
  identity: IdentityView
  account: AccountView
  circles: CircleView[]
  now: number
}

async function load(address: string): Promise<Loaded> {
  const identity = await smart<IdentityView>({ identity: { address } })
  const account = await smart<AccountView>({ account: { did: identity.did } })
  const circles: CircleView[] = []
  for (let id = 1; id < 50; id++) {
    try {
      const view = await smart<CircleView>({ circle: { id } })
      if (view.circle.seats.some((s) => s.did === identity.did)) circles.push(view)
    } catch (e) {
      if (e instanceof ChainUnavailable) throw e
      break
    }
  }
  const block = await latestBlock()
  return { identity, account, circles, now: Math.floor(Date.parse(block.time) / 1000) }
}

function Figure({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="figure">
      <div className="figure-label">{label}</div>
      <div className="figure-value">{value}</div>
      {note && <div className="figure-note">{note}</div>}
    </div>
  )
}

function ActionCard({ action, signer, onDone }: { action: Action; signer: string | null; onDone: () => void }) {
  const [state, setState] = useState<{ phase: 'idle' | 'signing' | 'pending' | 'done' | 'failed'; text?: string; hash?: string }>({
    phase: 'idle',
  })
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
      setState({ phase: 'failed', text: 'Not included after 75 s. Check the hash before retrying.', hash: b.txhash })
    } catch (e) {
      setState({ phase: 'failed', text: (e as Error).message })
    }
  }
  return (
    <article className={`action action-${action.kind}`}>
      <h4>{action.title}</h4>
      <ul className="preview">
        {action.lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <details className="exact">
        <summary>Exact message</summary>
        <pre>{JSON.stringify({ contract: 'eranos', msg: action.msg, funds: `${action.funds} umec`, gas_limit: action.gas.toString() }, null, 2)}</pre>
      </details>
      <div className="action-foot">
        {signer ? (
          <button onClick={sign} disabled={state.phase === 'signing' || state.phase === 'pending'}>
            {state.phase === 'signing' ? 'Waiting for Keplr…' : state.phase === 'pending' ? 'Waiting for the block…' : 'Sign with Keplr'}
          </button>
        ) : (
          <span className="muted">Connect the wallet for this ME ID to sign.</span>
        )}
        {state.hash && (
          <a href={explorerTx(state.hash)} target="_blank" rel="noreferrer" className="mono">
            {shortHash(state.hash)}
          </a>
        )}
        {state.phase === 'done' && <span className="ok">Included</span>}
        {state.phase === 'failed' && <span className="bad">Refused: {state.text}</span>}
      </div>
    </article>
  )
}

function CirclePosition({ view, data, signer, refresh }: { view: CircleView; data: Loaded; signer: string | null; refresh: () => void }) {
  const p = positionOf(view, data.identity.did)!
  const c = view.circle
  const actions = actionsFor(view, data.identity.did, data.account, data.now).filter((a) => a.kind !== 'withdraw')
  const status = view.finished ? 'Finished' : c.savings_only ? 'Savings only' : `Round ${c.round + 1} of ${c.seats.length}`
  return (
    <section className="circle">
      <header className="circle-head">
        <h3>
          Circle {c.id} <span className="muted">· seat {p.seat + 1} of {c.seats.length}</span>
        </h3>
        <span className={`chip ${c.savings_only ? 'chip-warn' : view.finished ? '' : 'chip-ok'}`}>
          <span aria-hidden>{c.savings_only ? '■' : view.finished ? '✓' : '●'}</span> {status}
        </span>
      </header>
      {c.savings_only && (
        <p className="notice">A member missed a repayment. No new advances happen in this circle; waiting savers may take back their own savings.</p>
      )}
      <div className="figures">
        <Figure label="You saved" value={`${units(p.deposited)}`} note={`${p.deposited / BigInt(c.contribution)} × ${units(c.contribution)} units`} />
        <Figure label="Held for you" value={units(p.retained)} note="never advanced" />
        <Figure
          label="Owed to you"
          value={units(p.owedToYou)}
          note={p.owedToYouOverdue > 0n ? `${units(p.owedToYouOverdue)} overdue` : `at most ${units(p.maxFundingRisk)} by your limit`}
        />
        <Figure
          label="You owe"
          value={units(p.youOwe)}
          note={p.youOweOverdue > 0n ? `${units(p.youOweOverdue)} overdue` : p.drawn > 0n ? `received ${units(p.drawn)} early` : `early payout agreed: ${units(p.advance)}`}
        />
      </div>
      {p.maxFundingRisk > 0n && p.advance === 0n && (
        <p className="muted small">
          Your limit lets up to {units(p.maxFundingRisk)} units of your savings be advanced to earlier members, and you receive no early payout
          yourself. That is the price of helping the group; you could have chosen zero.
        </p>
      )}
      {actions.length > 0 ? (
        <div className="actions">
          {actions.map((a) => (
            <ActionCard key={a.title} action={a} signer={signer} onDone={refresh} />
          ))}
        </div>
      ) : (
        !view.finished && <p className="muted small">Nothing for you to do this round.</p>
      )}
    </section>
  )
}

export function MemberPage() {
  const [address, setAddress] = useState(demo[0].address)
  const [signer, setSigner] = useState<string | null>(null)
  const [data, setData] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  const refresh = useCallback(() => {
    setLoading(true)
    setError(null)
    load(address)
      .then(setData)
      .catch((e) => {
        setData(null)
        setError(
          e instanceof ChainUnavailable
            ? e.message
            : `No usable ME ID for this wallet on the testnet. ${String(e.message).includes('111') ? 'It has no ME ID yet.' : e.message}`,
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

  const withdraw = data && BigInt(data.account.claimable) > 0n ? actionsFor(data.circles[0] ?? ({} as CircleView), data.identity.did, data.account, data.now).find((a) => a.kind === 'withdraw') : undefined
  const canSign = signer !== null && signer === address

  return (
    <div className="page">
      <section className="intro">
        <h1>What is mine, what is at risk, what I owe.</h1>
        <p className="lede">
          Every figure below is read live from the Eranos contract on ME Hub testnet. Choose a member, or connect the wallet that holds your
          testnet ME ID.
        </p>
        <div className="picker">
          {demo.map((m) => (
            <button key={m.address} className={`pill ${address === m.address ? 'pill-on' : ''}`} onClick={() => setAddress(m.address)}>
              {m.name}
            </button>
          ))}
          <button className="pill pill-wallet" onClick={connectWallet} disabled={!hasKeplr()} title={hasKeplr() ? '' : 'Keplr is not installed'}>
            {signer ? `Wallet ${signer.slice(0, 8)}…` : 'Connect Keplr'}
          </button>
        </div>
        <label className="lookup">
          <span>Wallet address</span>
          <input value={address} onChange={(e) => setAddress(e.target.value.trim())} spellCheck={false} />
        </label>
      </section>

      {loading && <p className="muted">Reading the contract…</p>}
      {error && <p className="bad">{error}</p>}

      {data && (
        <>
          <section className="identity">
            <div>
              <div className="figure-label">ME ID</div>
              <div className="mono big">{data.identity.did}</div>
              <div className="muted small">
                {data.identity.active ? 'Active' : 'Inactive'} · KYC level {data.identity.kyc_level} · controlled by{' '}
                {data.identity.address === address ? 'this wallet' : 'another wallet'}
              </div>
            </div>
            <Figure
              label="Borrowing capacity, all circles"
              value={`${units(data.account.used)} / ${units(data.account.cap)}`}
              note={data.account.blocked ? 'Blocked after a missed repayment' : `${units(data.account.available)} available`}
            />
            <Figure label="Ready to withdraw" value={units(data.account.claimable)} note="units" />
          </section>
          {withdraw && <ActionCard action={withdraw} signer={canSign ? signer : null} onDone={refresh} />}
          {data.circles.length === 0 && <p className="muted">This ME ID is not in any circle yet.</p>}
          {data.circles.map((v) => (
            <CirclePosition key={v.circle.id} view={v} data={data} signer={canSign ? signer : null} refresh={refresh} />
          ))}
        </>
      )}
    </div>
  )
}
