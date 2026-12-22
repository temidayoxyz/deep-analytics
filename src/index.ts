/**
 * Deep Analytics host half: authenticated JSON routes for the dashboard.
 *
 * - `GET /dsh-deep-analytics/info` reports the signed-in user's name, the
 *   default model selection, and the configured skill names for the greeting
 *   header and Skills card.
 * - `GET /dsh-deep-analytics/cpu` returns the process CPU ring buffer.
 * - `GET /dsh-deep-analytics/activity` aggregates real per-day activity from
 *   session logs (`turn/start` events, excluding fork-inherited prefixes) so
 *   the heatmap and streaks reflect the days work actually happened.
 *
 * Skill names come from the verified catalog contracts: prefer the
 * session-scoped catalog (`sessionSkillCatalog.list({ sessionId })`) for a
 * live session, and fall back to the layered skills registry
 * (`skills.list({})`) when no session is live or the catalog cannot answer.
 * Every failure degrades to an empty list — the panel renders from session
 * projections regardless.
 */
import os from 'node:os'
import { ACTIVITY_FIRST_YEAR, turnDaysOfLog } from './client/stats.ts'

interface InfoResponse {
  name: string
  model: string
  skills: string[]
  skillCount: number
}

interface CpuSample {
  /** Unix millisecond timestamp for the sample. */
  time: number
  /** Process CPU utilization as a percentage of one core. */
  percent: number
  /** One-minute load average. */
  load: number
}

interface ActivityDay {
  /** `turn/start` events recorded on this local calendar day. */
  turns: number
  /** Distinct sessions with at least one turn on this day. */
  sessions: number
}

interface ActivityResponse {
  days: Record<string, ActivityDay>
  firstYear: number
  generatedAt: number
  /** Sessions whose logs could not be read; the rest are still included. */
  failedSessions: number
}

/** Optional session-query surface used to read real event timestamps. */
interface SessionQueryLike {
  listSessions(signal?: AbortSignal): Promise<readonly { header: { id: string } }[]>
  observeSession(
    sessionId: string,
    options?: { signal?: AbortSignal; projectionMode?: 'all' | 'none' },
  ): Promise<any>
}

/** The host services this route reads, shaped to the verified contracts. */
interface HostScope {
  webServer: {
    register(route: {
      kind: 'prefix'
      path: string
      auth?: string
      handler: (req: any, res: any) => void
    }): () => void
  }
  sessions?: { list(): readonly { id: string }[] }
  sessionSkillCatalog?: {
    list(request: { sessionId: string }, signal: AbortSignal): Promise<{ skills: readonly { name: string }[] }>
  }
  skills?: { list(options?: object): Promise<readonly { name: string }[]> }
  agentDefaultModel?: { currentSelection(): { model?: string } }
  sessionQuery?: SessionQueryLike
  get?(name: string): any
  effect(apply: () => unknown, label: string): unknown
}

export const inject = ['webServer', 'sessions', 'sessionSkillCatalog', 'skills', 'agentDefaultModel']

