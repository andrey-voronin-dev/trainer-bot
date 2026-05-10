import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

interface Props {
  data: Record<string, string | number>[]
  xKey: string
  yKey: string
  unit?: string
  color?: string
}

export default function Chart({ data, xKey, yKey, unit = '', color = 'var(--accent)' }: Props) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <LineChart data={data} margin={{ top: 4, right: 4, bottom: 4, left: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
        <XAxis dataKey={xKey} tick={{ fontSize: 11, fill: 'var(--hint)' }} interval="preserveStartEnd" />
        <YAxis tick={{ fontSize: 11, fill: 'var(--hint)' }} tickFormatter={(v: number) => `${v}${unit}`} width={46} />
        <Tooltip
          contentStyle={{ background: 'var(--bg-elevated)', border: '1px solid var(--border)', borderRadius: 10, color: 'var(--text)', fontSize: 13 }}
          formatter={(v: number) => [`${v}${unit}`, '']}
        />
        <Line type="monotone" dataKey={yKey} stroke={color} strokeWidth={2.5}
          dot={{ fill: color, r: 3, strokeWidth: 0 }} activeDot={{ r: 5, strokeWidth: 0 }} />
      </LineChart>
    </ResponsiveContainer>
  )
}
