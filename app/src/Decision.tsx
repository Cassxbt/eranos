import { useEffect, useId, useRef, useState } from 'react'
import { units } from './chain'
import { EngravingDefs, Gradients } from './Engraving'
import { DECISION as D, secondsOf, utc } from './recording'
import { checkAgain, useReceiptCheck } from './useReceiptCheck'
import { ReceiptCard } from './ReceiptCard'

const EASE = 'cubic-bezier(.22,1,.36,1)'
/** Playback compresses the 37 recorded seconds into 5.5. */
const AT = [0, 2100, 4380]
const END = 5500

const MOMENTS = [
  {
    time: D.cutoff,
    circle: D.circleA,
    label: 'Cutoff',
    note: `${D.person} can still repay at ${utc(D.cutoff)}, that second included. Once it passes unpaid, every circle on this contract can see the overdue debt.`,
  },
  {
    time: secondsOf(D.withheld.time),
    circle: D.circleB,
    label: `${units(D.reserved)} withheld`,
    note: `The contract checks ${D.person}'s ME ID for overdue debt. Settlement succeeds. ${D.person} receives ${units(D.released)}.`,
  },
  {
    time: secondsOf(D.missed.time),
    circle: D.circleA,
    label: 'Miss recorded',
    note: `Circle ${D.circleA} records the missed payment and becomes savings-only. The ${units(D.reserved)} in Circle ${D.circleB} never left.`,
  },
]

function useMedia(query: string): boolean {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const m = window.matchMedia(query)
    const on = () => setMatches(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [query])
  return matches
}

/**
 * The opening: one ME ID joining two savings circles, at the recorded moment Circle 3 withheld Ada's advance.
 * It rests on that decision and is readable with no motion and no network. One controller owns the selected
 * moment, the replay clock and every animation, and cancels all of them on interruption.
 */
