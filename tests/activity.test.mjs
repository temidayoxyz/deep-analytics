import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { zstdCompressSync } from 'node:zlib'
import {
  activityOfRecords,
  collectActivity,
  collectFromStore,
  decompressSessionLog,
  recordsOfSessionLog,
  usageTokens,
  zstdFrameStarts,
} from '../src/activity.ts'
import { dayKey } from '../src/client/stats.ts'

const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const key = (y, m, d) => dayKey(at(y, m, d))

/** One frame per record, like the store's append-only log. */
const framesOf = (records) =>
  Buffer.concat(records.map((record) => zstdCompressSync(Buffer.from(`${JSON.stringify(record)}\n`))))

const tempStore = () => mkdtempSync(join(tmpdir(), 'da-activity-'))

const writeSession = (root, project, id, records) => {
  const dir = join(root, project, `session-${id}`)
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'session.v4.jsonl.zstd')
  writeFileSync(file, framesOf(records))
  return file
}

describe('zstd frame reading', () => {
  test('finds every appended frame boundary', () => {
    const log = framesOf([{ type: 'turn/start', time: 1 }, { type: 'turn/start', time: 2 }])
    assert.equal(zstdFrameStarts(log).length, 2)
  })

  test('a corrupt frame is skipped without losing later frames', () => {
    const good = framesOf([{ type: 'turn/start', time: 1 }])
    const torn = zstdCompressSync(Buffer.from('{"type":"turn/start"\n')).subarray(0, 12)
    const text = decompressSessionLog(Buffer.concat([good, torn, good])).join('')
    assert.equal((text.match(/turn\/start/g) ?? []).length, 2)
  })
})

describe('recordsOfSessionLog', () => {
  test('parses JSONL and ignores torn lines', () => {
    const records = recordsOfSessionLog(['{"type":"a"}\n{"type":"b"}\n{"type":'])
    assert.deepEqual(records.map((record) => record.type), ['a', 'b'])
  })
})

describe('usageTokens', () => {
  test('prefers the reported total, then sums known parts', () => {
    assert.equal(usageTokens({ type: 'assistant/message', data: { usage: { totalTokens: 11053, inputTokens: 278 } } }), 11053)
    assert.equal(usageTokens({ type: 'assistant/message', data: { usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2 } } }), 17)
  })

  test('malformed or missing usage contributes nothing', () => {
    assert.equal(usageTokens({ type: 'assistant/message' }), 0)
    assert.equal(usageTokens({ type: 'assistant/message', data: { usage: { totalTokens: 'oops', inputTokens: -1 } } }), 0)
  })
})

describe('activityOfRecords', () => {
  test('counts turns and tokens on their local day', () => {
    const days = activityOfRecords([
      { type: 'session', time: at(2026, 12, 1), createdAt: at(2026, 12, 1) },
      { seq: 1, type: 'turn/start', time: at(2026, 12, 14, 9) },
      { seq: 2, type: 'turn/start', time: at(2026, 12, 14, 10) },
      { seq: 3, type: 'assistant/message', time: at(2026, 12, 14, 10), data: { usage: { totalTokens: 100 } } },
      { seq: 4, type: 'turn/start', time: at(2026, 12, 15, 9) },
      { seq: 5, type: 'user/message', time: at(2026, 12, 15, 9) },
      { seq: 6, type: 'turn/start', time: 0 },
      { seq: 7, type: 'turn/start', time: NaN },
    ])
    assert.deepEqual([...days.entries()], [
      [key(2026, 12, 14), { turns: 2, tokens: 100 }],
      [key(2026, 12, 15), { turns: 1, tokens: 0 }],
    ])
  })

  test('inherited history is skipped by seq and by creation time', () => {
    const createdAt = at(2026, 12, 10, 9)
    const records = [
      { type: 'session', seq: 0, time: createdAt, createdAt },
      { seq: 1, type: 'turn/start', time: at(2026, 12, 1) },
      { seq: 2, type: 'turn/start', time: at(2026, 12, 10, 9) },
      { seq: 3, type: 'turn/start', time: at(2026, 12, 10, 10) },
    ]
    // A seeded fork copies its parent's records with their original times;
    // anything before this session's own creation is not its work.
    assert.deepEqual([...activityOfRecords(records).entries()], [
      [key(2026, 12, 10), { turns: 2, tokens: 0 }],
    ])
    // The query path additionally reports the inherited prefix length.
    assert.deepEqual([...activityOfRecords(records, 4).entries()], [])
  })
})

