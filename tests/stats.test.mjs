import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { activeConversations, activityDays, bucketsOf, costOf, currentStreak, dayKey, formatMs, formatTokens, isActiveConversation, longestStreak, money, MONTHLY_BUDGET_USD, monthlyCost, monthStartMs, sessionTimeOf, totalTokens } from '../src/client/stats.ts'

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
  })
})
