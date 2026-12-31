export type DrillType = 'shooting' | 'dribble' | 'mixed' | 'unknown'

export interface SessionEntry {
  id: string
  date: number
  drillType: DrillType
  made: number
  attempted: number
  dribbles: number
  maxDpm: number
  formScore: number | null
}

const KEY = 'formlab-sessions-v1'

function isSession(value: unknown): value is SessionEntry {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  const nonnegative = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  return typeof item.id === 'string' && item.id.length > 0 && nonnegative(item.date) &&
    (item.drillType === 'shooting' || item.drillType === 'dribble' || item.drillType === 'mixed' || item.drillType === 'unknown') &&
    nonnegative(item.made) && nonnegative(item.attempted) && item.made <= item.attempted &&
    nonnegative(item.dribbles) && nonnegative(item.maxDpm) &&
    (item.formScore === null || (nonnegative(item.formScore) && item.formScore <= 100))
}

export function listSessions(storage: Storage = localStorage): SessionEntry[] {
  const stored = storage.getItem(KEY)
  if (stored === null) return []
  const parsed: unknown = JSON.parse(stored)
  if (!Array.isArray(parsed) || !parsed.every(isSession)) throw new Error('Saved session data is invalid.')
  return parsed.sort((a, b) => b.date - a.date)
}

export function saveSession(entry: SessionEntry, storage: Storage = localStorage): void {
  if (!isSession(entry)) throw new Error('Session statistics are invalid.')
  const sessions = listSessions(storage).filter(item => item.id !== entry.id)
  sessions.unshift(entry)
  storage.setItem(KEY, JSON.stringify(sessions))
}

export function deleteSession(id: string, storage: Storage = localStorage): void {
  storage.setItem(KEY, JSON.stringify(listSessions(storage).filter(item => item.id !== id)))
}
