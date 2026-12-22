import { useEffect, useMemo, useRef, useState } from 'react'
import { activeConversations, activityLevel, bucketsOf, costOf, currentStreak, dayActivity, dayKey, dayWindow, formatMs, formatTokens, longestStreak, money, MONTHLY_BUDGET_USD, monthlyCost, monthKey, sessionTimeOf, totalTokens as bucketTotal, weekColumns, weekKey, weekMonthLabels, workOf } from './stats.ts'
import type {
  ClientContextLike,
  LocaleSeat,
  SessionListState,
} from './harness-types.ts'

const PANEL = 'dsh-deep-analytics'

export interface AnalyticsIconProps { size?: number; active?: boolean }

export function AnalyticsIcon(props: AnalyticsIconProps = {}) {
  const size = props.size ?? 18
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 3v18h18" />
      <path d="M7 15l4-4 3 3 5-6" />
    </svg>
  )
}

/** Inline card glyph (replaces the former CDN icon font dependency). */
function CardGlyph({ d }: { d: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: '-2px', marginRight: 4 }}>
      <path d={d} />
    </svg>
  )
}

const GLYPHS = {
  chat: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z',
  star: 'M12 2l2.4 7.2H22l-6 4.8 2.3 7-6.3-4.5-6.3 4.5L8 14 2 9.2h7.6z',
  zap: 'M13 2 3 14h7l-1 8 10-12h-7l1-8z',
  listCheck: 'M3 6l2 2 4-4M8 6h13M3 13l2 2 4-4M8 13h13M8 20h13',
  infinity: 'M12 12c-2-2.5-4-4-6-4a4 4 0 1 0 0 8c2 0 4-1.5 6-4zm0 0c2 2.5 4 4 6 4a4 4 0 0 0 0-8c-2 0-4 1.5-6 4z',
  database: 'M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3zM4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3',
  graph: 'M3 3v18h18M7 15l4-4 3 3 5-6',
  clock: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 3',
  calendar: 'M5 5h14a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM4 10h16M9 16l2 2 4-4',
  fire: 'M12 22c4 0 7-2.7 7-6.5 0-2.5-1.5-4.5-3-6-.3 1.2-1 2-2 2.5C13.6 8 13 4.5 10 2c.3 3-1 4.8-2.5 6.5C6.4 9.8 5 11.8 5 15.5 5 19.3 8 22 12 22z',
  dollar: 'M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6',
  gauge: 'M12 14l4-4M20.5 17a9 9 0 1 0-17 0',
} as const

interface InfoResponse {
  name: string
  model: string
  skills: string[]
  skillCount: number
}

interface TokenBuckets {
  uncachedInputTokens: number
  outputTokens: number
  cacheReadTokens: number
  cacheWriteTokens: number
}

interface ConversationStat {
  id: string
  title: string
  time: number
  created: number
  buckets: TokenBuckets
  tokens: number
  cost: number
  turns: number
  steps: number
  model: string
  durationMs: number
}

interface CpuSample {
  time: number
  percent: number
  load: number
}

interface CpuResponse {
  samples: CpuSample[]
  cores: number
}

interface AnalyticsSectionProps {
  t: LocaleSeat['t']
  sessions: ClientContextLike['sessions']
}

function sessionCreated(summary: any): number {
  const raw = summary?.createdAt ?? summary?.created ?? summary?.updatedAt ?? summary?.time
  const parsed = typeof raw === 'number' ? raw : (raw ? Date.parse(raw) : NaN)
  return Number.isFinite(parsed) ? parsed : sessionTimeOf(summary)
}

function sessionTitle(summary: any, id: string): string {
  return String(summary?.title ?? summary?.name ?? id.slice(0, 8))
}

function extractModelName(value: any): string {
  if (!value) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'object') {
    return String(value.model ?? value.name ?? value.id ?? value.modelId ?? value.defaultModel ?? '')
  }
  return String(value)
}