export function apply(ctx: any): void {
  ctx.inject(['webServer', 'sessions', 'sessionSkillCatalog', 'skills', 'agentDefaultModel'], (scope: HostScope) => {
    const sendJson = (res: any, status: number, value: unknown): void => {
      const body = JSON.stringify(value)
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(body)
    }

    // CPU ring buffer served to the panel (merged from Deep Statistics).
    const samples: CpuSample[] = []

    // Per-day activity is derived from session logs, not session summaries:
    // a session's `updatedAt` only records its last change, so attributing the
    // whole session there paints days that had no work and misses days that
    // did. Reads are deduplicated while in flight and cached briefly so
    // reopening the panel does not rescan every log.
    const ACTIVITY_TTL_MS = 30_000
    let activityCache: { at: number; value: ActivityResponse } | undefined
    let activityInFlight: Promise<ActivityResponse> | undefined

    const collectActivity = async (): Promise<ActivityResponse> => {
      // `sessionQuery` is optional: read it through `get` (the inject-safe
      // service lookup) so the plugin still mounts on profiles without it and
      // the panel can fall back to session-summary activity.
      const query: SessionQueryLike | undefined = typeof scope.get === 'function'
        ? scope.get('sessionQuery')
        : (scope as { sessionQuery?: SessionQueryLike }).sessionQuery
      if (query === undefined) throw new Error('sessionQuery service is unavailable')

      const records = await query.listSessions()
      const days = new Map<string, ActivityDay>()
      let failedSessions = 0
      let cursor = 0
      const worker = async (): Promise<void> => {
        for (;;) {
          const record = records[cursor]
          cursor += 1
          if (record === undefined) return
          try {
            const observation = await query.observeSession(record.header.id, { projectionMode: 'none' })
            try {
              const events = Array.isArray(observation?.events) ? observation.events : []
              const inherited = Number(observation?.inheritedEventCount) || 0
              for (const [date, turns] of turnDaysOfLog(events, inherited)) {
                const day = days.get(date) ?? { turns: 0, sessions: 0 }
                day.turns += turns
                day.sessions += 1
                days.set(date, day)
              }
            } finally {
              const disposeSymbol = (Symbol as any).dispose
              const dispose = disposeSymbol === undefined ? undefined : observation?.[disposeSymbol]
              if (typeof dispose === 'function') dispose.call(observation)
            }
          } catch {
            // One unreadable/corrupt log must not blank the whole heatmap.
            failedSessions += 1
          }
        }
      }
      const workerCount = Math.min(4, records.length)
      await Promise.all(Array.from({ length: workerCount }, () => worker()))

      const dayMap: Record<string, ActivityDay> = {}
      for (const [date, day] of [...days.entries()].sort(([a], [b]) => a.localeCompare(b))) {
        dayMap[date] = day
      }
      return {
        days: dayMap,
        firstYear: ACTIVITY_FIRST_YEAR,
        generatedAt: Date.now(),
        failedSessions,
      }
    }

    const loadActivity = async (): Promise<ActivityResponse> => {
      const now = Date.now()
      if (activityCache !== undefined && now - activityCache.at < ACTIVITY_TTL_MS) {
        return activityCache.value
      }
      if (activityInFlight === undefined) {
        activityInFlight = collectActivity()
          .then((value) => {
            activityCache = { at: Date.now(), value }
            return value
          })
          .finally(() => {
            activityInFlight = undefined
          })
      }
      return activityInFlight
    }

    const skillNames = async (): Promise<string[]> => {
      try {
        const firstSession = scope.sessions?.list?.()[0]
        if (firstSession !== undefined && scope.sessionSkillCatalog !== undefined) {
          const catalog = await scope.sessionSkillCatalog.list(
            { sessionId: String(firstSession.id) },
            new AbortController().signal,
          )
          const names = (catalog.skills ?? []).map((entry) => entry.name).filter(Boolean)
          if (names.length > 0) return [...new Set(names)]
        }
      } catch {
        // Fall through to the layered registry below.
      }
      try {
        const summaries = await scope.skills?.list({})
        return [...new Set((summaries ?? []).map((entry) => entry.name).filter(Boolean))]
      } catch {
        return []
      }
    }

    const handler = async (req: any, res: any): Promise<void> => {
      const path = String(req.url ?? '').split('?')[0] ?? ''
      if (path === '/dsh-deep-analytics/cpu' && String(req.method ?? 'GET') === 'GET') {
        sendJson(res, 200, { samples, cores: os.cpus().length })
        return
      }
      if (path === '/dsh-deep-analytics/activity' && String(req.method ?? 'GET') === 'GET') {
        try {
          sendJson(res, 200, await loadActivity())
        } catch (error) {
          sendJson(res, 503, {
            error: {
              kind: 'unavailable',
              message: error instanceof Error ? error.message : String(error),
            },
          })
        }
        return
      }
      if (path === '/dsh-deep-analytics/info' && String(req.method ?? 'GET') === 'GET') {
        let model = 'Default model'
        try {
          const selection = scope.agentDefaultModel?.currentSelection()
          if (selection?.model) model = String(selection.model)
        } catch { /* keep default */ }

        const skills = await skillNames()
        const info: InfoResponse = {
          name: os.userInfo().username || '',
          model,
          skills,
          skillCount: skills.length,
        }
        sendJson(res, 200, info)
        return
      }

      sendJson(res, 404, { error: { kind: 'not-found', message: `No analytics route for ${req.method ?? 'GET'} ${path}.` } })
    }

    scope.effect(() => {
      // The sampler lives inside the effect that owns its cleanup: starting
      // it before registration would leak the timer (and hold the event
      // loop open) if registering the route ever threw.
      let previousCpu = process.cpuUsage()
      let previousTime = Date.now()
      const timer = setInterval(() => {
        const now = Date.now()
        const usage = process.cpuUsage(previousCpu)
        const elapsedMs = now - previousTime
        const percent = elapsedMs > 0
          ? ((usage.user + usage.system) / 1000) / elapsedMs * 100
          : 0
        previousCpu = process.cpuUsage()
        previousTime = now
        samples.push({
          time: now,
          percent: Math.min(100, Math.max(0, Number(percent.toFixed(1)))),
          load: Number(os.loadavg()[0].toFixed(2)),
        })
        if (samples.length > 240) samples.splice(0, samples.length - 240)
      }, 1000)
      timer.unref?.()
      const disposer = scope.webServer.register({
        kind: 'prefix',
        path: '/dsh-deep-analytics',
        // User-derived data (name, skills): same auth gate as the rest of UI.
        auth: 'required',
        handler: (req: any, res: any) => { void handler(req, res) },
      })
      return () => {
        clearInterval(timer)
        disposer()
      }
    }, 'analytics: routes and CPU sampling')
  })
}
