/**
 * The engraved ring: concentric rules, calibrated ticks and a guilloché band, like the fine patterns on
 * banknotes and certificates. The geometry is computed once per density and shared through SVG `use`, so
 * neither rendering nor playback ever rebuilds it. The second ring is the same pattern mirrored.
 */
const TAU = 2 * Math.PI
const cache = new Map<number, { ticks: string; band: string; dots: [number, number, number][] }>()

const point = (a: number, r: number) => `${(Math.cos(a) * r).toFixed(1)} ${(Math.sin(a) * r).toFixed(1)}`

function geometry(curves: number) {
  const known = cache.get(curves)
  if (known) return known
  let ticks = ''
  for (let i = 0; i < 180; i++) {
    const a = (i * Math.PI) / 90
    ticks += `M${point(a, 181)}L${point(a, i % 15 === 0 ? 193 : i % 5 === 0 ? 188 : 184)}`
  }
  let band = ''
  const steps = 840
  for (let i = 0; i < curves; i++) {
    for (let j = 0; j <= steps; j++) {
      const a = (TAU * j) / steps
      const r = 151.4 + 13.8 * Math.sin(21 * a + (TAU * i) / curves) + 2.8 * Math.sin(42 * a - (TAU * i) / curves)
      band += `${j ? 'L' : 'M'}${point(a, r)}`
    }
    band += 'Z'
  }
  const dots = Array.from({ length: 24 }, (_, i): [number, number, number] => {
    const a = (i * Math.PI) / 12
    return [126 * Math.cos(a), 126 * Math.sin(a), i % 6 === 0 ? 2.2 : 0.85]
  })
  const g = { ticks, band, dots }
  cache.set(curves, g)
  return g
}

/** The shared pattern, placed once inside the illustration's `<defs>`. Stroke and fill come from each `use`. */
export function EngravingDefs({ id, curves }: { id: string; curves: number }) {
  const g = geometry(curves)
  return (
    <g id={id}>
      <circle r={178} strokeWidth={0.5} opacity={0.82} fill={`url(#${id}-inset)`} />
      <circle r={172} strokeWidth={1.25} fill="none" />
      <circle r={166} strokeWidth={0.55} opacity={0.83} fill="none" />
      <circle r={137} strokeWidth={0.45} opacity={0.8} fill="none" />
      <circle r={131} strokeWidth={0.8} opacity={0.95} fill="none" />
      <circle r={121} strokeWidth={0.5} opacity={0.68} fill="none" />
      <path d={g.ticks} strokeWidth={0.85} opacity={0.74} fill="none" />
      <path d={g.band} strokeWidth={0.56} opacity={0.87} fill="none" />
      {g.dots.map(([x, y, r], i) => (
        <circle key={i} cx={x.toFixed(1)} cy={y.toFixed(1)} r={r} stroke="none" />
      ))}
    </g>
  )
}

export function Gradients({ id }: { id: string }) {
  return (
    <>
      <linearGradient id={`${id}-foil`} x1="0" y1="0" x2="1" y2=".84">
        <stop stopColor="#94815a" />
        <stop offset=".23" stopColor="#ddaf65" />
        <stop offset=".45" stopColor="#ffeabd" />
        <stop offset=".72" stopColor="#b58a47" />
        <stop offset="1" stopColor="#fcda97" />
      </linearGradient>
      <linearGradient id={`${id}-sea`} x1=".25" y1="1" x2=".74" y2="0">
        <stop stopColor="#4b8879" />
        <stop offset=".33" stopColor="#8bc5b1" />
        <stop offset=".55" stopColor="#def4d7" />
        <stop offset=".8" stopColor="#8ba88c" />
        <stop offset="1" stopColor="#ecd597" />
      </linearGradient>
      <radialGradient id={`${id}-engraving-inset`}>
        <stop stopColor="#0a1b17" stopOpacity=".12" />
        <stop offset=".73" stopColor="#132b20" stopOpacity=".6" />
        <stop offset=".74" stopColor="#12291e" />
        <stop offset="1" stopColor="#15271d" stopOpacity=".2" />
      </radialGradient>
      <radialGradient id={`${id}-sigil`}>
        <stop stopColor="#345140" />
        <stop offset="1" stopColor="#0c211b" />
      </radialGradient>
    </>
  )
}
