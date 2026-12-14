import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import { activeConversations, activityDays, currentStreak, dayKey, formatMs, formatTokens, isActiveConversation, longestStreak } from '../src/client/stats.ts'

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
