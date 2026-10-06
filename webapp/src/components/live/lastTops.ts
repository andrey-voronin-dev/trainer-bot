import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { LastTop } from '../../api/types'
import { formatNumber } from '../../lib/sets'

/** «прошлый раз …» of every exercise of a person (one request), null while loading. */
export function useLastTops(userId: number | null, meId: number): Record<string, LastTop> | null {
  const [tops, setTops] = useState<Record<string, LastTop> | null>(null)
  useEffect(() => {
    if (userId === null) return
    let alive = true
    const url = userId === meId ? '/api/live/last-all' : `/api/live/last-all?user_id=${userId}`
    api.get<LastTop[]>(url)
      .then(list => { if (alive) setTops(Object.fromEntries(list.map(t => [t.exercise, t]))) })
      .catch(() => { if (alive) setTops({}) })
    return () => { alive = false }
  }, [userId, meId])
  return tops
}

/** «прошлый раз 110 × 6» or «ещё не делал». */
export function lastTopText(top: LastTop | undefined): string {
  return top ? `прошлый раз ${formatNumber(top.weight_kg)} × ${top.reps}` : 'ещё не делал'
}
