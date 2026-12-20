import { useEffect, useState } from 'react'
import { DEPLOYMENT, NETWORK, latestBlock, shortHash } from './chain'
import { SIGNING } from './keplr'
import { Judges } from './Judges'
import { MemberPage } from './MemberPage'
import { Overview } from './Overview'
import { ProofPage } from './ProofPage'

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

function StatusStrip() {
  const [height, setHeight] = useState<number | null>(null)
  const [down, setDown] = useState(false)
  useEffect(() => {
    let live = true
    const tick = () =>
      latestBlock()
        .then((b) => live && (setHeight(b.height), setDown(false)))
        .catch(() => live && setDown(true))
    tick()
    const id = setInterval(tick, 8_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [])
  return (
    <div className={`strip ${down ? 'strip-down' : ''}`} role="status">
      <span className="pulse" aria-hidden />
      <span>
        {down ? 'ME Hub testnet unreachable · nothing below is asserted as live' : height ? 'Reading ME Hub testnet' : 'Connecting to ME Hub testnet…'}
      </span>
      <span className="strip-sep" aria-hidden>
        ·
      </span>
      <span>{SIGNING ? 'Local signing build' : 'Read-only build · signing off'}</span>
      <span className="strip-sep hide-sm" aria-hidden>
        ·
      </span>
      <span className="mono hide-sm">{NETWORK.chainId}</span>
      {height && (
        <>
          <span className="strip-sep" aria-hidden>
            ·
          </span>
          <span className="mono">block {height.toLocaleString()}</span>
        </>
      )}
      <span className="strip-sep hide-sm" aria-hidden>
        ·
      </span>
      <span className="mono hide-sm">contract {shortHash(DEPLOYMENT.contract)}</span>
    </div>
  )
}

const NAV: [string, string][] = [
  ['/', 'Overview'],
  ['/app', 'App'],
  ['/proof', 'Proof'],
  ['/judges', 'For judges'],
]

export default function App() {
  const route = useRoute()
  const page = route.startsWith('/app') ? 'app' : route.startsWith('/proof') ? 'proof' : route.startsWith('/judges') ? 'judges' : 'overview'
  return (
    <>
      <StatusStrip />
      <header className="masthead">
        <a href="#/" className="wordmark" aria-label="Eranos home">
          Eranos<span className="wordmark-greek">ἔρανος</span>
        </a>
        <nav aria-label="Main">
          {NAV.map(([path, label]) => {
            const current = (path === '/' && page === 'overview') || (path !== '/' && route.startsWith(path))
            return (
              <a key={path} href={`#${path}`} aria-current={current ? 'page' : undefined}>
                {label}
              </a>
            )
          })}
        </nav>
        {page !== 'app' && (
          <a href="#/app" className="button button-brass masthead-cta">
            Open the app
          </a>
        )}
      </header>
      <main>
        {page === 'overview' && <Overview />}
        {page === 'app' && <MemberPage />}
        {page === 'proof' && <ProofPage />}
        {page === 'judges' && <Judges />}
      </main>
      <footer className="colophon">
        <span className="wordmark small">Eranos</span>
        <span>
          Built by XI LABS for Meta Earth Hackathon 2026: HARBOR. A pilot on ME Hub testnet; not audited and not for real savings.
        </span>
      </footer>
    </>
  )
}
