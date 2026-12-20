import { useEffect, useRef, useState } from 'react'
import { explorerTx, shortHash, units } from './chain'
import { CHAPTERS, circleViewOf, nameOf, type Step } from './history'
import { Ring } from './Ring'
import demo from './demo-members.json'
import deployment from './deployment.json'

const CAP = BigInt(deployment.instantiate_msg.borrow_cap)

function CapMeters({ step }: { step: Step }) {
  return (
    <div className="meters" aria-label="Borrowing in use per ME ID on this Eranos contract">
      <div className="micro">Borrowing per ME ID · this contract</div>
      {demo.map((m) => {
        const used = step.state.used.get(m.did) ?? 0n
        const blocked = step.state.blocked.has(m.did)
        const pct = Number((used * 100n) / CAP)
        return (
          <div key={m.did} className={`meter ${blocked ? 'meter-blocked' : ''}`}>
            <span className="meter-name">{m.name}</span>
            <span className="meter-track">
              <span className="meter-fill" style={{ width: `${pct}%` }} />
            </span>
            <span className="meter-value mono">
              {units(used)}
              <span className="dim">/{units(CAP)}</span>
            </span>
            {blocked && <span className="tag tag-coral">blocked</span>}
          </div>
        )
      })}
    </div>
  )
}

/** `start` opens the story on one step without autoplay; remount with a new key to jump again. */
export function StoryPlayer({ steps, start }: { steps: Step[]; start?: number }) {
  const [i, setI] = useState(start ?? 0)
  const [want, setWant] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const playing = want && i < steps.length - 1

  // Start the story the first time it scrolls into view, not while nobody is watching.
  useEffect(() => {
    const el = root.current
    if (!el || start !== undefined) return
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setWant(!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
          io.disconnect()
        }
      },
      { threshold: 0.45 },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [start])

  useEffect(() => {
    if (!playing) return
    const id = setTimeout(() => setI((x) => (x + 1 < steps.length ? x + 1 : x)), steps[i]?.outcome === 'refused' ? 5200 : 2600)
    return () => clearTimeout(id)
  }, [i, playing, steps])

  if (!steps.length) return <p className="dim">No history on chain yet.</p>
  const step = steps[i]
  const ringId = step.circle && step.state.circles.has(step.circle) ? step.circle : [...step.state.circles.keys()][0]
  const view = ringId !== undefined ? circleViewOf(step.state, ringId) : undefined
  const jump = (chapter: number) => {
    setWant(false)
    setI(steps.findIndex((s) => s.chapter === chapter))
  }

  return (
    <div className="player" ref={root}>
      <div className="chapters" role="tablist" aria-label="Story chapters">
        {CHAPTERS.map((c, k) => (
          <button
            key={c}
            role="tab"
            aria-selected={step.chapter === k}
            className={`chapter ${step.chapter === k ? 'chapter-on' : ''} ${step.chapter > k ? 'chapter-done' : ''}`}
            onClick={() => jump(k)}
            disabled={!steps.some((s) => s.chapter === k)}
          >
            <span className="chapter-n">{k + 1}</span>
            {c}
          </button>
        ))}
      </div>

      <div className="stage">
        <div className="stage-ring">
          {view && <Ring key={ringId} view={view} nameOf={nameOf} blocked={step.state.blocked} focus={demo[0].did} />}
          <div className="stage-circle-tag micro">Circle {ringId}</div>
        </div>
        <div className="stage-side">
          <div key={step.hash} className={`caption caption-${step.outcome}`}>
            <div className="caption-head">
              <span className={`verdict verdict-${step.outcome}`}>{step.outcome === 'refused' ? 'Refused' : 'Included'}</span>
              <a className="mono dim" href={explorerTx(step.hash)} target="_blank" rel="noreferrer">
                block {step.height.toLocaleString()} · {shortHash(step.hash)}
              </a>
            </div>
            <h3>{step.title}</h3>
            <p>{step.detail}</p>
          </div>
          <CapMeters step={step} />
        </div>
      </div>

      <div className="transport">
        <button className="ghost" onClick={() => (setWant(false), setI((x) => Math.max(0, x - 1)))} aria-label="Previous step">
          ←
        </button>
        <button
          className="ghost"
          onClick={() => {
            if (!playing && i === steps.length - 1) setI(0)
            setWant(!playing)
          }}
        >
          {playing ? 'Pause' : i === steps.length - 1 ? 'Replay' : 'Play'}
        </button>
        <button className="ghost" onClick={() => (setWant(false), setI((x) => Math.min(steps.length - 1, x + 1)))} aria-label="Next step">
          →
        </button>
        <input
          type="range"
          min={0}
          max={steps.length - 1}
          value={i}
          onChange={(e) => (setWant(false), setI(Number(e.target.value)))}
          aria-label="Story position"
        />
        <span className="mono dim">
          {i + 1} / {steps.length}
        </span>
      </div>
    </div>
  )
}
