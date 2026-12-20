import { units } from './chain'
import type { CircleView } from './types'

export interface RingProps {
  view: CircleView
  nameOf: (did: string) => string
  focus?: string
  blocked: Set<string>
  size?: number
  /** Seats and chords only, for small side-by-side rings; names are in the accessible label. */
  compact?: boolean
  /** Replaces the centre figure, for rings that show an agreement rather than live savings. */
  center?: { k: string; v: string; s: string }
}

const C = 200
const R = 142

function seatPoint(i: number, n: number, r = R) {
  const a = -Math.PI / 2 + (i * 2 * Math.PI) / n
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) }
}

/** The circle as members see it: seats in turn order, every advance drawn as a chord with its amount. */
export function Ring({ view, nameOf, focus, blocked, size = 400, compact = false, center }: RingProps) {
  const { circle, debts, finished } = view
  const n = circle.seats.length
  const held = circle.seats.reduce((s, x) => s + BigInt(x.saved), 0n)
  const label = [
    `Circle ${circle.id}, ${n} members in turn order: ${circle.seats.map((x) => nameOf(x.did)).join(', ')}.`,
    ...debts.map((d) => `${nameOf(circle.seats[d.debtor].did)} owes ${nameOf(circle.seats[d.creditor].did)} ${units(d.amount)}${d.overdue ? ', overdue' : ''}.`),
    `${units(held)} units saved.`,
  ].join(' ')

  return (
    <svg viewBox={compact ? '-6 -6 412 412' : '-96 -6 592 412'} width={size} height={size} className={`ring ${compact ? 'ring-compact' : ''}`} role="img" aria-label={label}>
      <defs>
        <radialGradient id="ring-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="rgba(217,178,106,0.10)" />
          <stop offset="70%" stopColor="rgba(217,178,106,0.02)" />
          <stop offset="100%" stopColor="rgba(0,0,0,0)" />
        </radialGradient>
        <marker id="arrow-gold" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--brass)" />
        </marker>
        <marker id="arrow-coral" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" fill="var(--coral)" />
        </marker>
      </defs>
      <circle cx={C} cy={C} r={190} fill="url(#ring-glow)" />
      <circle cx={C} cy={C} r={R} className="ring-track" />
      {circle.seats.map((_, i) => {
        if (i === n - 1) return null
        const a0 = -Math.PI / 2 + (i * 2 * Math.PI) / n
        const a1 = -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / n
        const done = !finished && i < circle.round
        const p0 = { x: C + R * Math.cos(a0 + 0.2), y: C + R * Math.sin(a0 + 0.2) }
        const p1 = { x: C + R * Math.cos(a1 - 0.2), y: C + R * Math.sin(a1 - 0.2) }
        return (
          <path
            key={`arc${i}`}
            d={`M ${p0.x} ${p0.y} A ${R} ${R} 0 0 1 ${p1.x} ${p1.y}`}
            className={`ring-arc ${done || finished ? 'ring-arc-done' : ''}`}
          />
        )
      })}

      {debts.map((d, k) => {
        // The debtor owes the creditor: draw the money's way back, creditor <- debtor.
        const from = seatPoint(d.debtor, n, R - 24)
        const to = seatPoint(d.creditor, n, R - 24)
        const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }
        const ctrl = { x: mid.x + (C - mid.x) * 0.3, y: mid.y + (C - mid.y) * 0.3 }
        // Label nearer the creditor end, away from the centre figure.
        const t = 0.8
        const label = {
          x: (1 - t) ** 2 * from.x + 2 * (1 - t) * t * ctrl.x + t ** 2 * to.x,
          y: (1 - t) ** 2 * from.y + 2 * (1 - t) * t * ctrl.y + t ** 2 * to.y,
        }
        const tone = d.overdue ? 'coral' : 'gold'
        return (
          <g key={`d${k}`} className={`chord chord-${tone}`} style={{ animationDelay: `${300 + k * 90}ms` }}>
            <path d={`M ${from.x} ${from.y} Q ${ctrl.x} ${ctrl.y} ${to.x} ${to.y}`} markerEnd={`url(#arrow-${tone})`} />
            <g transform={`translate(${label.x} ${label.y})`}>
              <rect x={-15} y={-10} width={30} height={20} rx={10} />
              <text textAnchor="middle" dy="4">
                {units(d.amount)}
              </text>
            </g>
          </g>
        )
      })}

      {circle.seats.map((seat, i) => {
        const p = seatPoint(i, n)
        const name = nameOf(seat.did)
        const isFocus = seat.did === focus
        const settled = finished || i < circle.round
        const withheld = settled && BigInt(seat.advance) > 0n && BigInt(seat.drawn) === 0n
        const status = seat.exited
          ? 'exited'
          : blocked.has(seat.did)
            ? 'blocked'
            : withheld
              ? 'withheld'
              : settled
                ? 'paid'
                : i === circle.round
                  ? 'turn'
                  : 'waiting'
        const sub = {
          exited: 'exited',
          blocked: 'overdue',
          withheld: 'advance withheld',
          paid: BigInt(seat.drawn) > 0n ? `drew ${units(seat.drawn)}` : 'settled',
          turn: 'this turn',
          waiting: `turn ${i + 1}`,
        }[status]
        const outward = seatPoint(i, n, R + 36)
        const anchor = outward.x < C - 12 ? 'end' : outward.x > C + 12 ? 'start' : 'middle'
        const labelY = anchor === 'middle' ? (outward.y < C ? outward.y - 16 : outward.y + 6) : outward.y - 4
        return (
          <g key={seat.did} className={`seat seat-${status} ${isFocus ? 'seat-focus' : ''}`}>
            {status === 'turn' && <circle cx={p.x} cy={p.y} r={30} className="seat-pulse" />}
            <circle cx={p.x} cy={p.y} r={22} className="seat-disc" />
            {BigInt(seat.limit) === 0n && <circle cx={p.x} cy={p.y} r={26.5} className="seat-shield" />}
            <text x={p.x} y={p.y} dy="6" textAnchor="middle" className="seat-initial">
              {name.slice(0, 1)}
            </text>
            {!compact && (
              <>
                <text x={outward.x} y={labelY} dy="4" textAnchor={anchor} className="seat-name">
                  {name}
                </text>
                <text x={outward.x} y={labelY} dy="18" textAnchor={anchor} className="seat-sub">
                  {sub}
                  {BigInt(seat.limit) === 0n ? ' · lends 0' : ''}
                </text>
              </>
            )}
          </g>
        )
      })}

      <circle cx={C} cy={C} r={54} className="ring-center-plate" />
      <text x={C} y={C - 16} textAnchor="middle" className="ring-center-k">
        {center?.k ?? (finished ? 'finished' : circle.savings_only ? 'savings only' : `turn ${circle.round + 1} of ${n}`)}
      </text>
      <text x={C} y={C + 18} textAnchor="middle" className="ring-center-v">
        {center?.v ?? units(held)}
      </text>
      <text x={C} y={C + 36} textAnchor="middle" className="ring-center-s">
        {center?.s ?? 'units saved'}
      </text>
    </svg>
  )
}