describe('collectFromStore', () => {
  test('aggregates every session log and counts distinct sessions per day', async () => {
    const root = tempStore()
    const cacheFile = join(root, 'cache.json')
    try {
      writeSession(root, '--p--', 'a', [
        { type: 'session', createdAt: at(2026, 12, 1) },
        { seq: 1, type: 'turn/start', time: at(2026, 12, 14, 9) },
        { seq: 2, type: 'turn/start', time: at(2026, 12, 14, 10) },
      ])
      writeSession(root, '--p--', 'b', [
        { type: 'session', createdAt: at(2026, 12, 1) },
        { seq: 1, type: 'turn/start', time: at(2026, 12, 14, 11) },
        { seq: 2, type: 'assistant/message', time: at(2026, 12, 14, 11), data: { usage: { totalTokens: 42 } } },
      ])
      const collected = await collectFromStore({ storeRoot: root, cacheFile })
      assert.equal(collected.failedSessions, 0)
      assert.deepEqual(collected.days.get(key(2026, 12, 14)), { turns: 3, sessions: 2, tokens: 42 })
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  test('unchanged files are served from the cache; changed ones are re-read', async () => {
    const root = tempStore()
    const cacheFile = join(root, 'cache.json')
    try {
      const file = writeSession(root, '--p--', 'a', [
        { type: 'session', createdAt: at(2026, 12, 1) },
        { seq: 1, type: 'turn/start', time: at(2026, 12, 14, 9) },
      ])
      const first = await collectFromStore({ storeRoot: root, cacheFile })
      assert.equal(first.days.get(key(2026, 12, 14))?.turns, 1)

      // Same size and timestamp but garbage content: a rescan that reuses the
      // cache must still report the old result instead of parsing this.
      const info = statSync(file)
      writeFileSync(file, Buffer.alloc(info.size))
      utimesSync(file, info.atimeMs / 1000, info.mtimeMs / 1000)
      const cached = await collectFromStore({ storeRoot: root, cacheFile })
      assert.equal(cached.days.get(key(2026, 12, 14))?.turns, 1)

      // A newer timestamp invalidates the entry and the garbage is re-read.
      utimesSync(file, new Date(), new Date())
      const rescanned = await collectFromStore({ storeRoot: root, cacheFile })
      assert.equal(rescanned.days.size, 0)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('collectActivity', () => {
  const query = {
    listSessions: async () => [{ header: { id: 's1' } }],
    observeSession: async () => ({
      inheritedEventCount: 0,
      events: [{ seq: 0, type: 'turn/start', time: at(2026, 12, 14, 9) }],
      [Symbol.dispose]() {},
    }),
  }

  test('prefers the session-log API', async () => {
    const collected = await collectActivity({ query })
    assert.equal(collected.source, 'session-query')
    assert.equal(collected.days.get(key(2026, 12, 14))?.turns, 1)
  })

  test('falls back to the store when the API is missing or failing', async () => {
    const root = tempStore()
    try {
      writeSession(root, '--p--', 'a', [
        { type: 'session', createdAt: at(2026, 12, 1) },
        { seq: 1, type: 'turn/start', time: at(2026, 12, 15, 9) },
      ])
      const cacheFile = join(root, 'cache.json')
      const missing = await collectActivity({ storeRoot: root, cacheFile })
      assert.equal(missing.source, 'session-store')
      assert.equal(missing.days.get(key(2026, 12, 15))?.turns, 1)

      const failing = {
        listSessions: async () => { throw new Error('service unavailable') },
        observeSession: async () => ({}),
      }
      const fallback = await collectActivity({ query: failing, storeRoot: root, cacheFile })
      assert.equal(fallback.source, 'session-store')
      assert.equal(fallback.days.get(key(2026, 12, 15))?.turns, 1)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
