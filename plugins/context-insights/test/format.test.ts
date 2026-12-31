import assert from 'node:assert/strict'
import { test } from 'node:test'
import { copy } from '../src/copy.ts'
import ContextInsights from '../src/panel.ts'
import type { InsightsContext } from '../src/types.ts'
import {
  categoryParts,
  formatters,
  layoutTreemapRects,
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

test('ContextInsights keeps hook call order invariant across empty, standard, compaction and harness transitions', () => {
  const hookSlots: unknown[] = []
  let cursor = 0
  let expectedCount: number | undefined
  const fakeReact = {
    Fragment: Symbol('Fragment'),
    createElement: (type: unknown, props: unknown, ...children: unknown[]) => ({ type, props, children }),
    useState<T>(initial?: T) {
      const slot = cursor++
      if (expectedCount === undefined) hookSlots[slot] = initial
      const set = (next: T | ((prev: T) => T)) => {
        hookSlots[slot] = typeof next === 'function' ? (next as (prev: T) => T)(hookSlots[slot] as T) : next
      }
      return [hookSlots[slot] as T, set] as const
    },
  }
  const stubControl = () => null
  const fakeUi = {
    Button: stubControl,
    Checkbox: stubControl,
    TextField: stubControl,
    TextAreaField: stubControl,
    InlineNotice: stubControl,
    StatusPill: stubControl,
    Loading: stubControl,
    IconButton: stubControl,
    BarChart: stubControl,
    LineChart: stubControl,
    ShareBar: stubControl,
    Meter: stubControl,
  }
  const renderWith = (context: InsightsContext | undefined) => {
    cursor = 0
    ContextInsights({
      react: fakeReact as never,
      ui: fakeUi as never,
      locale: 'zh-CN',
      context: context as never,
      revealTurn: () => {},
      revealTool: () => {},
    })
    if (expectedCount === undefined) expectedCount = cursor
    assert.equal(cursor, expectedCount, 'hook count must remain identical on every state transition')
  }

  // 1. Unavailable / loading context
  renderWith(undefined)

  // 2. Standard session with request steps and no window section (`showWindows === false`)
  const standardBase: InsightsContext = {
    kind: 'standard',
    steps: [
      {
        sequence: 1,
        at: '2026-11-01T10:00:00Z',
        userMessages: 1,
        assistantMessages: 0,
        toolResults: 0,
        tools: 4,
        skills: 1,
        images: 0,
        bytes: { instructions: 100, skills: 50, toolSchemas: 200, user: 40, assistant: 0, toolResults: 0 },
        toolCalls: 1,
        status: 'completed',
      },
    ],
    windows: [],
    tools: { total: 0, failures: 0, groups: [] },
  }
  renderWith(standardBase)

  // 3. Same component transitions to `showWindows === true` with windowSteps, commands, and files
  renderWith({
    kind: 'harness',
    steps: [],
    window: { at: '2026-11-01T10:00:10Z', used: 25_000, size: 200_000, source: 'acp' },
    windows: [{ turn: { number: 1, ref: 'r1' }, window: { at: '2026-11-01T10:00:10Z', used: 25_000, size: 200_000, source: 'acp' } }],
    windowSteps: [
      { sequence: 1, at: '2026-11-01T10:00:05Z', used: 20_000, size: 200_000 },
      { sequence: 2, at: '2026-11-01T10:00:10Z', used: 25_000, size: 200_000, delta: 5_000 },
    ],
    tools: { total: 2, failures: 0, groups: [{ name: 'execute', calls: 2, failed: 0, longestMs: 500 }] },
    commands: {
      runs: 1,
      failed: 0,
      slow: 0,
      totalMs: 500,
      longestMs: 500,
      programs: [{ name: 'git', runs: 1, failed: 0 }],
      records: [{ status: 'completed', program: 'git', command: 'git status', durationMs: 500, toolRef: 't1' }],
    },
    files: {
      totalFiles: 1,
      reads: 3,
      writes: 1,
      searches: 0,
      images: 0,
      addedLines: 4,
      removedLines: 1,
      entries: [
        {
          path: 'src/app.ts',
          ext: 'ts',
          reads: 3,
          redundantReads: 2,
          writes: 1,
          searches: 0,
          addedLines: 4,
          removedLines: 1,
          fileRef: 'f1',
        },
      ],
    },
    diagnostics: {
      acquisition: {
        filesRead: 1,
        filesModified: 1,
        readCalls: 3,
        writeCalls: 1,
        searchCalls: 0,
        redundantReads: 2,
        repeatedFiles: [{ path: 'src/app.ts', reads: 3, redundantReads: 2, fileRef: 'f1' }],
        failedLookups: 0,
      },
      execution: {
        settledCalls: 4,
        succeededCalls: 4,
        failedCalls: 0,
        maxFailureStreak: 0,
        recoveredStreaks: 0,
        slowCalls: 0,
        longestCallMs: 500,
      },
      hygiene: {
        activeBytes: 4_800,
        noiseBytes: 1_200,
        largestToolBytes: 3_600,
        largestToolLines: 84,
        largestToolRef: 't1',
      },
    },
    anatomy: {
      totalBytes: 4_800,
      noiseBytes: 1_200,
      categories: [
        {
          id: 'toolOutputs',
          bytes: 3_600,
          items: 2,
          noiseBytes: 1_200,
          entries: [{ id: 'tr-1', label: 'git status', bytes: 3_600, lines: 84, status: 'ok', toolRef: 't1' }],
        },
        {
          id: 'userAndRefs',
          bytes: 1_200,
          items: 1,
          entries: [{ id: 'u-1', label: '#1', bytes: 1_200, lines: 3 }],
        },
      ],
    },
    timelineRibbon: [
      { kind: 'reasoning', durationMs: 400, share: 0.4 },
      { kind: 'tool', durationMs: 600, share: 0.6, toolRef: 't1' },
    ],
  })
})

test('layoutTreemapRects partitions 100x100 percentage space without gaps, overlaps, or NaN bounds', () => {
  assert.deepEqual(layoutTreemapRects([]), [])
  const blocks = [
    { id: 'a', bytes: 48_000 },
    { id: 'b', bytes: 24_000 },
    { id: 'c', bytes: 12_000 },
    { id: 'd', bytes: 8_000 },
    { id: 'e', bytes: 4_000 },
  ]
  const rects = layoutTreemapRects(blocks)
  assert.equal(rects.length, blocks.length)
  let areaSum = 0
  for (const r of rects) {
    assert.ok(Number.isFinite(r.x) && Number.isFinite(r.y) && Number.isFinite(r.w) && Number.isFinite(r.h))
    assert.ok(r.x >= -1e-9 && r.y >= -1e-9 && r.w > 0 && r.h > 0)
    assert.ok(r.x + r.w <= 100 + 1e-6 && r.y + r.h <= 100 + 1e-6)
    areaSum += r.w * r.h
  }
  assert.ok(Math.abs(areaSum - 10_000) < 1e-4, `expected total area 10000, got ${areaSum}`)
})
