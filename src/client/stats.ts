/**
 * Pure aggregation helpers for the Analytics panel: day bucketing, streaks,
 * and display formatting. Kept free of React and host types so the math can
 * be tested directly — the component only maps session projections into
 * plain conversation records and renders what these helpers compute.
 */

/** First year shown in the yearly (cumulative) activity list. */
export const ACTIVITY_FIRST_YEAR = 2026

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

/** Billed token buckets as reported by the tokenUsage projection. */
export interface TokenBuckets {
  uncachedInputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

/** DeepSeek standard token rates per 1M tokens (estimate). */
export const TOKEN_RATES = {
  input: 0.14,
  cacheRead: 0.014,
  cacheWrite: 0.14,
  output: 0.28,
} as const

/** Reference monthly budget the budget card measures against, in USD. */
export const MONTHLY_BUDGET_USD = 10

export function emptyBuckets(): TokenBuckets {
  return { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 }
}

function nonNegative(value: unknown): number {
  const parsed = Number(value ?? 0)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/** Read sanitized buckets from a session projection (any shape tolerated). */
export function bucketsOf(projection: any): TokenBuckets {
  const value = projection?.values?.tokenUsage
  if (!value) return emptyBuckets()
  return {
    uncachedInputTokens: nonNegative(value.uncachedInputTokens),
    outputTokens: nonNegative(value.outputTokens),
    cacheReadTokens: nonNegative(value.cacheReadTokens),
    cacheWriteTokens: nonNegative(value.cacheWriteTokens),
  }
}

export function totalTokens(b: TokenBuckets): number {
  return b.uncachedInputTokens + b.outputTokens + b.cacheReadTokens + b.cacheWriteTokens
}

/** Estimated USD cost of one bucket set at the standard rates. */
export function costOf(b: TokenBuckets): number {
  return (
    b.uncachedInputTokens / 1_000_000 * TOKEN_RATES.input +
    b.cacheReadTokens / 1_000_000 * TOKEN_RATES.cacheRead +
    b.cacheWriteTokens / 1_000_000 * TOKEN_RATES.cacheWrite +
    b.outputTokens / 1_000_000 * TOKEN_RATES.output
  )
}

/**
 * Last-activity instant of a session summary, in epoch milliseconds.
 * The host reports numeric millisecond timestamps; those pass through
 * untouched. Unknown times return 0 so callers can exclude them instead
 * of silently dating the session "now".
 */
export function sessionTimeOf(summary: any): number {
  const raw = summary?.updatedAt ?? summary?.createdAt ?? summary?.lastUpdatedAt ?? summary?.time
  if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? raw : 0
  const parsed = raw ? Date.parse(raw) : NaN
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

/** Local midnight at the start of the month containing `nowMs`. */
export function monthStartMs(nowMs: number): number {
  const d = new Date(nowMs)
  d.setDate(1)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/**
 * Estimated cost incurred in the current local month. The budget card is a
 * monthly budget, so lifetime cost must never be divided by it — sessions
 * are attributed by their last-activity time falling in the current month.
 */
export function monthlyCost(
  conversations: readonly { time: number; cost: number }[],
  nowMs: number = Date.now(),
): number {
  const start = monthStartMs(nowMs)
  return conversations.reduce(
    (sum, conversation) => sum + (conversation.time >= start ? conversation.cost : 0),
    0,
  )
}

/** `$0.0123`-style money formatting for estimates. */
export function money(value: number): string {
  return `$${value.toFixed(4)}`
}

/** One day's recorded work for the activity views. */
export interface DayActivity {
  sessions: number
  turns: number
  tokens: number
}

/** Work units a day contributes: recorded turns, or tokens when no turns. */
export function workOf(day: DayActivity): number {
  return day.turns > 0 ? day.turns : day.tokens
}

/** Fixed ladder thresholds on work units: 1-2, 3-5, 6-12, 13+. */
const ACTIVITY_THRESHOLDS = [1, 3, 6, 13] as const

/**
 * Fixed intensity level (0-4) for a day's work. Fixed thresholds keep a cell
 * meaning the same thing over time; normalizing to the busiest day would dim
 * everything else permanently and make cells incomparable between months.
 */
export function activityLevel(work: number): number {
  if (!Number.isFinite(work) || work <= 0) return 0
  let level = 0
  for (const threshold of ACTIVITY_THRESHOLDS) if (work >= threshold) level += 1
  return Math.min(4, level)
}

/** Aggregate activity-gated conversations into per-day work. */
export function dayActivity(list: readonly ActivityConversation[]): Map<string, DayActivity> {
  const byDay = new Map<string, DayActivity>()
  for (const conversation of activeConversations(list)) {
    const key = dayKey(conversation.time)
    const day = byDay.get(key) ?? { sessions: 0, turns: 0, tokens: 0 }
    day.sessions += 1
    day.turns += conversation.turns
    day.tokens += conversation.tokens
    byDay.set(key, day)
  }
  return byDay
}

/** Minimal session-log event shape needed for per-day activity attribution. */
export interface ActivityLogEvent {
  seq?: number
  type: string
  time: number
}

/**
 * Turns recorded by one session log on each local calendar day.
 *
 * Only `turn/start` events count: they mark real agent work (including
 * subagent turns) at the instant it happened. Events in a fork-inherited
 * prefix (`seq < inheritedEventCount`) belong to the parent session and are
 * skipped so forked sessions cannot double-count history.
 */
export function turnDaysOfLog(events: readonly ActivityLogEvent[], inheritedEventCount = 0): Map<string, number> {
  const inherited = Number.isFinite(inheritedEventCount) ? Math.max(0, Math.floor(inheritedEventCount)) : 0
  const days = new Map<string, number>()
  for (const event of events) {
    if (event?.type !== 'turn/start') continue
    if (inherited > 0 && typeof event.seq === 'number' && event.seq < inherited) continue
    if (typeof event.time !== 'number' || !Number.isFinite(event.time) || event.time <= 0) continue
    const key = dayKey(event.time)
    days.set(key, (days.get(key) ?? 0) + 1)
  }
  return days
}

/** Per-day turn and distinct-session counts across a list of session logs. */
export function turnActivityByDay(
  sessions: Iterable<{ events: readonly ActivityLogEvent[]; inheritedEventCount?: number }>,
): Map<string, { turns: number; sessions: number }> {
  const byDay = new Map<string, { turns: number; sessions: number }>()
  for (const session of sessions) {
    for (const [date, turns] of turnDaysOfLog(session.events, session.inheritedEventCount ?? 0)) {
      const day = byDay.get(date) ?? { turns: 0, sessions: 0 }
      day.turns += turns
      day.sessions += 1
      byDay.set(date, day)
    }
  }
  return byDay
}

/** One year's total in the yearly (cumulative) activity list. */
export interface YearActivity {
  year: number
  total: number
  activeDays: number
  current: boolean
}

/**
 * Yearly activity totals starting at `firstYear` (2026) and running through
 * the current year (plus any later year present in the data), ascending.
 * Years without activity are still listed so the progression is continuous.
 */
export function yearlyActivity(
  byDay: ReadonlyMap<string, DayActivity>,
  nowMs: number = Date.now(),
  firstYear: number = ACTIVITY_FIRST_YEAR,
): YearActivity[] {
  const totals = new Map<number, { total: number; activeDays: number }>()
  for (const [date, day] of byDay) {
    const year = Number(date.slice(0, 4))
    if (!Number.isInteger(year) || year < firstYear) continue
    const work = workOf(day)
    if (work <= 0) continue
    const entry = totals.get(year) ?? { total: 0, activeDays: 0 }
    entry.total += work
    entry.activeDays += 1
    totals.set(year, entry)
  }
  const currentYear = new Date(nowMs).getFullYear()
  const lastYear = Math.max(firstYear, currentYear, ...totals.keys())
  const years: YearActivity[] = []
  for (let year = firstYear; year <= lastYear; year++) {
    const entry = totals.get(year)
    years.push({
      year,
      total: entry?.total ?? 0,
      activeDays: entry?.activeDays ?? 0,
      current: year === currentYear,
    })
  }
  return years
}

/**
 * The instant `days` before `nowMs`, stepped in whole calendar days at local
 * noon. Fixed 24h subtraction can skip or repeat a local date across a DST
 * transition; calendar arithmetic cannot.
 */
export function daysBefore(nowMs: number, days: number): number {
  const d = new Date(nowMs)
  d.setHours(12, 0, 0, 0)
  d.setDate(d.getDate() - days)
  return d.getTime()
}

/** The last `days` local dates ending at `nowMs`, oldest first, unique. */
export function dayWindow(nowMs: number, days: number): string[] {
  const keys: string[] = []
  for (let i = days - 1; i >= 0; i--) keys.push(dayKey(daysBefore(nowMs, i)))
  return keys
}

/** Weekday row (0-6) of a local date, counted from the week's first day. */
export function weekdayIndex(date: string, weekStartsOn: 0 | 1 = 1): number {
  const d = new Date(`${date}T12:00:00`)
  return (d.getDay() - weekStartsOn + 7) % 7
}

/**
 * GitHub-style contribution columns: one column per calendar week, seven
 * rows per column aligned to weekdays. The first column is padded up to the
 * first day's weekday and the last is padded to seven, so every column is one
 * week and a row always means the same weekday.
 */
export function weekColumns<T extends { date: string }>(days: readonly T[], weekStartsOn: 0 | 1 = 1): (T | undefined)[][] {
  if (days.length === 0) return []
  const flat: (T | undefined)[] = Array(weekdayIndex(days[0].date, weekStartsOn)).fill(undefined)
  for (const day of days) flat.push(day)
  while (flat.length % 7 !== 0) flat.push(undefined)
  const columns: (T | undefined)[][] = []
  for (let i = 0; i < flat.length; i += 7) columns.push(flat.slice(i, i + 7))
  return columns
}

/** One month label spanning the week columns it covers above the grid. */
export interface MonthSpan {
  label: string
  /** Zero-based column index where the month starts. */
  start: number
  /** Number of week columns the label may occupy without colliding. */
  span: number
}

/**
 * Month labels placed over their first week column, each spanning through the
 * column before the next month starts (or through the grid's end), so labels
 * can never overlap or spill outside the heatmap frame.
 */
export function weekMonthSpans(
  columns: readonly (readonly ({ date: string } | undefined)[])[],
  locale?: string,
): MonthSpan[] {
  const starts: { label: string; start: number }[] = []
  let previous = ''
  columns.forEach((column, index) => {
    const day = column.find((entry): entry is { date: string } => entry !== undefined)
    if (day === undefined) return
    const month = new Date(`${day.date}T12:00:00`).toLocaleString(locale, { month: 'short' })
    if (month === previous) return
    starts.push({ label: month, start: index })
    previous = month
  })
  return starts.map((entry, index) => {
    const next = starts[index + 1]
    return { ...entry, span: (next?.start ?? columns.length) - entry.start }
  })
}

/**
 * One short month label per week column: the month of the column's first day,
 * shown only when it differs from the previous column's month, so each month
 * appears once above the week it starts in (GitHub-style).
 */
export function weekMonthLabels(columns: readonly (readonly ({ date: string } | undefined)[])[], locale?: string): string[] {
  const labels = Array.from({ length: columns.length }, () => '')
  for (const span of weekMonthSpans(columns, locale)) labels[span.start] = span.label
  return labels
}

/** Local-calendar week key: the `YYYY-MM-DD` of the week's start day. */
export function weekKey(ts: number, weekStartsOn: 0 | 1 = 1): string {
  const d = startOfDay(ts)
  const diff = (d.getDay() - weekStartsOn + 7) % 7
  d.setDate(d.getDate() - diff)
  return dayKey(d.getTime())
}

/** Local-calendar month key (`YYYY-MM`). */
export function monthKey(ts: number): string {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
