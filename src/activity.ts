/**
 * Activity collection for Deep Analytics, shared by both data sources:
 *
 * - `sessionQuery` (the harness's session-log API) when the profile provides
 *   it, and
 * - the on-disk session store (`~/.dsh/sessions`) as a fallback, so the
 *   heatmap still reflects real work on profiles without that service.
 *
 * Both paths use the same definition: one `turn/start` record counts as a
 * turn on its local calendar day, token usage from `assistant/message`
 * records is summed on the same day, and events that predate the session's
 * own creation (fork-inherited history copied into seeded sessions) are
 * skipped so a fork cannot double-count its parent's turns.
 *
 * The store format is versioned and private to the harness (`v3`/`v4` JSONL
 * records, one zstd frame per append), so the reader here is deliberately
 * defensive: unknown record shapes are ignored, a torn or corrupt frame is
 * skipped without losing the rest of the file, and unreadable files are
 * counted rather than blanking the whole map.
 */
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import { dirname, join } from 'node:path'
import { zstdDecompressSync } from 'node:zlib'
import { dayKey } from './client/stats.ts'

/** One day's logged work. `sessions` counts distinct sessions active that day. */
export interface ActivityDay {
  turns: number
  sessions: number
  tokens: number
}

/** Per-day totals plus the number of unreadable session logs. */
export interface ActivityCollection {
  days: Map<string, ActivityDay>
  failedSessions: number
}

/** Minimal session-log event shape (matches the store's record envelope). */
export interface ActivityLogEvent {
  seq?: number
  type: string
  time?: number
  data?: unknown
}

/** Optional session-query surface used to read real event timestamps. */
export interface SessionQueryLike {
  listSessions(signal?: AbortSignal): Promise<readonly { header: { id: string } }[]>
  observeSession(
    sessionId: string,
    options?: { signal?: AbortSignal; projectionMode?: 'all' | 'none' },
  ): Promise<any>
}

/** Default location of the harness session store. */
export function sessionStoreRoot(): string {
  return join(os.homedir(), '.dsh', 'sessions')
}

/** Default cache file for incremental store scans. */
export function activityCacheFile(): string {
  return join(os.homedir(), '.dsh', 'deep-analytics', 'activity-cache.json')
}

const ZSTD_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])

/** Byte offsets where zstd frames start in a concatenated session log. */
export function zstdFrameStarts(buffer: Buffer): number[] {
  const starts: number[] = []
  let index = buffer.indexOf(ZSTD_MAGIC)
  while (index !== -1) {
    starts.push(index)
    index = buffer.indexOf(ZSTD_MAGIC, index + ZSTD_MAGIC.length)
  }
  return starts
}

/**
 * Decompress every frame of a session log, best effort. A frame that fails
 * (a torn append at the file's end, or corruption) is skipped on its own;
 * later frames still contribute.
 */
export function decompressSessionLog(
  buffer: Buffer,
  decompress: (chunk: Buffer) => Buffer = zstdDecompressSync,
): string[] {
  const starts = zstdFrameStarts(buffer)
  const texts: string[] = []
  for (let index = 0; index < starts.length; index++) {
    const end = index + 1 < starts.length ? starts[index + 1] : buffer.length
    try {
      texts.push(decompress(buffer.subarray(starts[index], end)).toString('utf8'))
    } catch {
      // Skip this frame only: one corrupt append must not hide the file.
    }
  }
  return texts
}

/** Parse JSONL record text, ignoring unparsable lines. */
export function recordsOfSessionLog(texts: readonly string[]): ActivityLogEvent[] {
  const records: ActivityLogEvent[] = []
  for (const text of texts) {
    for (const line of text.split('\n')) {
      if (!line.trim()) continue
      try {
        const record = JSON.parse(line)
        if (record && typeof record === 'object') records.push(record as ActivityLogEvent)
      } catch {
        // A partially written line is expected when reading during an append.
      }
    }
  }
  return records
}

