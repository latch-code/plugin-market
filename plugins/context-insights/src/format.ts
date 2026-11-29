import type { ContextPanelStep, SessionContext } from '@latch-code/plugin-sdk'
import type { CategoryId, Copy } from './copy.ts'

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
  }
}

export function windowReading(fmt: Formatters, used: number, size: number | undefined): string {
  return size !== undefined && size > 0 ? `${fmt.number(used)} / ${fmt.tokens(size)}` : fmt.tokens(used)
}

export function sourceLabel(t: Copy, source: Window['source']): string {
  return source === 'claude-sdk' ? t.claude : t.fromHarness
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
