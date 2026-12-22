import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { ACTIVITY_FIRST_YEAR, activeConversations, activityDays, activityLevel, bucketsOf, costOf, currentStreak, dayActivity, dayKey, dayWindow, daysBefore, formatMs, formatTokens, isActiveConversation, longestStreak, money, MONTHLY_BUDGET_USD, monthlyCost, monthKey, monthStartMs, sessionTimeOf, totalTokens, turnActivityByDay, turnDaysOfLog, weekColumns, weekKey, weekMonthLabels, weekMonthSpans, weekdayIndex, workOf, yearlyActivity } from '../src/client/stats.ts'

const local = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime()
const key = (y, m, d) => dayKey(local(y, m, d))

describe('dayKey', () => {
  test('formats local calendar days with zero padding', () => {
    assert.equal(key(2026, 1, 5), '2026-01-05')
    assert.equal(key(2026, 12, 25), '2026-12-25')
  })
})

describe('formatting', () => {
  test('formatTokens scales K and M', () => {
    assert.equal(formatTokens(950), '950')
    assert.equal(formatTokens(1500), '1.5K')
    assert.equal(formatTokens(3_200_000), '3.20M')
  })

  test('formatMs picks the largest sensible unit', () => {
    assert.equal(formatMs(12), '12ms')
    assert.equal(formatMs(3400), '3.4s')
    assert.equal(formatMs(150_000), '2.5m')
    assert.equal(formatMs(5_400_000), '1.5h')
  })
})

describe('longestStreak', () => {
  test('empty input is zero', () => {
    assert.equal(longestStreak([]), 0)
  })

  test('counts the longest consecutive run, duplicates ignored', () => {
    const days = [key(2026, 1, 1), key(2026, 1, 2), key(2026, 1, 2), key(2026, 1, 3), key(2026, 1, 9), key(2026, 1, 10)]
    assert.equal(longestStreak(days), 3)
  })

  test('spans month boundaries', () => {
    const days = [key(2026, 1, 31), key(2026, 2, 1), key(2026, 2, 2)]
    assert.equal(longestStreak(days), 3)
  })
})

describe('currentStreak', () => {
  const now = local(2026, 3, 10, 9)

  test('counts back from today', () => {
    const days = [key(2026, 3, 8), key(2026, 3, 9), key(2026, 3, 10)]
    assert.equal(currentStreak(days, now), 3)
  })

  test('yesterday still counts before today has activity', () => {
    const days = [key(2026, 3, 8), key(2026, 3, 9)]
    assert.equal(currentStreak(days, now), 2)
  })

  test('a gap yesterday breaks the streak', () => {
    const days = [key(2026, 3, 8), key(2026, 3, 10)]
    assert.equal(currentStreak(days, now), 1)
  })

  test('no recent activity is zero', () => {
    assert.equal(currentStreak([key(2026, 3, 1)], now), 0)
    assert.equal(currentStreak([], now), 0)
  })
})

describe('activity definition', () => {
  const t = local(2026, 3, 10)

  test('requires a known time and recorded turns or tokens', () => {
    assert.equal(isActiveConversation({ time: t, turns: 1, tokens: 0 }), true)
    assert.equal(isActiveConversation({ time: t, turns: 0, tokens: 5 }), true)
    assert.equal(isActiveConversation({ time: t, turns: 0, tokens: 0 }), false)
    assert.equal(isActiveConversation({ time: 0, turns: 3, tokens: 9 }), false)
  })

  test('empty and unknown-time sessions manufacture no streaks or days', () => {
    const list = [
      { time: t, turns: 0, tokens: 0 },
      { time: 0, turns: 2, tokens: 2 },
      { time: local(2026, 3, 9), turns: 1, tokens: 0 },
      { time: local(2026, 3, 10), turns: 0, tokens: 7 },
    ]
    assert.equal(activeConversations(list).length, 2)
    assert.deepEqual(activityDays(list), [key(2026, 3, 9), key(2026, 3, 10)])
    assert.equal(currentStreak(activityDays(list), t), 2)
  })
})