/**
 * Billed tokens of one record's usage envelope. `totalTokens` already
 * includes cached reads when the host reports it, so it is preferred over
 * summing the parts; unknown or malformed usage contributes nothing.
 */
export function usageTokens(record: ActivityLogEvent): number {
  const usage = (record.data as { usage?: Record<string, unknown> } | undefined)?.usage
  if (!usage || typeof usage !== 'object') return 0
  const total = Number(usage.totalTokens)
  if (Number.isFinite(total) && total > 0) return total
  let sum = 0
  for (const key of ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens']) {
    const value = Number(usage[key])
    if (Number.isFinite(value) && value > 0) sum += value
  }
  return sum
}

interface DayWork {
  turns: number
  tokens: number
}

/**
 * Per-day turns and tokens of one session's records.
 *
 * Records earlier than the session's own `createdAt` are inherited history
 * from a seeded/forked parent (their original timestamps are preserved), so
 * they are skipped exactly like `inheritedEventCount` does for the query
 * path. When `inheritedEventCount` is provided (query path), records with a
 * smaller `seq` are skipped as well.
 */
export function activityOfRecords(
  records: readonly ActivityLogEvent[],
  inheritedEventCount = 0,
): Map<string, DayWork> {
  const inherited = Number.isFinite(inheritedEventCount) ? Math.max(0, Math.floor(inheritedEventCount)) : 0
  const header = records.find((record) => record.type === 'session') as { createdAt?: number } | undefined
  const createdAt = typeof header?.createdAt === 'number' && Number.isFinite(header.createdAt) ? header.createdAt : 0
  const days = new Map<string, DayWork>()
  for (const record of records) {
    if (inherited > 0 && typeof record.seq === 'number' && record.seq < inherited) continue
    const time = record.time
    if (typeof time !== 'number' || !Number.isFinite(time) || time <= 0) continue
    // Seeded sessions copy the parent's records, timestamps included; any
    // record older than this session's creation cannot be its own work.
    if (createdAt > 0 && time < createdAt) continue
    let index: DayWork
    if (record.type === 'turn/start') {
      const key = dayKey(time)
      index = days.get(key) ?? { turns: 0, tokens: 0 }
      index.turns += 1
      days.set(key, index)
    } else if (record.type === 'assistant/message') {
      const tokens = usageTokens(record)
      if (tokens <= 0) continue
      const key = dayKey(time)
      index = days.get(key) ?? { turns: 0, tokens: 0 }
      index.tokens += tokens
      days.set(key, index)
    }
  }
  return days
}

function mergeDay(days: Map<string, ActivityDay>, date: string, work: DayWork): void {
  if (work.turns <= 0 && work.tokens <= 0) return
  const day = days.get(date) ?? { turns: 0, sessions: 0, tokens: 0 }
  day.turns += work.turns
  day.tokens += work.tokens
  day.sessions += 1
  days.set(date, day)
}