export function Decision({ onTryLimit }: { onTryLimit: () => void }) {
  const id = `d${useId().replace(/[^a-zA-Z0-9]/g, '')}`
  const reduced = useMedia('(prefers-reduced-motion: reduce)')
  const compact = useMedia('(max-width: 550px)')
  const [step, setStep] = useState(1)
  const [playing, setPlaying] = useState(false)
  const [next, setNext] = useState(0)
  const [open, setOpen] = useState(false)
  const check = useReceiptCheck(D.withheld)
  const seal = useRef<SVGGElement>(null)
  const traceA = useRef<SVGPathElement>(null)
  const traceB = useRef<SVGPathElement>(null)
  const note = useRef<HTMLParagraphElement>(null)
  const timers = useRef<number[]>([])
  const running = useRef<Animation[]>([])

  const halt = () => {
    timers.current.forEach(clearTimeout)
    timers.current = []
    running.current.forEach((a) => a.cancel())
    running.current = []
  }

  const stop = () => {
    halt()
    setPlaying(false)
  }

  const show = (i: number, animate: boolean) => {
    setStep(i)
    if (!animate) return
    const move = (el: Element | null, frames: Keyframe[], duration: number, delay = 0) => el && running.current.push(el.animate(frames, { duration, delay, easing: EASE }))
    move(note.current, [{ opacity: 0.55, transform: 'translateY(4px)' }, { opacity: 1, transform: 'translateY(0)' }], 220)
    if (i === 1) move(seal.current, [{ transform: 'scale(1)' }, { transform: 'scale(1.09)', offset: 0.4 }, { transform: 'scale(1)' }], 390)
    move(i === 1 ? traceB.current : traceA.current, [{ strokeDashoffset: 1, opacity: 1 }, { strokeDashoffset: 0, opacity: 0.95, offset: 0.73 }, { strokeDashoffset: 0, opacity: 0 }], 930, i === 1 ? 100 : 0)
  }

  // Any interruption stops the clock: a hidden tab, a motion-preference change, or leaving the page.
  useEffect(() => {
    const hidden = () => document.hidden && stop()
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    document.addEventListener('visibilitychange', hidden)
    motion.addEventListener('change', stop)
    return () => {
      document.removeEventListener('visibilitychange', hidden)
      motion.removeEventListener('change', stop)
      halt()
    }
  }, [])

  const replay = () => {
    if (playing) return stop()
    halt()
    if (reduced) {
      show(next, false)
      setNext((next + 1) % 3)
      return
    }
    setPlaying(true)
    show(0, true)
    timers.current = [window.setTimeout(() => show(1, true), AT[1]), window.setTimeout(() => show(2, true), AT[2]), window.setTimeout(stop, END)]
  }

  const choose = (i: number) => {
    stop()
    show(i, !reduced)
    setNext((i + 1) % 3)
  }

  const before = step === 0
  const right = before ? { value: D.reserved, word: 'reserved' } : { value: D.released, word: 'released' }
  const moment = MOMENTS[step]
  const verb = reduced ? (next === 0 ? 'Step through' : 'Next moment') : playing ? 'Stop replay' : 'Replay decision'
  const description = `${D.person}'s ME ID joins two savings circles. Circle ${D.circleA} advanced ${units(D.advanced)} to ${D.person}. Circle ${D.circleB} ${before ? `reserved ${units(D.reserved)} for ${D.person}` : `reserved ${units(D.reserved)} and released ${units(D.released)}`}.`

  return (
    <>
      <section className="decision" aria-labelledby={`${id}-title`}>
        <div className="decision-copy">
          <p className="kicker">Savings circles · Testnet replay</p>
          <h1 id={`${id}-title`}>
            One ME ID.
            <br />
            <em>Two circles.</em>
          </h1>
          <p className="intro">
            {D.person} missed a payment in Circle {D.circleA}. {D.beforeRecord === 10 ? 'Ten' : D.beforeRecord} seconds before that circle recorded the miss, Circle {D.circleB} had already
            withheld {D.person}'s next {units(D.reserved)} units.
          </p>
          <div className="actions">
            <button className="play" aria-pressed={playing} onClick={replay}>
              {verb}
            </button>
            <button className="more" aria-expanded={open} aria-controls={`${id}-receipt`} onClick={() => setOpen((o) => !o)}>
              {open ? 'Hide receipt' : 'View receipt'}
            </button>
            <button className="more more-limit" onClick={onTryLimit}>
              Try a limit
            </button>
          </div>
          <p className="provenance">
            Recorded on ME Hub testnet, {D.date}, block {D.withheld.height.toLocaleString()} ·{' '}
            {check.state === 'matches' ? 'receipt matches the public node' : check.state === 'checking' ? 'checking the public node…' : check.state === 'differs' ? 'receipt differs from the public node' : 'public node unreachable; recorded copy shown'}
            {check.state === 'unavailable' && (
              <>
                {' · '}
                <button className="inline-link" onClick={checkAgain}>
                  check again
                </button>
              </>
            )}
          </p>
        </div>
        <figure className="decision-art">
          <svg viewBox="0 0 780 400" role="img" aria-labelledby={`${id}-name ${id}-desc`}>
            <title id={`${id}-name`}>{D.person}'s ME ID connects the two savings circles</title>
            <desc id={`${id}-desc`}>{description}</desc>
            <defs>
              <Gradients id={id} />
              <EngravingDefs id={`${id}-engraving`} curves={compact ? 12 : 20} />
            </defs>
            <g aria-hidden="true">
              <use href={`#${id}-engraving`} transform="translate(213 197)" stroke={`url(#${id}-foil)`} fill={`url(#${id}-foil)`} />
              <use href={`#${id}-engraving`} transform="translate(567 197) scale(1 -1)" stroke={`url(#${id}-sea)`} fill={`url(#${id}-sea)`} />
              <path ref={traceA} className="trace" pathLength={1} d="M41 197A172 172 0 0 1 385 197" stroke="#ffdaa1" />
              <path ref={traceB} className="trace" pathLength={1} d="M395 197A172 172 0 0 1 739 197" stroke="#ffab87" />
              <g stroke={`url(#${id}-foil)`} fill="none">
                <path d="M366 103Q390 126 390 157Q390 126 414 103M366 291Q390 268 390 237Q390 268 414 291" />
                <path d="M390 92V302" strokeWidth={0.7} opacity={0.7} />
              </g>
              <g ref={seal} className="seal">
                <circle cx={390} cy={197} r={42} fill="#0b1814" stroke="#d3bd8a" />
                <circle cx={390} cy={197} r={37} fill={`url(#${id}-sigil)`} stroke={`url(#${id}-foil)`} strokeWidth={1.5} />
                <circle cx={390} cy={197} r={33} fill="none" stroke="#ecd197" strokeDasharray=".6 3" />
                <text x={388} y={212} className="initial">
                  {D.person[0]}
                </text>
              </g>
              <text x={213} y={127} className="engrave">
                CIRCLE {D.circleA}
              </text>
              <text x={213} y={235} className="num">
                {units(D.advanced)}
              </text>
              <text x={213} y={271} className="descr">
                advanced
              </text>
              <text x={567} y={127} className="engrave">
                CIRCLE {D.circleB}
              </text>
              <text x={567} y={235} className="num">
                {units(right.value)}
              </text>
              <text x={567} y={271} className={`descr ${before ? '' : 'descr-held'}`}>
                {right.word}
              </text>
            </g>
          </svg>
          <figcaption className="sr-only">{description}</figcaption>
        </figure>
      </section>

      <section className="moments-band" aria-label={`Recorded sequence on ${D.date}, UTC`}>
        <div className="times" role="group" aria-label="Choose a recorded moment, UTC">
          {MOMENTS.map((m, i) => (
            <button key={m.label} aria-current={i === step ? 'step' : undefined} onClick={() => choose(i)}>
              <time dateTime={new Date(m.time * 1000).toISOString()}>{utc(m.time)}</time>
              {m.label}
              {i === 0 && <span className="sr-only"> (calculated from the contract's deadline rule)</span>}
            </button>
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <span className="when">
            {utc(moment.time)} UTC · Circle {moment.circle}
            {step === 0 ? ' · calculated' : ''}
          </span>
          <p className="note" ref={note}>
            {moment.note}
          </p>
        </div>
      </section>
      <p className="playback-note">
        {reduced ? 'Motion is reduced: step through the three moments with the button or the times.' : `Replay compresses the ${MOMENTS[2].time - MOMENTS[0].time} recorded seconds into ${END / 1000} seconds; the times are the real block times.`}{' '}
        A savings circle pools a fixed saving from every member each turn and pays one member per turn. Eranos lets each member cap how much of their savings an earlier
        member may receive early.
      </p>

      <div id={`${id}-receipt`} hidden={!open} className="decision-receipt">
        {open && <ReceiptCard step={D.withheld} check={check} />}
      </div>
    </>
  )
}
