import type { ContextPanelStep, SessionContext } from '@latch-code/plugin-sdk'
import type { CategoryId, Copy } from './copy.ts'
import type { InsightsAnatomyCategoryId, InsightsVitals, InsightsWindowStep } from './types.ts'

type Window = NonNullable<SessionContext['window']>
type Category = NonNullable<Window['breakdown']>['categories'][number]
type Request = NonNullable<SessionContext['request']>
type Bytes = ContextPanelStep['bytes']

/** A count of items in a request. */
export type Count = { [Key in keyof Request]-?: Request[Key] extends number ? Key : never }[keyof Request]
/** A source of request text: its copy label, its field in `bytes`, and the request's count of items, when it has one. */
export type Source = readonly [label: keyof Copy & keyof Bytes, field: keyof Bytes, count?: Count]

export const sources: readonly Source[] = [
  ['instructions', 'instructions'],
  ['skills', 'skills', 'skills'],
  ['toolSchemas', 'toolSchemas', 'tools'],
  ['user', 'user', 'userMessages'],
  ['assistant', 'assistant', 'assistantMessages'],
  ['toolResults', 'toolResults', 'toolResults'],
]
/** The four series of the request chart, in the order of `requestColumn`'s values. */
export const seriesKeys = ['guide', 'toolSchemas', 'conversation', 'toolResults'] as const
export const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0)

export type Formatters = ReturnType<typeof formatters>

