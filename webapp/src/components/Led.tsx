// Charts as lights on a scoreboard: columns of cells with pointed ends, the lit ones over the
// unlit ones behind (TR14, TR15). Drawn in SVG; colours come from the «Табло» tokens.

const W = 330  // the width the boards draw them at; the SVG scales to its box

/** A cell: a segment with pointed ends, its centre at (x + w/2, cy). */
function cell(x: number, cy: number, w: number, h: number): string {
  const p = h / 2
  return [
    [x, cy], [x + p, cy - p], [x + w - p, cy - p], [x + w, cy], [x + w - p, cy + p], [x + p, cy + p],
  ].map(([a, b]) => `${a.toFixed(1)},${b.toFixed(1)}`).join(' ')
}

function columnsX(n: number, w: number): number[] {
  const step = n > 1 ? (W - w) / (n - 1) : 0
  return Array.from({ length: n }, (_, i) => (n > 1 ? i * step : (W - w) / 2))
}

/** How many of `rows` are lit for each value: the smallest still shows a little. */
export function litRows(values: number[], rows: number): number[] {
  const lo = Math.min(...values)
  const hi = Math.max(...values)
  if (hi === lo) return values.map(() => Math.round(rows * 0.7))
  return values.map(v => Math.max(1, Math.min(rows, Math.round((v - lo) / (hi - lo) * (rows - 2)) + 2)))
}

interface BarsProps {
  values: number[]
  labels: string[]
  label: string  // what the chart says, for a screen reader
}

/** The best weight of an exercise over its last workouts: a bar of lit cells per workout. */
export function LedBars({ values, labels, label }: BarsProps) {
  const ROWS = 14
  const CW = Math.min(44, (W - (values.length - 1) * 10) / Math.max(1, values.length))
  const xs = columnsX(values.length, CW)
  const lit = litRows(values, ROWS)
  const cy = (row: number) => 7.5 + (ROWS - 1 - row) * 10  // row 0 at the bottom
  return (
    <svg className="led" width="100%" viewBox={`0 0 ${W} 166`} role="img" aria-label={label}>
      {xs.map((x, i) => Array.from({ length: ROWS }, (_, r) => (
        <polygon key={`${i}-${r}`} points={cell(x, cy(r), CW, 7)} style={{ fill: r < lit[i] ? 'var(--accent)' : 'var(--g-amber)' }} />
      )))}
      {xs.map((x, i) => (
        <text key={`t${i}`} x={x + CW / 2} y={160} textAnchor="middle" className="led__label">{labels[i]}</text>
      ))}
    </svg>
  )
}

interface DotsProps {
  values: number[]  // a measure per column
  averages: (number | null)[]  // the mean of seven days at that measure
  first: string
  last: string
  label: string
}

/** Weight: a grey column of cells up to each measure, the amber cell at the 7-day mean. */
export function LedDots({ values, averages, first, last, label }: DotsProps) {
  const ROWS = 14
  const CW = 16
  const xs = columnsX(values.length, CW)
  const all = [...values, ...averages.filter((a): a is number => a !== null)]
  const lo = Math.min(...all)
  const hi = Math.max(...all)
  const rowOf = (v: number) => (hi === lo ? Math.floor(ROWS / 2) : Math.round((v - lo) / (hi - lo) * (ROWS - 3)) + 1)
  const cy = (row: number) => 124 - row * 9
  return (
    <svg className="led" width="100%" viewBox={`0 0 ${W} 152`} role="img" aria-label={label}>
      {xs.map((x, i) => {
        const top = rowOf(values[i])
        const avg = averages[i] === null ? -1 : rowOf(averages[i]!)
        return Array.from({ length: ROWS }, (_, r) => {
          const fill = r === avg ? 'var(--accent)' : r <= top ? 'var(--led-on)' : 'var(--led-off)'
          return <polygon key={`${i}-${r}`} points={cell(x, cy(r), CW, 6)} style={{ fill }} />
        })
      })}
      <text x={0} y={146} className="led__label">{first}</text>
      <text x={W} y={146} textAnchor="end" className="led__label">{last}</text>
    </svg>
  )
}