/** Collect activity through the harness session-log API. */
export async function collectFromQuery(query: SessionQueryLike, signal?: AbortSignal): Promise<ActivityCollection> {
  const records = await query.listSessions(signal)
  const days = new Map<string, ActivityDay>()
  let failedSessions = 0
  let cursor = 0
  const worker = async (): Promise<void> => {
    for (;;) {
      const record = records[cursor]
      cursor += 1
      if (record === undefined) return
      try {
        const observation = await query.observeSession(record.header.id, { signal, projectionMode: 'none' })
        try {
          const events = Array.isArray(observation?.events) ? observation.events : []
          const inherited = Number(observation?.inheritedEventCount) || 0
          for (const [date, work] of activityOfRecords(events, inherited)) mergeDay(days, date, work)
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
  return { days, failedSessions }
}

interface StoreCacheEntry {
  mtimeMs: number
  size: number
  days: Record<string, DayWork>
}

interface StoreCache {
  version: 1
  files: Record<string, StoreCacheEntry>
}

const SESSION_FILE = /^session\.v\d+\.jsonl\.zstd$/

async function sessionFiles(root: string): Promise<string[]> {
  const files: string[] = []
  const walk = async (directory: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = join(directory, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile() && SESSION_FILE.test(entry.name)) files.push(full)
    }
  }
  await walk(root)
  return files.sort()
}

async function readCache(cacheFile: string): Promise<StoreCache> {
  try {
    const parsed = JSON.parse(await readFile(cacheFile, 'utf8')) as StoreCache
    if (parsed?.version === 1 && parsed.files && typeof parsed.files === 'object') return parsed
  } catch {
    // Missing or unreadable cache: rebuild it.
  }
  return { version: 1, files: {} }
}

async function writeCache(cacheFile: string, cache: StoreCache): Promise<void> {
  try {
    await mkdir(dirname(cacheFile), { recursive: true })
    await writeFile(cacheFile, JSON.stringify(cache))
  } catch {
    // A read-only profile directory only costs rescanning next time.
  }
}

export interface StoreScanOptions {
  storeRoot?: string
  cacheFile?: string
  /** Files read concurrently; the store can hold thousands of logs. */
  concurrency?: number
}

/**
 * Collect activity by scanning the session store directly.
 *
 * Each file's per-day totals are cached by modification time and size, so a
 * rescan after a restart only re-reads files that changed.
 */
export async function collectFromStore(options: StoreScanOptions = {}): Promise<ActivityCollection> {
  const root = options.storeRoot ?? sessionStoreRoot()
  const cacheFile = options.cacheFile ?? activityCacheFile()
  const files = await sessionFiles(root)
  const cache = await readCache(cacheFile)
  const previous = cache.files
  const next: Record<string, StoreCacheEntry> = {}
  const days = new Map<string, ActivityDay>()
  let failedSessions = 0

  const queue = [...files]
  const worker = async (): Promise<void> => {
    for (;;) {
      const file = queue.shift()
      if (file === undefined) return
      try {
        const info = await stat(file)
        const cached = previous[file]
        let entry: StoreCacheEntry
        // Rounded to whole milliseconds: NTFS keeps sub-ms timestamps and a
        // JSON round-trip can land a hair off, which must not force a rescan.
        if (cached !== undefined && Math.round(cached.mtimeMs) === Math.round(info.mtimeMs) && cached.size === info.size) {
          entry = cached
        } else {
          const records = recordsOfSessionLog(decompressSessionLog(await readFile(file)))
          const parsed = activityOfRecords(records)
          entry = {
            mtimeMs: info.mtimeMs,
            size: info.size,
            days: Object.fromEntries([...parsed.entries()].map(([date, work]) => [date, work])),
          }
        }
        next[file] = entry
        for (const [date, work] of Object.entries(entry.days)) mergeDay(days, date, work)
      } catch {
        failedSessions += 1
      }
    }
  }
  const concurrency = Math.max(1, Math.min(options.concurrency ?? 8, queue.length || 1))
  await Promise.all(Array.from({ length: concurrency }, () => worker()))
  await writeCache(cacheFile, { version: 1, files: next })
  return { days, failedSessions }
}

export interface CollectActivityOptions extends StoreScanOptions {
  query?: SessionQueryLike
  signal?: AbortSignal
}

export interface CollectedActivity extends ActivityCollection {
  source: 'session-query' | 'session-store'
}

/**
 * Collect activity from the best available source: the session-log API when
 * the profile provides it, otherwise the on-disk store. A failing API is
 * treated as unavailable and falls back to the store instead of blanking
 * the heatmap.
 */
export async function collectActivity(options: CollectActivityOptions = {}): Promise<CollectedActivity> {
  if (options.query !== undefined) {
    try {
      const collected = await collectFromQuery(options.query, options.signal)
      return { ...collected, source: 'session-query' }
    } catch {
      // Fall through to the store.
    }
  }
  const collected = await collectFromStore(options)
  return { ...collected, source: 'session-store' }
}
