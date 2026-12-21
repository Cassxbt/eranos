import { useEffect, useState } from 'react'
import { DEPLOYMENT, NETWORK, latestBlock } from './chain'
import { Judges } from './Judges'
import { REHEARSAL, SIGNING } from './keplr'
import { FormationPage } from './Formation'
import { MemberPage } from './MemberPage'
import { Overview } from './Overview'
import { ProofPage } from './ProofPage'
import { DECISION } from './recording'

function useRoute(): string {
  const read = () => window.location.hash.replace(/^#/, '') || '/'
  const [route, setRoute] = useState(read)
  useEffect(() => {
    const onChange = () => {
      setRoute(read())
      window.scrollTo({ top: 0 })
    }
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

/** The node's latest block, as a source label. Nothing is called live before a header has been read. */
function NodeStatus() {
  const [state, setState] = useState<{ height?: number; down?: boolean }>({})
  useEffect(() => {
    let live = true
    const tick = () =>
      latestBlock().then(
        (b) => live && setState({ height: b.chainId === NETWORK.chainId ? b.height : undefined, down: b.chainId !== NETWORK.chainId }),
        () => live && setState((s) => ({ ...s, down: true })),
      )
    tick()
    const id = setInterval(tick, 10_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [])
  return (
    <span className="node-status" role="status">
      <span className={`node-dot ${state.down ? 'node-dot-down' : state.height ? 'node-dot-up' : ''}`} aria-hidden />
      {state.down ? 'ME Hub node unreachable' : state.height ? `ME Hub testnet · block ${state.height.toLocaleString()}` : 'Connecting to ME Hub testnet…'}
    </span>
  )
}

function Wordmark() {
  return (
    <svg width="47" height="32" viewBox="0 0 54 36" aria-hidden="true">
      <g stroke="#e9c686" fill="none" strokeWidth="1.2">
        <circle cx="17" cy="18" r="15" />
        <circle cx="37" cy="18" r="15" />
        <path d="M27 7Q37 18 27 29Q17 18 27 7Z M5 18H49M10 10H25M10 26H25" />
      </g>
    </svg>
  )
}

const NAV: [string, string][] = [
  ['/limit', 'Try a limit'],
  ['/form', 'Form a circle'],
  ['/app', 'Member app'],
  ['/proof', 'Proof'],
  ['/judges', 'For judges'],
]

export default function App() {
  const route = useRoute()
  const page = route.startsWith('/app') ? 'app' : route.startsWith('/form') ? 'form' : route.startsWith('/proof') ? 'proof' : route.startsWith('/judges') ? 'judges' : 'overview'
  return (
    <div className="shell">
      <a className="skip" href="#main" onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}>
        Skip to content
      </a>
      <header className="site-head">
        <a href="#/" className="brand" aria-label="Eranos home">
          <Wordmark />
          Eranos
        </a>
        <span className="mini hide-md">
          {REHEARSAL ? 'Rehearsal instance on ME Hub testnet · local signing build' : `Recorded on ME Hub testnet / ${DECISION.date} · ${SIGNING ? 'local signing build' : 'read-only'}`}
        </span>
        <nav aria-label="Main">
          {NAV.map(([path, label]) => (
            <a key={path} href={`#${path}`} className={path === '/limit' ? 'nav-limit' : undefined} aria-current={route.startsWith(path) ? 'page' : undefined}>
              {label}
            </a>
          ))}
        </nav>
      </header>
      <main id="main" tabIndex={-1}>
        {page === 'overview' && (
          <Overview focus={route.startsWith('/limit') ? 'limit' : route.startsWith('/receipts') ? 'receipts' : route.startsWith('/wallet') ? 'wallet' : undefined} />
        )}
        {page === 'app' && <MemberPage />}
        {page === 'form' && <FormationPage />}
        {page === 'proof' && <ProofPage />}
        {page === 'judges' && <Judges />}
      </main>
      <footer className="colophon">
        <span>
          Eranos / Built by XI LABS for Meta Earth Hackathon 2026: HARBOR · A pilot on ME Hub testnet, not audited and not for real savings ·{' '}
          {SIGNING ? 'Local signing build' : 'Read-only build: no wallet is ever contacted'}
        </span>
        <span className="mono">
          <NodeStatus /> · code {DEPLOYMENT.codeId} · times in UTC ·{' '}
          fonts under the SIL Open Font License:{' '}
          <a href="/fonts/instrumentserif-OFL.txt" target="_blank" rel="noreferrer">
            Instrument Serif
          </a>
          ,{' '}
          <a href="/fonts/ibmplexsans-OFL.txt" target="_blank" rel="noreferrer">
            IBM Plex Sans
          </a>
          ,{' '}
          <a href="/fonts/ibmplexmono-OFL.txt" target="_blank" rel="noreferrer">
            IBM Plex Mono
          </a>
        </span>
      </footer>
    </div>
  )
}