function sessionModel(summary: any, projection: any, fallback: string): string {
  const lastUsed =
    projection?.values?.modelSelection?.lastUsed ??
    summary?.projectionValues?.modelSelection?.lastUsed ??
    summary?.modelSelection?.lastUsed
  const value =
    extractModelName(projection?.values?.model) ||
    extractModelName(projection?.values?.defaultModel) ||
    extractModelName(lastUsed) ||
    extractModelName(summary?.model) ||
    extractModelName(summary?.defaultModel) ||
    // Deliberately no provider fallback: a provider id is not a model, and
    // counting it as one collapses the model breakdown into providers.
    ''
  return value ? String(value) : fallback
}

export function AnalyticsSection({ t, sessions }: AnalyticsSectionProps) {
  const [listState, setListState] = useState<SessionListState>(() => sessions.list.getSnapshot() as any)
  const [info, setInfo] = useState<InfoResponse | null>(null)
  const [activityFilter, setActivityFilter] = useState<'daily' | 'weekly' | 'monthly' | 'cumulative'>('daily')
  const [cpu, setCpu] = useState<CpuResponse | null>(null)

  useEffect(() => {
    const refresh = () => setListState(sessions.list.getSnapshot() as any)
    refresh()
    const unsubscribe = sessions.list.subscribe(refresh)
    sessions.refresh().catch(() => undefined)
    return unsubscribe
  }, [sessions])

  // Request each missing projection once; the ids array gets a fresh
  // identity on unrelated snapshot changes, and re-asking every time would
  // hammer the host for sessions whose projections never become ready.
  const attemptedProjections = useRef<Set<string>>(new Set())
  useEffect(() => {
    const ids = listState.ids as readonly string[]
    ids.forEach((id) => {
      const snapshot = listState.projectionsBySession?.[id]
      if ((!snapshot || snapshot.state !== 'ready') && !attemptedProjections.current.has(id)) {
        attemptedProjections.current.add(id)
        sessions.refreshProjections(id).catch(() => { attemptedProjections.current.delete(id) })
      }
    })
  }, [listState.ids, sessions])

  useEffect(() => {
    let active = true
    fetch('/dsh-deep-analytics/info', { credentials: 'same-origin' })
      .then((response) => response.json())
      .then((data) => { if (active) setInfo(data as InfoResponse) })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  // CPU activity: the host samples the process every second; the page pulls
  // the ring buffer every five seconds (merged from Deep Statistics).
  useEffect(() => {
    let active = true
    const load = () => {
      fetch('/dsh-deep-analytics/cpu', { credentials: 'same-origin' })
        .then((response) => response.json())
        .then((data) => { if (active) setCpu(data as CpuResponse) })
        .catch(() => undefined)
    }
    load()
    const timer = setInterval(load, 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  const conversations: ConversationStat[] = useMemo(() => (listState.ids as readonly string[]).map((id) => {
    const summary = listState.byId?.[id]
    const projection = listState.projectionsBySession?.[id]
    const buckets = bucketsOf(projection)
    const tokens = bucketTotal(buckets)
    const created = sessionCreated(summary)
    const time = sessionTimeOf(summary)
    const sessionStats = projection?.values?.sessionStats ?? summary?.projectionValues?.sessionStats ?? summary?.sessionStats ?? {}
    const duration = (Number(sessionStats?.llmMs ?? 0) + Number(sessionStats?.toolMs ?? 0)) || (created > 0 ? Math.max(0, time - created) : 0)
    const turnsRaw = sessionStats?.turns ?? 0
    const stepsRaw = sessionStats?.steps ?? 0
    return {
      id,
      title: sessionTitle(summary, id),
      time,
      created,
      buckets,
      tokens,
      cost: costOf(buckets),
      turns: Number(turnsRaw) || 0,
      steps: Number(stepsRaw) || 0,
      model: sessionModel(summary, projection, info?.model ?? t('models.unknown')),
      durationMs: duration,
    }
  }), [listState, info?.model])

  const totalTurns = conversations.reduce((sum, c) => sum + c.turns, 0)
  const totalSteps = conversations.reduce((sum, c) => sum + c.steps, 0)
  const totalTokens = conversations.reduce((sum, c) => sum + c.tokens, 0)
  const totalCost = conversations.reduce((sum, c) => sum + c.cost, 0)
  // Monthly budget, monthly cost: lifetime spend must never be divided by a
  // monthly target (it passes 100% forever after the first month).
  const monthlyTotalCost = monthlyCost(conversations)
  const budgetPercent = Math.min(100, (monthlyTotalCost / MONTHLY_BUDGET_USD) * 100)
  const peakTokens = conversations.reduce((max, c) => Math.max(max, c.tokens), 0)
  // Unknown durations stay unknown (0): falling back to the first→last
  // activity span would label months of wall-clock as one "task".
  const longestTask = conversations.reduce((max, c) => Math.max(max, c.durationMs), 0)

  const totalDecodeTokens = conversations.reduce((sum, c) => sum + (Number((listState.byId?.[c.id]?.projectionValues ?? listState.projectionsBySession?.[c.id]?.values)?.sessionStats?.decodeTokens ?? 0)), 0)
  const totalDecodeMs = conversations.reduce((sum, c) => sum + (Number((listState.byId?.[c.id]?.projectionValues ?? listState.projectionsBySession?.[c.id]?.values)?.sessionStats?.decodeMs ?? 0)), 0)
  const avgTokPerSec = totalDecodeMs > 0 ? totalDecodeTokens / (totalDecodeMs / 1000) : 0
  const totalCacheRead = conversations.reduce((s, c) => s + c.buckets.cacheReadTokens, 0)
  const totalUncached = conversations.reduce((s, c) => s + c.buckets.uncachedInputTokens, 0)
  const cacheHit = totalCacheRead + totalUncached > 0 ? (totalCacheRead / (totalCacheRead + totalUncached)) * 100 : 0

  // One shared activity definition (stats.ts) for streaks, months, heatmap.
  const active = activeConversations(conversations)

  const days = active.map((c) => dayKey(c.time))
  const ls = longestStreak(days)
  const cs = currentStreak(days)

  // model aggregation
  const modelCounts: Record<string, number> = {}
  conversations.forEach((c) => {
    if (c.tokens <= 0) return
    const key = c.model || (info?.model ?? t('models.unknown'))
    modelCounts[key] = (modelCounts[key] ?? 0) + c.tokens
  })
  const models = Object.entries(modelCounts).sort((a, b) => b[1] - a[1])
  const totalModelTokens = models.reduce((s, m) => s + m[1], 0) || 1

  // tasks timeline (last 40 by token)
  const timeline = [...conversations].sort((a, b) => a.time - b.time).slice(-40)
  const maxTimeline = Math.max(1, ...timeline.map((c) => c.tokens))

  // conversation cost table (merged from Deep Statistics)
  const topConversations = [...conversations].sort((a, b) => b.tokens - a.tokens).slice(0, 25)

  // CPU activity ring buffer (merged from Deep Statistics)
  const latestCpu = cpu?.samples?.length ? cpu.samples[cpu.samples.length - 1] : null
  const recentCpu = (cpu?.samples ?? []).slice(-60)

  // heatmap (last 52 weeks): GitHub-style contribution columns, one column
  // per calendar week and seven weekday rows. Intensity encodes work volume
  // (turns, else tokens) on a fixed ladder so a cell means the same thing in
  // any month; day stepping is calendar-based so a DST transition cannot skip
  // or repeat a date.
  const byDay = dayActivity(conversations)
  const cells = dayWindow(Date.now(), 52 * 7).map((date) => {
    const day = byDay.get(date) ?? { sessions: 0, turns: 0, tokens: 0 }
    const work = workOf(day)
    return { date, sessions: day.sessions, turns: day.turns, tokens: day.tokens, work }
  })
  const cellTime = (cell: { date: string }): number => new Date(`${cell.date}T12:00:00`).getTime()

  const weekTotals: Record<string, number> = {}
  const monthTotals: Record<string, number> = {}
  for (const cell of cells) {
    const ts = cellTime(cell)
    weekTotals[weekKey(ts)] = (weekTotals[weekKey(ts)] ?? 0) + cell.work
    monthTotals[monthKey(ts)] = (monthTotals[monthKey(ts)] ?? 0) + cell.work
  }

  let cumulativeRunning = 0
  const cumulativeByDay: Record<string, number> = {}
  for (const cell of cells) {
    cumulativeRunning += cell.work
    cumulativeByDay[cell.date] = cumulativeRunning
  }

  const readingOf = (cell: { date: string; work: number }): number => {
    const ts = cellTime(cell)
    return activityFilter === 'daily' ? cell.work
      : activityFilter === 'weekly' ? weekTotals[weekKey(ts)] ?? 0
        : activityFilter === 'monthly' ? monthTotals[monthKey(ts)] ?? 0
          : cumulativeByDay[cell.date] ?? 0
  }
  // Columns are weeks and rows are weekdays, so a row always means the same
  // weekday; the first and last columns are padded to complete weeks.
  const columns = weekColumns(cells, 1).map((column) => column.map((cell) => {
    if (cell === undefined) return undefined
    const count = readingOf(cell)
    return { ...cell, count, level: activityLevel(count) }
  }))
  const monthLabels = weekMonthLabels(columns)
  // GitHub shows every other weekday; row 0 is the week's first day.
  const weekdayLabels = [0, 1, 2, 3, 4, 5, 6].map((row) => row % 2 === 0
    ? new Date(2024, 0, 1 + row).toLocaleDateString(undefined, { weekday: 'short' })
    : '')

  const skills: string[] = info?.skills ?? []
  const name = info?.name ? info.name : t('user.fallback')

  // insights
  const insights: string[] = []
  if (conversations.length > 0) {
    insights.push(t('insight.conversations', {
      count: conversations.length,
      word: t(conversations.length === 1 ? 'word.conversation' : 'word.conversations'),
      tokens: formatTokens(totalTokens),
    }))
    insights.push(t('insight.cache', {
      pct: cacheHit.toFixed(1),
      quality: t(cacheHit > 50 ? 'insight.quality.strong' : 'insight.quality.moderate'),
    }))
    insights.push(t('insight.streaks', {
      longest: ls,
      longestWord: t(ls === 1 ? 'word.day' : 'word.days'),
      current: cs,
      currentWord: t(cs === 1 ? 'word.day' : 'word.days'),
    }))
    if (models.length > 0) insights.push(t('insight.model', { model: models[0][0], tokens: formatTokens(models[0][1]) }))
    if (totalTurns > 0) insights.push(t('insight.perTurn', { avg: (totalTokens / Math.max(1, totalTurns)).toFixed(0) }))
    if (longestTask > 0) insights.push(t('insight.longest', { time: formatMs(longestTask) }))
  } else {
    insights.push(t('insight.empty'))
  }

  return (
    <div className='da-section' style={{ width: '100%', maxHeight: '100vh', overflowY: 'auto', overflowX: 'hidden', paddingBottom: 48 }}>
      <div className='da-header'>
        <div className='da-greeting'>{t('greeting', { name })}</div>
        <h1>{t('title')}</h1>
        <p>{t('intro')}</p>
      </div>

      <div className='da-grid'>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.chat} /> {t('card.turns')}</div><div className='value'>{totalTurns.toLocaleString()}</div><div className='sub'>{t('card.turns.sub', { count: conversations.length, word: t(conversations.length === 1 ? 'word.conversation' : 'word.conversations') })}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.star} /> {t('card.skills')}</div><div className='value'>{info?.skillCount ?? 0}</div><div className='sub'>{t('card.skills.sub')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.zap} /> {t('card.toks')}</div><div className='value'>{avgTokPerSec.toFixed(1)}</div><div className='sub'>{t('card.toks.sub')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.listCheck} /> {t('card.steps')}</div><div className='value'>{totalSteps.toLocaleString()}</div><div className='sub'>{t('card.steps.sub')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.infinity} /> {t('card.tokens')}</div><div className='value'>{formatTokens(totalTokens)}</div><div className='sub'>{t('card.tokens.sub', { count: totalTokens.toLocaleString() })}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.database} /> {t('card.cache')}</div><div className='value'>{cacheHit.toFixed(1)}%</div><div className='sub'>{t('card.cache.sub')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.graph} /> {t('card.peak')}</div><div className='value'>{formatTokens(peakTokens)}</div><div className='sub'>{t('card.peak.sub', { count: peakTokens.toLocaleString() })}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.clock} /> {t('card.longestTask')}</div><div className='value'>{formatMs(longestTask)}</div><div className='sub'>{t('card.longestTask.sub')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.calendar} /> {t('card.longestStreak')}</div><div className='value'>{ls}</div><div className='sub'>{t('card.days')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.fire} /> {t('card.currentStreak')}</div><div className='value'>{cs}</div><div className='sub'>{t('card.days')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.dollar} /> {t('card.cost')}</div><div className='value'>{money(totalCost)}</div><div className='sub'>{t('card.cost.sub')}</div></div>
        <div className='da-card'><div className='label'><CardGlyph d={GLYPHS.gauge} /> {t('card.budget')}</div><div className='value'>{budgetPercent.toFixed(1)}%</div><div className='sub'>{t('card.budget.sub', { spent: money(monthlyTotalCost), target: money(MONTHLY_BUDGET_USD) })}</div></div>
      </div>

      <div className='da-panel'>
        <h3>{t('heatmap.title')}</h3>
        <div className='sub'>{t('heatmap.sub')}</div>
        {conversations.length === 0 ? (
          <div className='da-empty'>{t('activity.empty')}</div>
        ) : (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
              {['daily', 'weekly', 'monthly', 'cumulative'].map((filter) => (
                <button
                  key={filter}
                  type='button'
                  aria-pressed={activityFilter === filter}
                  onClick={() => setActivityFilter(filter as any)}
                  style={{
                    padding: '4px 10px',
                    fontSize: 12,
                    borderRadius: 6,
                    border: '1px solid var(--dsw-alias-border-l1, rgba(255,255,255,.15))',
                    background: activityFilter === filter ? 'rgba(110,168,254,.25)' : 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                    textTransform: 'capitalize',
                  }}
                >
                  {t(`filter.${filter}`)}
                </button>
              ))}
            </div>
            <div className='da-heatmap-frame'>
              <div className='da-heatmap-months' style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
                {monthLabels.map((label: string, idx: number) => (
                  <div key={idx} style={{ whiteSpace: 'nowrap', overflow: 'visible' }}>{label}</div>
                ))}
              </div>
              <div className='da-heatmap-body'>
                <div className='da-heatmap-weekdays' aria-hidden='true'>
                  {weekdayLabels.map((label: string, idx: number) => <div key={idx}>{label}</div>)}
                </div>
                <div
                  className='da-heatmap'
                  role='img'
                  aria-label={t('heatmap.title')}
                  style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
                >
                  {columns.map((column, columnIndex) => column.map((cell, rowIndex) => (
                    <div
                      key={`${columnIndex}-${rowIndex}`}
                      className={`da-heatmap-cell ${cell === undefined ? 'empty' : cell.level > 0 ? `l${cell.level}` : ''}`}
                      title={cell === undefined ? undefined : `${cell.date} · ${t('heatmap.tip.sessions', { count: cell.sessions })} · ${t('heatmap.tip.turns', { count: cell.turns })} · ${t('heatmap.tip.tokens', { count: formatTokens(cell.tokens) })}${activityFilter === 'daily' ? '' : ` · ${t('heatmap.tip.reading', { label: t(`filter.${activityFilter}`), count: cell.count })}`}`}
                    />
                  )))}
                </div>
              </div>
              <div className='da-heatmap-legend'>
                <span>{t('heatmap.less')}</span>
                <span className='da-heatmap-cell' />
                {[1, 2, 3, 4].map((level) => <span key={level} className={`da-heatmap-cell l${level}`} />)}
                <span>{t('heatmap.more')}</span>
              </div>
            </div>
          </>
        )}
      </div>

      <div className='da-two'>
        <div className='da-panel'>
          <h3>{t('models.title')}</h3>
          <div className='sub'>{t('models.sub')}</div>
          {models.length === 0 || totalModelTokens <= 1 ? (
            <div className='da-empty'>{t('models.empty')}</div>
          ) : (
            <div className='da-pie-wrap'>
              <div
                className='da-pie'
                style={{
                  background: `conic-gradient(${models.map((m, i) => {
                    const colors = ['#6ea8fe', '#247bbf', '#52c41a', '#faad14', '#ff4d4f', '#722ed1', '#13c2c2', '#eb2f96']
                    const start = (models.slice(0, i).reduce((s, x) => s + x[1], 0) / totalModelTokens) * 360
                    const end = start + (m[1] / totalModelTokens) * 360
                    return `${colors[i % colors.length]} ${start}deg ${end}deg`
                  }).join(', ')})`,
                }}
              />
              <div className='da-legend'>
                {models.map((m, i) => {
                  const colors = ['#6ea8fe', '#247bbf', '#52c41a', '#faad14', '#ff4d4f', '#722ed1', '#13c2c2', '#eb2f96']
                  return (
                    <span key={m[0]}>
                      <span className='da-dot' style={{ background: colors[i % colors.length] }} />
                      {m[0]} - {((m[1] / totalModelTokens) * 100).toFixed(1)}% ({formatTokens(m[1])})
                    </span>
                  )
                })}
              </div>
            </div>
          )}
        </div>

        <div className='da-panel'>
          <h3>{t('skills.title')}</h3>
          <div className='sub'>{skills.length > 0 ? t('skills.sub.configured') : t('skills.sub.discovered')}</div>
          {skills.length === 0 ? (
            <div className='da-empty'>{t('skills.empty')}</div>
          ) : (
            skills.map((skill, idx) => (
              <div className='da-bar-row' key={`${skill}-${idx}`}>
                <div className='da-bar-label'>{skill}</div>
              </div>
            ))
          )}
        </div>
      </div>

      <div className='da-panel'>
        <h3>{t('timeline.title')}</h3>
        <div className='sub'>{t('timeline.sub')}</div>
        {timeline.length === 0 || totalTokens === 0 ? (
          <div className='da-empty'>{t('timeline.empty')}</div>
        ) : (
          <div className='da-timeline'>
            {timeline.map((item) => {
              const height = Math.max(4, (item.tokens / maxTimeline) * 120)
              const date = new Date(item.time)
              const label = `${date.getMonth() + 1}/${date.getDate()}`
              return (
                <div className='da-bar-wrap' key={item.id}>
                  <div className='da-bar' style={{ height: `${height}px` }} title={`${item.title}: ${item.tokens} tokens`} />
                  <div className='da-bar-label'>{label}</div>
                </div>
              )
            })}
          </div>
        )}
      </div>

      <div className='da-panel'>
        <h3>{t('conversations.title')}</h3>
        <div className='sub'>{t('conversations.sub')}</div>
        {topConversations.length === 0 ? (
          <div className='da-empty'>{t('conversations.empty')}</div>
        ) : (
          <div className='da-table-wrap'>
            <table className='da-table'>
              <thead>
                <tr>
                  <th>{t('col.title')}</th>
                  <th>{t('col.tokens')}</th>
                  <th>{t('col.cost')}</th>
                </tr>
              </thead>
              <tbody>
                {topConversations.map((item) => (
                  <tr key={item.id}>
                    <td>{item.title}</td>
                    <td>{item.tokens.toLocaleString()}</td>
                    <td>{money(item.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className='da-panel'>
        <h3>{t('cpu.title')}</h3>
        <div className='sub'>{t('cpu.sub')}</div>
        {recentCpu.length === 0 ? (
          <div className='da-empty'>{t('cpu.unavailable')}</div>
        ) : (
          <>
            <div className='da-cpu-bars'>
              {recentCpu.map((sample) => {
                const height = Math.max(2, sample.percent * 0.8)
                return (
                  <div
                    className='da-cpu-bar'
                    key={sample.time}
                    style={{ height: `${height}px`, background: sample.percent > 80 ? 'var(--dsw-alias-state-error-primary)' : 'var(--dsw-alias-state-success-primary)' }}
                    title={`${sample.percent}%`}
                  />
                )
              })}
            </div>
            <div className='da-cpu-meta'>
              <span>{t('cpu.latest')}: {latestCpu?.percent ?? 0}%</span>
              <span>{t('cpu.cores')}: {cpu?.cores ?? (typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : '?')}</span>
              <span>{t('cpu.load')}: {latestCpu?.load ?? 0}</span>
            </div>
          </>
        )}
      </div>

      <p className='da-note'>{t('note.rates')}</p>
      <p className='da-note'>{t('note.budget', { amount: money(MONTHLY_BUDGET_USD) })}</p>

      <div className='da-panel'>
        <h3>{t('insights.title')}</h3>
        <div className='da-insights'>
          {insights.map((line, idx) => (
            <div className='da-insight' key={idx}>{line}</div>
          ))}
        </div>
      </div>
    </div>
  )
}

