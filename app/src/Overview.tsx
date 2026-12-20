import { useEffect, useMemo, useState } from 'react'
import { buildStory, circleViewOf, loadChain, nameOf, type Chain } from './history'
import { Ring } from './Ring'
import { StoryPlayer } from './StoryPlayer'

const MECHANISM = [
  ['You choose your limit', 'From nothing to a fifth of each contribution. Between any two members, the smaller limit applies, so nobody risks more than they agreed to.'],
  ['Advances are exact', 'An early payout happens only if every member funding it saved that turn. One missing deposit cancels the whole advance. Nobody is substituted in.'],
  ['One miss stops new advances', 'The first missed repayment turns the circle savings-only. Members still waiting can take back every unit that was never advanced.'],
  ['A default follows the person', 'One ledger keyed to ME ID, not wallet, caps each person across every circle and blocks a defaulter everywhere, whichever wallet they use.'],
]

export function Overview() {
  const [chain, setChain] = useState<Chain | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    loadChain()
      .then(setChain)
      .catch((e) => setError((e as Error).message))
  }, [])
  const steps = useMemo(() => (chain ? buildStory(chain) : []), [chain])
  const now = steps.at(-1)
  const live = now ? circleViewOf(now.state, 1) : undefined

  return (
    <>
      <section className="hero">
        <div className="hero-copy rise">
          <p className="eyebrow">Savings circles on ME Network</p>
          <h1>
            Someone in every circle stops paying. Now you know <em>exactly</em> what it costs you.
          </h1>
          <p className="lede">
            In a savings circle, early recipients are paid with the savings of members still waiting. Eranos lets each member choose how much of their
            savings can be used that way, records every unit to the person who owes it, and caps each ME ID across every circle.
          </p>
          <div className="hero-actions">
            <a href="#/app" className="button button-brass">
              Open the app
            </a>
            <a href="#/proof" className="button button-line">
              Verify it on chain
            </a>
          </div>
        </div>
        <div className="hero-ring rise rise-2">
          {live && now ? (
            <>
              <Ring view={live} nameOf={nameOf} blocked={now.state.blocked} size={460} />
              <div className="legend">
                <span className="micro">Circle 1, live on chain now</span>
                <span>
                  <i className="lg lg-gold" /> owed back on a later turn
                </span>
                <span>
                  <i className="lg lg-coral" /> overdue
                </span>
                <span>
                  <i className="lg lg-shield" /> chose to advance nothing
                </span>
              </div>
            </>
          ) : (
            <div className="skeleton ring-skeleton" aria-label="Reading the chain" />
          )}
        </div>
      </section>
      <ul className="facts rise rise-3">
        <li>
          <strong>2</strong> refusals recorded on the public testnet
        </li>
        <li>
          <strong>41</strong> contract tests and <strong>2,000</strong> random histories
        </li>
        <li>
          <strong>0</strong> admin keys: nobody can move members' money
        </li>
      </ul>

      <section className="section" aria-labelledby="story">
        <div className="section-head">
          <p className="eyebrow" id="story">
            The real story, replayed from chain
          </p>
          <p className="section-note">
            Five testnet ME IDs, two circles, every step a real transaction. Eli chose to advance nothing. Ada will miss a repayment. Press any chapter.
          </p>
        </div>
        {error && <p className="warn">Could not read ME Hub: {error}. Nothing is shown as live.</p>}
        {!chain && !error && <div className="skeleton stage-skeleton" aria-label="Reading the chain" />}
        {chain && <StoryPlayer steps={steps} />}
      </section>

      <section className="section mechanism" aria-labelledby="how">
        <p className="eyebrow" id="how">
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
      </section>

      <section className="section why">
        <div>
          <p className="eyebrow">Why it needs ME ID</p>
          <h2>
            Replace the ME ID with a wallet address and <em>every</em> guarantee above breaks.
          </h2>
        </div>
        <div className="why-list">
          <p>A defaulter would return with a fresh wallet and a fresh cap.</p>
          <p>One person could take two seats in the same circle.</p>
          <p>A wallet that lost control of the ME ID would keep acting for it.</p>
          <p className="dim">
            The contract reads ME Hub's identity module directly, inside every lock, draw and withdrawal, and requires the ID's current wallet to be
            the signer.
          </p>
        </div>
      </section>
    </>
  )
}