export function formatters(locale: string) {
  const number = new Intl.NumberFormat(locale)
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumSignificantDigits: 4 })
  const partPercent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const signed = new Intl.NumberFormat(locale, { signDisplay: 'exceptZero' })
  const date = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  return {
    number: (value: number) => number.format(value),
    decimal: (value: number) => decimal.format(value),
    percent: (value: number) => {
      const distanceFromFull = Math.abs(value - 1) * 100
      return distanceFromFull > 0 && distanceFromFull < 0.1
        ? new Intl.NumberFormat(locale, {
            style: 'percent',
            maximumFractionDigits: Math.max(2, Math.ceil(-Math.log10(distanceFromFull))),
          }).format(value)
        : percent.format(value)
    },
    partPercent: (ratio: number) => {
      if (ratio > 0 && ratio < 0.001) return `<${partPercent.format(0.001)}`
      if (ratio > 0.999 && ratio < 1) return `>${partPercent.format(0.999)}`
      return partPercent.format(ratio)
    },
    exactBytes: (value: number) => `${number.format(value)} B`,
    signedBytes: (value: number) => `${signed.format(value)} B`,
    signedTokens: (value: number) => `${signed.format(value)} ${Math.abs(value) === 1 ? 'token' : 'tokens'}`,
    time: (at: string) => {
      const time = Date.parse(at)
      return Number.isFinite(time) ? date.format(time) : ''
    },
    bytes: (n: number) => {
      if (n < 1000) return `${number.format(n)} B`
      if (n < 1000000) return `${decimal.format(n / 1000)} kB`
      return `${decimal.format(n / 1000000)} MB`
    },
    tokens: (n: number) => `${number.format(n)} ${n === 1 ? 'token' : 'tokens'}`,
    chartTokens: (n: number) => {
      if (n < 1000) return number.format(n)
      if (n < 1000000) return `${decimal.format(n / 1000)}k`
      return `${decimal.format(n / 1000000)}M`
    },
    duration: (ms: number) => {
      if (ms < 1000) return `${number.format(ms)} ms`
      if (ms < 60000) return `${decimal.format(ms / 1000)} s`
      const seconds = Math.floor(ms / 1000)
      if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
      return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`
    },
    cost: (amount: number, currency: string) => {
      try {
        return new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          minimumFractionDigits: amount > 0 && amount < 0.01 ? 4 : 2,
          maximumFractionDigits: amount > 0 && amount < 0.01 ? 4 : 2,
        }).format(amount)
      } catch {
        return `${decimal.format(amount)} ${currency}`
      }
    },
  }
}

export function windowReading(fmt: Formatters, used: number, size: number | undefined): string {
  return size !== undefined && size > 0 ? `${fmt.number(used)} / ${fmt.tokens(size)}` : fmt.tokens(used)
}

export function sourceLabel(t: Copy, source: Window['source']): string {
  return source === 'claude-sdk' ? t.claude : t.fromHarness
}

export function tokenSourceLabel(t: Copy, source: NonNullable<InsightsVitals['tokens']>['source']): string {
  if (source === 'gateway') return t.fromGateway
  if (source === 'standard') return t.fromModelService
  return t.fromHarness
}

/** One part of a window bar: `series` picks the chart colour, none the neutral one. */
export interface Part {
  label: string
  tokens: number
  series?: number
}

export const usedCategoryOrder: readonly string[] = [
  'system_prompt',
  'system_tools',
  'mcp_tools',
  'messages',
  'mcp_instructions',
  'custom_agents',
  'memory_files',
  'skills',
  'used',
]
export const chartColors = ['var(--chart-1)', 'var(--chart-2)', 'var(--chart-3)', 'var(--chart-4)']
export const partColor = ({ series }: Part): string => (series === undefined ? 'var(--faint)' : (chartColors[series] ?? 'var(--faint)'))
export const sumParts = (parts: readonly { tokens: number }[]): number => sum(parts.map(part => part.tokens))

/** Categories merged by ID (or by kind without one), labelled, in the order of `usedCategoryOrder`. */
export function categoryParts(categories: readonly Category[], t: Copy): Part[] {
  const totals = new Map<string, Required<Part>>()
  for (const { kind, id, tokens } of categories) {
    const key = id ?? kind
    const label = t.categories[id as CategoryId] ?? (t[kind === 'used' ? 'usedOther' : kind] as string)
    totals.set(key, { label, tokens: (totals.get(key)?.tokens ?? 0) + tokens, series: usedCategoryOrder.indexOf(key) })
  }
  return [...totals.values()].toSorted((a, b) => a.series - b.series)
}

/** A request as a chart column: the four series' UTF-8 bytes. */
export function requestColumn(step: Pick<ContextPanelStep, 'sequence' | 'bytes'>, title?: string) {
  const { sequence, bytes } = step
  return {
    key: String(sequence),
    label: String(sequence),
    title,
    values: [bytes.instructions + bytes.skills, bytes.toolSchemas, bytes.user + bytes.assistant, bytes.toolResults],
  }
}

/** Decomposes session token totals into non-overlapping ShareBar parts (`inputTokens` includes cached input; `outputTokens` includes reasoning). */
export function tokenShareParts(tokens: NonNullable<InsightsVitals['tokens']>, t: Copy) {
  const cacheRead = Math.min(tokens.inputTokens, Math.max(0, tokens.cacheReadTokens ?? 0))
  const cacheWrite = Math.min(Math.max(0, tokens.inputTokens - cacheRead), Math.max(0, tokens.cacheWriteTokens ?? 0))
  const uncachedInput = Math.max(0, tokens.inputTokens - cacheRead - cacheWrite)
  const reasoning = Math.min(tokens.outputTokens, Math.max(0, tokens.reasoningTokens ?? 0))
  const directOutput = Math.max(0, tokens.outputTokens - reasoning)
  const hasCache = tokens.cacheReadTokens !== undefined || tokens.cacheWriteTokens !== undefined
  const parts: Array<{ key: string; label: string; name: string; value: number; series?: number | 'rest' }> = []
  if (hasCache) {
    parts.push({ key: 'cacheRead', label: t.cacheRead, name: t.cacheRead, value: cacheRead, series: 0 })
    if (cacheWrite > 0) parts.push({ key: 'cacheWrite', label: t.cacheWrite, name: t.cacheWrite, value: cacheWrite, series: 1 })
    parts.push({ key: 'uncachedInput', label: t.uncachedInput, name: t.uncachedInput, value: uncachedInput, series: 3 })
  } else {
    parts.push({ key: 'input', label: t.input, name: t.input, value: tokens.inputTokens, series: 3 })
  }
  parts.push({ key: 'output', label: t.output, name: t.output, value: directOutput, series: 2 })
  if (reasoning > 0) parts.push({ key: 'reasoning', label: t.reasoning, name: t.reasoning, value: reasoning, series: 'rest' })
  return parts.filter(part => part.value > 0)
}

/** Decomposes turn timing into non-overlapping ShareBar parts (`activeMs` + optional `waitMs`). */
export function timingShareParts(timing: NonNullable<InsightsVitals['timing']>, t: Copy) {
  const toolMs = Math.min(timing.activeMs, Math.max(0, timing.toolMs ?? 0))
  const remainingActive = Math.max(0, timing.activeMs - toolMs)
  const reasoningMs = Math.min(remainingActive, Math.max(0, timing.reasoningMs ?? 0))
  const modelMs = Math.max(0, remainingActive - reasoningMs)
  const waitMs = Math.max(0, timing.waitMs ?? 0)
  const parts: Array<{ key: string; label: string; name: string; value: number; series?: number | 'rest' }> = []
  if (modelMs > 0) parts.push({ key: 'model', label: t.modelTime, name: t.modelTime, value: modelMs, series: 0 })
  if (reasoningMs > 0) parts.push({ key: 'reasoning', label: t.reasoningTime, name: t.reasoningTime, value: reasoningMs, series: 1 })
  if (toolMs > 0) parts.push({ key: 'tool', label: t.toolExecTime, name: t.toolExecTime, value: toolMs, series: 3 })
  if (waitMs > 0) parts.push({ key: 'wait', label: t.approvalWaitTime, name: t.approvalWaitTime, value: waitMs, series: 'rest' })
  return parts
}

/** Projects step-level window readings into BarChart columns in either Total or Delta view. */
export function stepColumns(
  steps: readonly InsightsWindowStep[],
  mode: 'total' | 'delta',
  titleFor: (step: InsightsWindowStep) => string,
) {
  return steps.map(step => {
    const used = step.used ?? step.usage?.inputTokens ?? 0
    if (mode === 'total') {
      const cached = step.usage?.cacheReadTokens !== undefined ? Math.min(used, Math.max(0, step.usage.cacheReadTokens)) : 0
      const rest = Math.max(0, used - cached)
      return {
        key: String(step.sequence),
        label: String(step.sequence),
        title: titleFor(step),
        values: cached > 0 ? [cached, rest] : [used],
      }
    }
    const delta = step.delta ?? 0
    return {
      key: String(step.sequence),
      label: String(step.sequence),
      title: titleFor(step),
      values: [Math.max(0, delta), Math.max(0, -delta)],
    }
  })
}

export const ANATOMY_SERIES_MAP: Record<InsightsAnatomyCategoryId, number> = {
  toolOutputs: 0,
  toolSchemas: 1,
  reasoning: 1,
  assistant: 3,
  userAndRefs: 2,
  instructionsAndSkills: -1,
}

export function anatomyColor(catId: InsightsAnatomyCategoryId): string {
  const idx = ANATOMY_SERIES_MAP[catId]
  return idx >= 0 ? (chartColors[idx] ?? 'var(--faint)') : 'var(--faint)'
}

export interface TreemapNodeInput {
  readonly id: string
  readonly bytes: number
}

export interface TreemapRectOutput<T extends TreemapNodeInput> {
  readonly block: T
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

/** Balanced aspect-aware recursive binary treemap in percentage space [0..100] x [0..100]. */
export function layoutTreemapRects<T extends TreemapNodeInput>(
  blocks: readonly T[],
  x = 0,
  y = 0,
  w = 100,
  h = 100,
): TreemapRectOutput<T>[] {
  if (blocks.length === 0 || w <= 0 || h <= 0) return []
  if (blocks.length === 1) return [{ block: blocks[0]!, x, y, w, h }]
  const total = blocks.reduce((acc, b) => acc + b.bytes, 0)
  if (total <= 0) return []
  const half = total / 2
  let acc = 0
  let splitIdx = 1
  let bestDiff = Infinity
  for (let i = 0; i < blocks.length - 1; i++) {
    acc += blocks[i]!.bytes
    const diff = Math.abs(acc - half)
    if (diff <= bestDiff) {
      bestDiff = diff
      splitIdx = i + 1
    } else {
      break
    }
  }
  const left = blocks.slice(0, splitIdx)
  const right = blocks.slice(splitIdx)
  const leftSum = left.reduce((s, b) => s + b.bytes, 0)
  const ratio = Math.min(0.92, Math.max(0.08, leftSum / total))
  if (w >= h * 1.08) {
    const leftW = w * ratio
    return [
      ...layoutTreemapRects(left, x, y, leftW, h),
      ...layoutTreemapRects(right, x + leftW, y, w - leftW, h),
    ]
  }
  const topH = h * ratio
  return [
    ...layoutTreemapRects(left, x, y, w, topH),
    ...layoutTreemapRects(right, x, y + topH, w, h - topH),
  ]
}
