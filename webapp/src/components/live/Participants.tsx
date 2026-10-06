import { useEffect, useState } from 'react'
import { api } from '../../api/client'
import type { AdminUser } from '../../api/types'

/** People the trainer can log besides themselves; nobody for a client. */
export function useOtherPeople(isTrainer: boolean, meId: number): AdminUser[] {
  const [people, setPeople] = useState<AdminUser[]>([])
  useEffect(() => {
    if (!isTrainer) return
    api.get<AdminUser[]>('/api/admin/users').then(users => setPeople(users.filter(u => u.id !== meId))).catch(() => {})
  }, [isTrainer, meId])
  return people
}
