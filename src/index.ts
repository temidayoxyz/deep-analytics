/**
 * Deep Analytics host half: one authenticated JSON route,
 * `GET /dsh-deep-analytics/info`, reporting the signed-in user's name, the
 * default model selection, and the configured skill names for the greeting
 * header and Skills card.
 *
 * Skill names come from the verified catalog contracts: prefer the
 * session-scoped catalog (`sessionSkillCatalog.list({ sessionId })`) for a
 * live session, and fall back to the layered skills registry
 * (`skills.list({})`) when no session is live or the catalog cannot answer.
 * Every failure degrades to an empty list — the panel renders from session
 * projections regardless.
 */
import os from 'node:os'

interface InfoResponse {
  name: string
  model: string
  skills: string[]
  skillCount: number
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
      const disposer = scope.webServer.register({
        kind: 'prefix',
        path: '/dsh-deep-analytics',
        // User-derived data (name, skills): same auth gate as the rest of UI.
        auth: 'required',
        handler: (req: any, res: any) => { void handler(req, res) },
      })
      return () => disposer()
    }, 'analytics: routes')
  })
}