describe('activity intensity', () => {
  test('activityLevel uses one fixed ladder for every view', () => {
    assert.equal(activityLevel(0), 0)
    assert.equal(activityLevel(-5), 0)
    assert.equal(activityLevel(NaN), 0)
    assert.equal(activityLevel(1), 1)
    assert.equal(activityLevel(2), 1)
    assert.equal(activityLevel(3), 2)
    assert.equal(activityLevel(5), 2)
    assert.equal(activityLevel(6), 3)
    assert.equal(activityLevel(12), 3)
    assert.equal(activityLevel(13), 4)
    assert.equal(activityLevel(1000), 4)
  })

  test('workOf prefers recorded turns and falls back to tokens', () => {
    assert.equal(workOf({ sessions: 1, turns: 4, tokens: 99 }), 4)
    assert.equal(workOf({ sessions: 1, turns: 0, tokens: 99 }), 99)
  })

  test('dayActivity aggregates the active sessions of each day', () => {
    const list = [
      { time: local(2026, 3, 10), turns: 2, tokens: 10 },
      { time: local(2026, 3, 10, 18), turns: 1, tokens: 5 },
      { time: local(2026, 3, 9), turns: 0, tokens: 7 },
      { time: local(2026, 3, 8), turns: 0, tokens: 0 },
      { time: 0, turns: 3, tokens: 3 },
    ]
    const byDay = dayActivity(list)
    assert.deepEqual([...byDay.keys()], [key(2026, 3, 10), key(2026, 3, 9)])
    assert.deepEqual(byDay.get(key(2026, 3, 10)), { sessions: 2, turns: 3, tokens: 15 })
    assert.deepEqual(byDay.get(key(2026, 3, 9)), { sessions: 1, turns: 0, tokens: 7 })
  })
})

describe('turn activity from session logs', () => {
  const at = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime()

  test('counts only turn/start events on their local calendar day', () => {
    const days = turnDaysOfLog([
      { seq: 0, type: 'turn/start', time: at(2026, 12, 14, 9) },
      { seq: 1, type: 'user/message', time: at(2026, 12, 14, 9) },
      { seq: 2, type: 'turn/end', time: at(2026, 12, 14, 10) },
      { seq: 3, type: 'turn/start', time: at(2026, 12, 15, 23) },
      { seq: 4, type: 'turn/start', time: at(2026, 12, 15, 23, 59) },
      { seq: 5, type: 'turn/start', time: 0 },
      { seq: 6, type: 'turn/start', time: NaN },
    ])
    assert.deepEqual([...days.entries()], [
      [key(2026, 12, 14), 1],
      [key(2026, 12, 15), 2],
    ])
  })

  test('skips the fork-inherited prefix so seeded sessions cannot double-count', () => {
    const events = [
      { seq: 0, type: 'turn/start', time: at(2026, 12, 1) },
      { seq: 1, type: 'turn/start', time: at(2026, 12, 2) },
      { seq: 2, type: 'turn/start', time: at(2026, 12, 3) },
    ]
    assert.deepEqual([...turnDaysOfLog(events, 2).entries()], [[key(2026, 12, 3), 1]])
    assert.deepEqual([...turnDaysOfLog(events, 3).entries()], [])
  })

  test('aggregates turns and distinct sessions per day', () => {
    const byDay = turnActivityByDay([
      {
        events: [
          { seq: 0, type: 'turn/start', time: at(2026, 12, 14, 9) },
          { seq: 1, type: 'turn/start', time: at(2026, 12, 14, 10) },
        ],
      },
      {
        events: [
          { seq: 0, type: 'turn/start', time: at(2026, 12, 14, 8) },
          { seq: 1, type: 'turn/start', time: at(2026, 12, 14, 11) },
          { seq: 2, type: 'turn/start', time: at(2026, 12, 15, 9) },
        ],
        inheritedEventCount: 1,
      },
      {
        events: [{ seq: 0, type: 'turn/start', time: at(2026, 12, 14, 12) }],
        inheritedEventCount: 1,
      },
    ])
    assert.deepEqual(byDay.get(key(2026, 12, 14)), { turns: 3, sessions: 2 })
    assert.deepEqual(byDay.get(key(2026, 12, 15)), { turns: 1, sessions: 1 })
    assert.equal(byDay.size, 2)
  })
})

