import { useEffect, useMemo, useState } from 'react'
import { units } from './chain'
import { Choose } from './Choose'
import { buildStory, circleViewOf, loadChain, nameOf, type Chain, type Step } from './history'
import { Ring } from './Ring'
import { StoryPlayer } from './StoryPlayer'
import type { RecordedStep } from './verify'
import evidence from './evidence.json'

const MECHANISM = [
  ['You choose your limit', 'From nothing to a fifth of each contribution. Between any two members, the smaller limit applies, so nobody risks more than they agreed to.'],
  ['Advances are exact', 'An early payout happens only if every member funding it saved that turn. One missing deposit cancels the whole advance. Nobody is substituted in.'],
  ['One miss stops new advances', 'The first missed repayment turns the circle savings-only. Members still waiting can take back every unit that was never advanced.'],
  ['A default follows the person', 'One ledger keyed to ME ID, not wallet, caps each person across every circle and blocks a defaulter everywhere, whichever wallet they use.'],
]

/** Circle 3's settlement that withheld Ada's advance, pinned from the recording. */
export const WITHHELD = (evidence as unknown as RecordedStep[]).find((e) => /overdue/.test(e.wasm.draw_refused ?? ''))!.txhash

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const utc = (seconds: number) => new Date(seconds * 1000).toISOString().slice(11, 19)

/**
 * The decisive moment, found in the chain history rather than scripted: one circle withholds an
 * advance because its recipient is overdue in another circle that has not yet recorded the miss.
 */
function TwoCircles({ chain, steps }: { chain: Chain; steps: Step[] }) {
  const withheld = chain.txs.find((t) => 'resolve' in t.msg && /overdue/.test(t.attrs.draw_refused ?? ''))
  const missed = chain.txs.find((t) => 'resolve' in t.msg && t.attrs.missed && withheld && t.height >= withheld.height)
  const end = steps.at(-1)
  if (!withheld || !missed || !end) return null
  const y = withheld.msg.resolve.circle as number
  const x = missed.msg.resolve.circle as number
  const before = steps.find((s) => s.hash === withheld.hash)?.state.circles.get(x)
  const xView = circleViewOf(end.state, x)
  const yView = circleViewOf(end.state, y)
  if (!before || !xView || !yView) return null
  const borrower = nameOf(withheld.attrs.payee_did)
  const firstDraw = chain.txs.find((t) => 'resolve' in t.msg && t.msg.resolve.circle === x && BigInt(t.attrs.drawn ?? '0') > 0n)
  const overdue = xView.debts.filter((d) => d.overdue).reduce((s, d) => s + BigInt(d.amount), 0n)
  const reserved = yView.circle.seats[Number(withheld.attrs.payee)].advance
  return (
    <div className="two-circles">
      <p className="micro">One ME ID, two circles, read from chain</p>
      <div className="two-rings">
        <figure>
          <Ring view={xView} nameOf={nameOf} blocked={end.state.blocked} size={230} compact />
          <figcaption>
            <span className="micro">Circle {x}</span>
            <strong className="mono">{units(firstDraw?.attrs.drawn ?? '0')}</strong> advanced to {borrower}
            <span className="warn">{units(overdue)} still overdue</span>
          </figcaption>
        </figure>
        <figure>
          <Ring view={yView} nameOf={nameOf} blocked={end.state.blocked} size={230} compact />
          <figcaption>
            <span className="micro">Circle {y}</span>
            <strong className="mono">{units(reserved)}</strong> reserved for {borrower}
            <span className="warn">{units(withheld.attrs.drawn)} released</span>
          </figcaption>
        </figure>
      </div>
      <ol className="moments">
        <li>
          <span className="mono">{utc(before.cutoff)}</span> Circle {x}'s deadline passes. {borrower} has not repaid.
        </li>
        <li className="moment-key">
          <span className="mono">{utc(withheld.time)}</span> Circle {y} settles first and withholds {borrower}'s {units(reserved)}.
        </li>
        <li>
          <span className="mono">{utc(missed.time)}</span> Circle {x} records the miss, {missed.time - withheld.time} s later.
        </li>
      </ol>
      <p className="dim small">Times are UTC block times. The shared ledger knew before the first circle had settled.</p>
    </div>
  )
}

export function Overview() {
  const [chain, setChain] = useState<Chain | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    loadChain()
      .then(setChain)
      .catch((e) => setError((e as Error).message))
  }, [])
  const steps = useMemo(() => (chain ? buildStory(chain) : []), [chain])
  // A click before the history arrives is remembered and applied once it loads, so it never lands on the first step.
  const [asked, setAsked] = useState(0)
  const focus = useMemo(() => {
    const index = steps.findIndex((s) => s.hash === WITHHELD)
    return asked && index >= 0 ? { index, at: asked } : undefined
  }, [asked, steps])
  const go = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: reduced() ? 'auto' : 'smooth', block: 'start' })
  const watch = () => {
    setAsked(Date.now())
    go('story')
  }

  return (
    <>
      <section className="hero">
        <div className="hero-copy rise">
          <p className="eyebrow">Savings circles on ME Network</p>
          <h1>
            When someone stops paying, you already know <em>exactly</em> what you can lose.
          </h1>
          <p className="lede">
            In a savings circle, early recipients are paid with the savings of members still waiting. Eranos lets each member choose how much of their
            savings can be used that way, records every unit against the ME ID that owes it, and caps and blocks each ME ID across every circle.
          </p>
          <div className="hero-actions">
            <button className="button button-brass" onClick={() => go('choose')}>
              Choose your limit
            </button>
            <button className="button button-line" onClick={watch}>
              Watch the refusal
            </button>
            <a href="#/proof" className="text-link">
              Verify it on chain →
            </a>
          </div>
        </div>
        <div className="hero-ring rise rise-2">
          {chain ? <TwoCircles chain={chain} steps={steps} /> : error ? null : <div className="skeleton ring-skeleton" aria-label="Reading the chain" />}
        </div>
      </section>
      <ul className="facts rise rise-3">
        <li>
          <strong>2</strong> refusals recorded on the public testnet
        </li>
        <li>
          <strong>53</strong> contract tests and <strong>2,000</strong> random histories
        </li>
        <li>
          <strong>0</strong> contract admins: the code can never be swapped
        </li>
      </ul>

      <Choose />

      <section className="section" aria-labelledby="story-title" id="story">
        <div className="section-head">
          <p className="eyebrow" id="story-title">
            The real story, replayed from chain
          </p>
          <p className="section-note">
            Five testnet ME IDs, two circles, every step a real transaction on ME Hub testnet. Eli chose to advance nothing. Ada will miss a repayment. Press any chapter.
          </p>
        </div>
        {error && <p className="warn">Could not read ME Hub: {error}. Nothing is shown as live.</p>}
        {!chain && !error && <div className="skeleton stage-skeleton" aria-label="Reading the chain" />}
        {chain && <StoryPlayer key={focus?.at ?? 0} steps={steps} start={focus?.index} />}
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
