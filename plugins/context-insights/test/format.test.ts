import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copy } from '../src/copy.ts'
import {
  categoryParts,
  formatters,
  partColor,
  requestColumn,
  stepColumns,
  sum,
  sumParts,
  timingShareParts,
  tokenShareParts,
  windowReading,
} from '../src/format.ts'

const en = formatters('en'),
  zh = formatters('zh-CN')

test('sizes and durations step up their units', () => {
  assert.deepEqual([999, 1000, 1250, 999999, 1_000_000, 2_340_000].map(en.bytes), ['999 B', '1 kB', '1.3 kB', '1,000 kB', '1 MB', '2.3 MB'])
  assert.deepEqual([999, 1500, 999_999, 2_500_000].map(en.chartTokens), ['999', '1.5k', '1,000k', '2.5M'])
  assert.deepEqual([999, 2500, 59_999, 75_000, 3_599_000, 3_660_000].map(en.duration), [
    '999 ms',
    '2.5 s',
    '60 s',
    '1m 15s',
    '59m 59s',
    '1h 1m',
  ])
  assert.deepEqual([1, 2].map(en.tokens), ['1 token', '2 tokens'])
  assert.deepEqual([-1, 0, 1200].map(en.signedTokens), ['-1 token', '0 tokens', '+1,200 tokens'])
  assert.equal(zh.signedBytes(-2048), '-2,048 B')
  assert.equal(en.cost(0.42, 'USD'), '$0.42')
  assert.equal(en.cost(0.0045, 'USD'), '$0.0045')
})

test('a nearly full window is not rounded to 100%, and tiny or nearly whole parts stay distinguishable', () => {
  assert.equal(en.percent(0.5), '50%')
  assert.equal(en.percent(1), '100%')
  assert.equal(en.percent(0.99999), '99.999%')
  assert.equal(en.partPercent(0.0004), '<0.1%')
  assert.equal(en.partPercent(0.9995), '>99.9%')
  assert.equal(en.partPercent(1), '100%')
  assert.equal(en.partPercent(0), '0%')
})

test('times read as local dates, and an unreadable time is left empty', () => {
  assert.equal(en.time('not a date'), '')
  assert.match(en.time('2026-11-01T10:00:00Z'), /^\d{2}\/\d{2}\/2026, \d{2}:\d{2}$/u)
})

test('a window reads used of capacity, or only used without a capacity', () => {
  assert.equal(windowReading(en, 1500, 200_000), '1,500 / 200,000 tokens')
  assert.equal(windowReading(en, 1500, 0), '1,500 tokens')
  assert.equal(windowReading(en, 1, undefined), '1 token')
})

test('categories merge by ID, fall back to their kind, and sort in the window order', () => {
  const parts = categoryParts(
    [
      { kind: 'used', id: 'messages', tokens: 10 },
      { kind: 'used', id: 'system_prompt', tokens: 3 },
      { kind: 'used', id: 'messages', tokens: 5 },
      { kind: 'used', tokens: 2 },
      { kind: 'free', tokens: 7 },
    ],
    copy.en,
  )
  assert.deepEqual(parts, [
    { label: 'Free space', tokens: 7, series: -1 },
    { label: 'System prompt', tokens: 3, series: 0 },
    { label: 'Messages', tokens: 15, series: 3 },
    { label: 'Other context in use', tokens: 2, series: 8 },
  ])
  assert.equal(sumParts(parts), 27)
  assert.deepEqual(parts.map(partColor), ['var(--faint)', 'var(--chart-1)', 'var(--chart-4)', 'var(--faint)'])
  assert.equal(partColor({ label: 'x', tokens: 1 }), 'var(--faint)')
})

test('a request column groups the six byte counts into the four chart series', () => {
  const bytes = { instructions: 100, skills: 20, toolSchemas: 300, user: 40, assistant: 5, toolResults: 600 }
  assert.deepEqual(requestColumn({ sequence: 3, bytes }, 'Request 3'), { key: '3', label: '3', title: 'Request 3', values: [120, 300, 45, 600] })
  assert.equal(sum(requestColumn({ sequence: 1, bytes }).values), 1065)
})

test('token, timing and step timeline projections decompose totals without double counting', () => {
  const tokenParts = tokenShareParts(
    {
      inputTokens: 100_000,
      outputTokens: 12_000,
      cacheReadTokens: 75_000,
      cacheWriteTokens: 5_000,
      reasoningTokens: 2_000,
      totalTokens: 112_000,
      source: 'harness',
    },
    copy.en,
  )
  assert.equal(
    tokenParts.reduce((acc, item) => acc + item.value, 0),
    112_000,
  )
  assert.deepEqual(
    tokenParts.map(item => [item.key, item.value]),
    [
      ['cacheRead', 75_000],
      ['cacheWrite', 5_000],
      ['uncachedInput', 20_000],
      ['output', 10_000],
      ['reasoning', 2_000],
    ],
  )

  const timeParts = timingShareParts({ activeMs: 10_000, timedTurns: 2, toolMs: 6_000, reasoningMs: 1_500, waitMs: 2_000 }, copy.en)
  assert.deepEqual(
    timeParts.map(item => [item.key, item.value]),
    [
      ['model', 2_500],
      ['reasoning', 1_500],
      ['tool', 6_000],
      ['wait', 2_000],
    ],
  )

  const steps = [
    { sequence: 1, at: '2026-11-01T10:00:00Z', used: 20_000, usage: { inputTokens: 20_000, outputTokens: 100, cacheReadTokens: 15_000 } },
    { sequence: 2, at: '2026-11-01T10:00:05Z', used: 25_000, delta: 5_000 },
    { sequence: 3, at: '2026-11-01T10:00:10Z', used: 10_000, delta: -15_000 },
  ]
  assert.deepEqual(
    stepColumns(steps, 'total', s => `Step ${s.sequence}`).map(col => col.values),
    [[15_000, 5_000], [25_000], [10_000]],
  )
  assert.deepEqual(
    stepColumns(steps, 'delta', s => `Step ${s.sequence}`).map(col => col.values),
    [[0, 0], [5_000, 0], [0, 15_000]],
  )
})

test('both locales have the same words, and counted phrases take the plural from the number', () => {
  const shape = (value: object): unknown =>
    Object.fromEntries(Object.entries(value).map(([key, item]) => [key, typeof item === 'object' ? shape(item as object) : typeof item]))
  assert.deepEqual(shape(copy['zh-CN']), shape(copy.en))
  assert.equal(copy.en.calls('1', 1), '1 call')
  assert.equal(copy.en.calls('1,000', 1000), '1,000 calls')
  assert.equal(copy.en.retained('1', 1), 'Last request')
  assert.equal(copy['zh-CN'].turn('3', 3), '第 3 轮')
})
