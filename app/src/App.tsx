import { useEffect, useState } from 'react'
import { DEPLOYMENT, NETWORK, latestBlock } from './chain'
import { MemberPage } from './MemberPage'
import { ProofPage } from './ProofPage'

function useRoute(): string {
  const [route, setRoute] = useState(() => window.location.hash.replace('#', '') || '/')
  useEffect(() => {
    const onChange = () => setRoute(window.location.hash.replace('#', '') || '/')
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])
  return route
}

function NetworkBadge() {
  const [block, setBlock] = useState<{ height: number } | null>(null)
  const [down, setDown] = useState(false)
  useEffect(() => {
    let live = true
    const tick = () =>
      latestBlock()
        .then((b) => live && (setBlock(b), setDown(false)))
        .catch(() => live && setDown(true))
    tick()
    const id = setInterval(tick, 10_000)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [])
  return (
    <span className={`badge ${down ? 'badge-bad' : ''}`} title={DEPLOYMENT.contract}>
      <span className="dot" aria-hidden />
      {NETWORK.chainName} · {NETWORK.chainId} · {down ? 'node unreachable' : block ? `block ${block.height.toLocaleString()}` : 'connecting'}
    </span>
  )
}

export default function App() {
  const route = useRoute()
  const proof = route.startsWith('/proof')
  return (
    <div className="shell">
      <header className="top">
        <a href="#/" className="wordmark">
          Eranos
        </a>
        <nav>
          <a href="#/" aria-current={!proof ? 'page' : undefined}>
            Member
          </a>
          <a href="#/proof" aria-current={proof ? 'page' : undefined}>
            Proof
          </a>
        </nav>
        <NetworkBadge />
      </header>
      <main>{proof ? <ProofPage /> : <MemberPage />}</main>
      <footer className="foot">
        Savings circles where each member decides how much of their savings others may receive early, and one ME ID
        ledger caps borrowing across every circle. Test network only; not audited.
      </footer>
    </div>
  )
}
