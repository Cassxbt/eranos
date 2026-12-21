import { useEffect, useMemo, useState } from 'react'
import { Choose } from './Choose'
import { Decision } from './Decision'
import { onRecheck } from './chain'
import { buildStory, loadChain, type Chain } from './history'
import { IdentityMove } from './IdentityMove'
import { DECISION, RUN } from './recording'
import { Receipts } from './Receipts'
import { StoryPlayer } from './StoryPlayer'

const MECHANISM = [
  ['You choose your limit', 'From nothing to a fifth of each contribution. Between any two members the smaller limit applies, so nobody lends more than they agreed to.'],
  ['Advances are exact', 'An early payout happens only if every member funding it saved that turn, nobody involved is overdue and their ME IDs are active. Otherwise it is withheld; nobody is substituted in.'],
  ['One miss stops new advances', 'The first missed repayment turns the circle savings-only. Members still waiting can exit and are credited every unit that was never advanced.'],
  ['The record follows the ME ID', 'One ledger keyed to ME ID, not wallet, caps each person across every circle on this Eranos contract and blocks a defaulter from new borrowing there, whichever wallet they use.'],
]

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
const scrollTo = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' })

/** Sections a direct link can open on: #/limit, #/receipts and #/wallet. */
const SECTIONS = { limit: 'choose', receipts: 'receipts', wallet: 'wallet-move' } as const

export function Overview({ focus }: { focus?: keyof typeof SECTIONS }) {
  const [chain, setChain] = useState<Chain | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => onRecheck(() => setRound((r) => r + 1)), [])
  useEffect(() => {
    let live = true
    loadChain().then(
      (c) => live && setChain(c),
      (e) => live && setError((e as Error).message),
    )
    return () => {
      live = false
    }
  }, [round])
  useEffect(() => {
    if (focus) scrollTo(SECTIONS[focus])
  }, [focus])
  const steps = useMemo(() => (chain ? buildStory(chain) : []), [chain])
  const pivot = steps.findIndex((s) => s.hash === DECISION.withheld.txhash)

  return (
    <>
      <Decision onTryLimit={() => scrollTo('choose')} />
      <Choose />
      <Receipts />
      <IdentityMove />

      <section className="story-section" aria-labelledby="story-title" id="story">
        <div className="section-head">
          <p className="kicker" id="story-title">
            The whole recorded run, replayed from chain
          </p>
          <p className="small">
            Five testnet ME IDs, two circles, {RUN.executions} executions of which {RUN.failed} were refused on chain. Every step below is read from the public node and replayed with the
            contract's rules. Press any chapter.
          </p>
        </div>
        {error && <p className="warn">Could not read ME Hub: {error}. The recorded opening above still stands; nothing here is shown as live.</p>}
        {!chain && !error && <div className="skeleton stage-skeleton" aria-label="Reading the chain" />}
        {chain && <StoryPlayer steps={steps} start={pivot >= 0 ? pivot : undefined} />}
      </section>

      <section className="mechanism" aria-labelledby="how">
        <p className="kicker" id="how">
          How it works
        </p>
        <ol className="mech">
          {MECHANISM.map(([title, body], k) => (
            <li key={title}>
              <span className="mech-n mono">0{k + 1}</span>
              <h3>{title}</h3>
              <p>{body}</p>
            </li>
          ))}
        </ol>
        <p className="small">
          <a className="text-link" href="#/proof">
            Recompute all of it on the Proof page
          </a>{' '}
          ·{' '}
          <a className="text-link" href="#/judges">
            The judging path
          </a>
        </p>
      </section>
    </>
  )
}