describe('yearlyActivity', () => {
  const day = (turns) => ({ sessions: 1, turns, tokens: 0 })

  test('starts at 2026 and ignores years before the first year', () => {
    const byDay = new Map([
      [key(2025, 12, 31), day(9)],
      [key(2026, 12, 14), day(2)],
      [key(2026, 12, 15), day(4)],
    ])
    assert.equal(ACTIVITY_FIRST_YEAR, 2026)
    assert.deepEqual(yearlyActivity(byDay, local(2026, 12, 22)), [
      { year: 2026, total: 6, activeDays: 2, current: true },
    ])
  })

  test('lists every year upward and marks the current year', () => {
    const byDay = new Map([
      [key(2026, 1, 5), day(1)],
      [key(2027, 2, 3), day(3)],
      [key(2028, 3, 4), day(5)],
    ])
    assert.deepEqual(yearlyActivity(byDay, local(2027, 6, 1), 2026), [
      { year: 2026, total: 1, activeDays: 1, current: false },
      { year: 2027, total: 3, activeDays: 1, current: true },
      { year: 2028, total: 5, activeDays: 1, current: false },
    ])
  })

  test('years with no activity are still listed', () => {
    const years = yearlyActivity(new Map(), local(2028, 1, 1), 2026)
    assert.deepEqual(years.map((entry) => [entry.year, entry.total, entry.current]), [
      [2026, 0, false],
      [2027, 0, false],
      [2028, 0, true],
    ])
  })
})

describe('day window', () => {
  const now = local(2026, 3, 10, 9)

  test('daysBefore steps whole calendar days', () => {
    assert.equal(dayKey(daysBefore(now, 0)), key(2026, 3, 10))
    assert.equal(dayKey(daysBefore(now, 1)), key(2026, 3, 9))
    assert.equal(dayKey(daysBefore(now, 31)), key(2026, 2, 7))
  })

  test('dayWindow is oldest-first, ends today, and has no duplicates', () => {
    const window = dayWindow(now, 364)
    assert.equal(window.length, 364)
    assert.equal(window[window.length - 1], key(2026, 3, 10))
    assert.equal(window[0], dayKey(daysBefore(now, 363)))
    // Duplicates are exactly what fixed-24h subtraction produces across a
    // DST transition; calendar stepping must never repeat a date.
    assert.equal(new Set(window).size, 364)
  })
})

describe('week and month keys', () => {
  test('weekKey aligns to the week start', () => {
    const ts = local(2026, 3, 10)
    const d = new Date(ts)
    const mondayDiff = (d.getDay() - 1 + 7) % 7
    const monday = new Date(ts)
    monday.setDate(d.getDate() - mondayDiff)
    assert.equal(weekKey(ts), dayKey(monday.getTime()))

    // A Sunday is its own week start in Sunday mode but closes the prior
    // Monday-start week.
    const sunday = new Date(ts)
    sunday.setDate(d.getDate() + (7 - d.getDay()) % 7)
    assert.equal(weekKey(sunday.getTime(), 0), dayKey(sunday.getTime()))
    const sundayMonday = new Date(sunday)
    sundayMonday.setDate(sunday.getDate() - 6)
    assert.equal(weekKey(sunday.getTime(), 1), dayKey(sundayMonday.getTime()))
  })

  test('monthKey is YYYY-MM', () => {
    assert.equal(monthKey(local(2026, 3, 10)), '2026-03')
    assert.equal(monthKey(local(2026, 12, 1)), '2026-12')
  })
})

describe('locales', () => {
  test('en and zh are key-identical with non-empty copy', async () => {
    const { en, zh } = await import('../src/client/locales.ts')
    assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
    for (const value of Object.values(en)) {
      assert.equal(typeof value, 'string')
      assert.ok(value.length > 0)
    }
    for (const value of Object.values(zh)) {
      assert.equal(typeof value, 'string')
      assert.ok(value.length > 0)
    }
  })
})

