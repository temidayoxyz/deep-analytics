/**
 * Pure aggregation helpers for the Analytics panel: day bucketing, streaks,
 * and display formatting. Kept free of React and host types so the math can
 * be tested directly — the component only maps session projections into
 * plain conversation records and renders what these helpers compute.
 */

/** Local-calendar day key (`YYYY-MM-DD`) for an instant. */
export function dayKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Compact token counts: 950, 12.4K, 3.20M. */
export function formatTokens(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(Math.round(value))
}

/** Human durations: 12ms, 3.4s, 2.5m, 1.2h. */
export function formatMs(value: number): string {
  if (value >= 3_600_000) return `${(value / 3_600_000).toFixed(1)}h`
  if (value >= 60_000) return `${(value / 60_000).toFixed(1)}m`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}s`
  return `${Math.round(value)}ms`
}

/** The fields activity attribution needs from a conversation record. */
export interface ActivityConversation {
  time: number
  turns: number
  tokens: number
}

/**
 * The one activity definition every view shares (heatmap, streaks, months):
 * a session counts on its last-updated day when it recorded at least one
 * turn or billed token, at a known time. Empty/system sessions and
 * unknown-time sessions never manufacture activity.
 */
export function isActiveConversation(conversation: ActivityConversation): boolean {
  return conversation.time > 0 && (conversation.turns > 0 || conversation.tokens > 0)
}

/** The active subset of a conversation list, in input order. */
export function activeConversations<T extends ActivityConversation>(list: readonly T[]): T[] {
  return list.filter(isActiveConversation)
}

/** Activity day keys for a conversation list, in input order. */
export function activityDays(list: readonly ActivityConversation[]): string[] {
  return activeConversations(list).map((conversation) => dayKey(conversation.time))
}

function startOfDay(ts: number): Date {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  return d
}

/** Longest run of consecutive days in the set, duplicates ignored. */
export function longestStreak(days: string[]): number {
  if (days.length === 0) return 0
  const sorted = [...new Set(days)].sort()
  let best = 1
  let cur = 1
  for (let i = 1; i < sorted.length; i++) {
    const prev = startOfDay(new Date(`${sorted[i - 1]}T12:00:00`).getTime())
    const next = startOfDay(new Date(`${sorted[i]}T12:00:00`).getTime())
    const expected = new Date(prev)
    expected.setDate(expected.getDate() + 1)
    if (next.getTime() === expected.getTime()) {
      cur += 1
      best = Math.max(best, cur)
    } else if (next.getTime() > expected.getTime()) {
      cur = 1
    }
  }
  return best
}

/**
 * Length of the streak ending today (or yesterday, so a streak survives
 * until the end of the current day). Calendar arithmetic via `setDate`
 * keeps DST transitions correct, unlike fixed 24h subtraction.
 */
export function currentStreak(days: string[], nowMs: number = Date.now()): number {
  const set = new Set(days)
  const cursor = startOfDay(nowMs)
  if (!set.has(dayKey(cursor.getTime()))) cursor.setDate(cursor.getDate() - 1)
  let streak = 0
  while (set.has(dayKey(cursor.getTime()))) {
    streak += 1
    cursor.setDate(cursor.getDate() - 1)
  }
  return streak
}