// Merged from the Deep Statistics suite: the cost/budget/timestamp helpers
// now live in this plugin's stats module.
describe('bucketsOf', () => {
  test('reads the tokenUsage projection', () => {
    const buckets = bucketsOf({ values: { tokenUsage: { uncachedInputTokens: 100, outputTokens: 7, cacheReadTokens: 3, cacheWriteTokens: 0 } } })
    assert.deepEqual(buckets, { uncachedInputTokens: 100, outputTokens: 7, cacheReadTokens: 3, cacheWriteTokens: 0 })
    assert.equal(totalTokens(buckets), 110)
  })

  test('sanitizes NaN, negative, and missing values to zero', () => {
    const buckets = bucketsOf({ values: { tokenUsage: { uncachedInputTokens: 'oops', outputTokens: -5, cacheReadTokens: null } } })
    assert.deepEqual(buckets, { uncachedInputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
    assert.deepEqual(bucketsOf(undefined), buckets)
    assert.deepEqual(bucketsOf({}), buckets)
  })
})

describe('costOf', () => {
  test('prices each bucket at the standard per-1M rates', () => {
    const cost = costOf({ uncachedInputTokens: 1_000_000, outputTokens: 500_000, cacheReadTokens: 2_000_000, cacheWriteTokens: 0 })
    // 0.14 + 0.5*0.28 + 2*0.014 = 0.308
    assert.ok(Math.abs(cost - 0.308) < 1e-9, `cost ${cost}`)
    assert.equal(money(cost), '$0.3080')
  })
})

describe('sessionTimeOf', () => {
  test('numeric millisecond timestamps pass through untouched', () => {
    // Regression: Date.parse(number) used to coerce to a string, NaN, and
    // every session fell back to "now".
    assert.equal(sessionTimeOf({ updatedAt: 1_800_000_000_000 }), 1_800_000_000_000)
  })

  test('string timestamps parse; unknown times are 0, never "now"', () => {
    assert.equal(sessionTimeOf({ updatedAt: '2026-01-05T12:00:00.000Z' }), Date.parse('2026-01-05T12:00:00.000Z'))
    assert.equal(sessionTimeOf({}), 0)
    assert.equal(sessionTimeOf(undefined), 0)
    assert.equal(sessionTimeOf({ updatedAt: 'not-a-date' }), 0)
    assert.equal(sessionTimeOf({ updatedAt: -1 }), 0)
  })

  test('createdAt is the fallback when updatedAt is absent', () => {
    assert.equal(sessionTimeOf({ createdAt: 12345 }), 12345)
  })
})

describe('monthlyCost', () => {
  const midMarch = new Date(2026, 2, 15, 12).getTime()

  test('month start is local midnight on the first', () => {
    assert.equal(monthStartMs(midMarch), new Date(2026, 2, 1).getTime())
  })

  test('only current-month sessions count toward the monthly budget', () => {
    const conversations = [
      { time: new Date(2026, 2, 1, 0, 0, 1).getTime(), cost: 1.5 },
      { time: new Date(2026, 1, 28, 23, 59).getTime(), cost: 9 },
      { time: 0, cost: 5 },
      { time: midMarch, cost: 0.5 },
    ]
    assert.equal(monthlyCost(conversations, midMarch), 2)
    assert.equal(MONTHLY_BUDGET_USD, 10)
  })
})

describe('host route', () => {
  test('serves the CPU route behind authentication', async () => {
    const { readFileSync } = await import('node:fs')
    const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
    assert.match(source, /auth:\s*'required'/)
    assert.match(source, /\/dsh-deep-analytics\/cpu/)
    assert.match(source, /\/dsh-deep-analytics\/activity/)
    assert.match(source, /sessionQuery/)
  })

  test('activity route aggregates turn/start events per local day and skips inherited prefixes', async () => {
    const { apply } = await import('../src/index.ts')
    let route
    let cleanup
    const sessionQuery = {
      listSessions: async () => [{ header: { id: 's1' } }, { header: { id: 's2' } }],
      observeSession: async (id) => {
        if (id === 's1') {
          return {
            inheritedEventCount: 0,
            events: [
              { seq: 0, type: 'turn/start', time: new Date(2026, 11, 14, 9).getTime() },
              { seq: 1, type: 'user/message', time: new Date(2026, 11, 14, 10).getTime() },
              { seq: 2, type: 'turn/start', time: new Date(2026, 11, 15, 9).getTime() },
            ],
            [Symbol.dispose]() {},
          }
        }
        return {
          inheritedEventCount: 1,
          events: [
            { seq: 0, type: 'turn/start', time: new Date(2026, 11, 14, 9).getTime() },
            { seq: 1, type: 'turn/start', time: new Date(2026, 11, 14, 11).getTime() },
            { seq: 2, type: 'turn/start', time: new Date(2026, 11, 14, 12).getTime() },
          ],
          [Symbol.dispose]() {},
        }
      },
    }
    const scope = {
      webServer: {
        register(definition) {
          route = definition
          return () => {}
        },
      },
      sessions: { list: () => [] },
      skills: { list: async () => [] },
      agentDefaultModel: { currentSelection: () => ({ model: 'test-model' }) },
      get(name) {
        return name === 'sessionQuery' ? sessionQuery : undefined
      },
      effect(apply) {
        cleanup = apply()
        return cleanup
      },
    }
    apply({ inject: (_deps, callback) => callback(scope) })
    assert.equal(route.auth, 'required')

    const response = await new Promise((resolve) => {
      route.handler(
        { url: '/dsh-deep-analytics/activity', method: 'GET' },
        {
          writeHead(status) {
            this.status = status
          },
          end(text) {
            resolve({ status: this.status, body: JSON.parse(text) })
          },
        },
      )
    })
    cleanup?.()
    assert.equal(response.status, 200)
    assert.equal(response.body.firstYear, 2026)
    assert.equal(response.body.failedSessions, 0)
    assert.equal(response.body.source, 'session-query')
    assert.deepEqual(response.body.days[key(2026, 12, 14)], { turns: 3, sessions: 2, tokens: 0 })
    assert.deepEqual(response.body.days[key(2026, 12, 15)], { turns: 1, sessions: 1, tokens: 0 })
  })
})

// GitHub-style contribution layout: columns are weeks, rows are weekdays.
describe('weekColumns', () => {
  const day = (date, value = 0) => ({ date, value })

  test('pads the first column up to the first weekday (Monday start)', () => {
    // 2026-01-07 is a Wednesday: rows 0-1 empty, the day at row 2.
    assert.equal(weekdayIndex('2026-01-07', 1), 2)
    const columns = weekColumns([day('2026-01-07')], 1)
    assert.equal(columns.length, 1)
    assert.equal(columns[0].length, 7)
    assert.equal(columns[0][0], undefined)
    assert.equal(columns[0][1], undefined)
    assert.equal(columns[0][2]?.date, '2026-01-07')
    assert.equal(columns[0][3], undefined)
  })

  test('a Monday starts at row zero and each following week is a column', () => {
    // 2026-01-05 is a Monday; 10 consecutive days span two columns.
    assert.equal(weekdayIndex('2026-01-05', 1), 0)
    const days = Array.from({ length: 10 }, (_, i) => day(dayKey(daysBefore(local(2026, 1, 14), 9 - i)), i))
    const columns = weekColumns(days, 1)
    assert.equal(columns.length, 2)
    assert.equal(columns[0].length, 7)
    assert.equal(columns[0][0]?.value, 0)
    assert.equal(columns[0][6]?.value, 6)
    assert.equal(columns[1][0]?.value, 7)
    assert.equal(columns[1][2]?.value, 9)
    assert.equal(columns[1][3], undefined)
  })

  test('Sunday start shifts rows by one', () => {
    assert.equal(weekdayIndex('2026-01-05', 0), 1)
  })

  test('empty input yields no columns', () => {
    assert.deepEqual(weekColumns([], 1), [])
  })
})

describe('weekMonthSpans', () => {
  test('spans each month through the column before the next month starts', () => {
    const cell = (date) => ({ date })
    const columns = [
      [cell('2026-01-26')],
      [cell('2026-02-02')],
      [cell('2026-02-09')],
      [cell('2026-03-02')],
    ]
    assert.deepEqual(weekMonthSpans(columns, 'en-US'), [
      { label: 'Jan', start: 0, span: 1 },
      { label: 'Feb', start: 1, span: 2 },
      { label: 'Mar', start: 3, span: 1 },
    ])
  })
})

describe('weekMonthLabels', () => {
  test('labels a column when its month changes', () => {
    const cell = (date) => ({ date })
    const columns = [
      [cell('2026-01-26')],
      [cell('2026-02-02')],
      [cell('2026-02-09')],
      [cell('2026-03-02')],
    ]
    assert.deepEqual(weekMonthLabels(columns, 'en-US'), ['Jan', 'Feb', '', 'Mar'])
  })

  test('the first column is labelled and empty columns are blank', () => {
    const columns = [[{ date: '2026-05-04' }], [undefined], [{ date: '2026-05-11' }]]
    assert.deepEqual(weekMonthLabels(columns, 'en-US'), ['May', '', ''])
  })
})
