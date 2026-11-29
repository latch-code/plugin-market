import type {
  ContextPanelControls,
  ContextPanelEvent,
  ContextPanelProps,
  ContextPanelStep,
  ContextPanelToolContribution,
  ContextPanelToolCount,
  PanelNode,
  PanelReact,
  PanelSetState,
  SessionContext,
} from '@latch-code/plugin-sdk'
import { copy, type Copy, type Counted, type MessagePart } from './copy.ts'
import {
  categoryParts,
  chartColors,
  formatters,
  partColor,
  requestColumn,
  seriesKeys,
  sourceLabel,
  sources,
  sum,
  sumParts,
  windowReading,
  type Formatters,
  type Part,
} from './format.ts'
import { styles } from './styles.ts'

type CountedKey = { [Key in keyof Copy]: Copy[Key] extends Counted ? Key : never }[keyof Copy]
type Window = NonNullable<SessionContext['window']>
type Breakdown = NonNullable<Window['breakdown']>
type WindowRow = SessionContext['windows'][number]
type Compaction = Extract<ContextPanelEvent, { kind: 'compaction' }>
type Row = readonly [label: string, value: PanelNode]
/** The bar chart's keyboard event, read only for the key and the focused bar. */
interface KeyEvent {
  readonly key: string
  readonly currentTarget: Element
  readonly target: EventTarget | null
  preventDefault(): void
}

/** What every section renders with: React, the controls, the copy and formatters of the locale. */
interface Env {
  h: PanelReact['createElement']
  ui: ContextPanelControls
  t: Copy
  fmt: Formatters
  fragment: PanelReact['Fragment']
  counted(key: CountedKey, n: number): string
}


function reportTime({ h, fmt }: Env, label: string | undefined, at: string): PanelNode {
  return h('p', { className: 'context-report-time' }, label, ' · ', h('time', { dateTime: at }, fmt.time(at)))
}

function countRows({ h }: Env, entries: readonly Row[], className = 'context-counts'): PanelNode {
  return h(
    'dl',
    { className },
    entries.map(([label, value]) => h('div', { key: label }, h('dt', null, label), h('dd', null, value))),
  )
}

function latestRequest(env: Env, request: NonNullable<SessionContext['request']>): PanelNode {
  const { h, t, fmt, counted } = env
  return h(
    'section',
    null,
    h('h3', null, t.recent),
    h(
      env.fragment,
      null,
      request.inputTokens !== undefined
        && h(
          'div',
          { className: 'context-legacy-request-figure' },
          h('strong', null, fmt.tokens(request.inputTokens)),
          h('span', null, t.input),
        ),
      h(
        'p',
        null,
        [
          counted('messagesCount', request.userMessages + request.assistantMessages),
          counted('toolsCount', request.tools),
          ...(request.skills ? [counted('skillsCount', request.skills)] : []),
        ].join(' · '),
      ),
      reportTime(env, t.submitted, request.at),
      h(
        'details',
        { className: 'context-request-details' },
        h('summary', null, t.detail),
        countRows(
          env,
          sources
            .slice(1)
            .map(([label, , key]): Row => [key === 'tools' ? t.tools : t[label], fmt.number(request[key!])])
            .concat([[t.images, fmt.number(request.images)]]),
        ),
        request.creator && h('p', null, t.creator),
      ),
    ),
  )
}

function windowUsage(env: Env, report: Window, breakdown: Breakdown | undefined): PanelNode {
  const { h, t, fmt } = env
  const { used, size } = report
  if (used === undefined || !(size !== undefined && size > 0)) {
    return countRows(env, [
      [t.used, used === undefined ? t.missing : fmt.tokens(used)],
      [t.capacity, size === undefined ? t.missing : fmt.tokens(size)],
    ])
  }
  const share = used / size
  const percent = fmt.percent(share)
  const value = windowReading(fmt, used, size)
  const remaining = size - used
  const unusedParts = breakdown?.categories.filter(part => part.kind === 'free' || part.kind === 'buffer')
  const includesBuffer = unusedParts?.some(part => part.kind === 'buffer' && part.tokens > 0) && sumParts(unusedParts) === remaining
  return h(
    'div',
    { className: 'context-window-figure' },
    h('div', { className: 'context-window-figures' }, h('strong', null, percent), h('span', null, t.used)),
    h(
      'span',
      {
        className: 'context-window-meter',
        role: 'meter',
        'aria-label': t.window,
        'aria-valuemin': 0,
        'aria-valuemax': size,
        'aria-valuenow': Math.min(used, size),
        'aria-valuetext': `${value} · ${percent}`,
      },
      h('span', { style: { width: `${Math.min(share, 1) * 100}%` } }),
    ),
    countRows(
      env,
      [
        [t.usedOfCapacity, value],
        [
          remaining < 0 ? t.overCapacity : t.remainingCapacity,
          h(env.fragment, null, fmt.tokens(Math.abs(remaining)), includesBuffer && h('small', null, t.includesBuffer)),
        ],
      ],
      'context-window-amounts',
    ),
  )
}

function windowParts(env: Env, parts: readonly Part[], denominator: number | undefined, className = ''): PanelNode {
  const { h, fmt } = env
  return h(
    'div',
    { className: `context-window-parts ${className}` },
    denominator && denominator > 0
      ? h(
          'div',
          { className: 'ui-share' },
          h(
            'div',
            { className: 'context-window-parts-bar', 'aria-hidden': true },
            parts
              .filter(part => part.tokens > 0)
              .map(part =>
                h('span', { key: part.label, style: { width: `${(part.tokens / denominator) * 100}%`, background: partColor(part) } }),
              ),
          ),
          h(
            'ul',
            { className: 'ui-share-parts' },
            parts.map(part =>
              h(
                'li',
                { key: part.label },
                h('i', { className: 'ui-chart-swatch', 'aria-hidden': true, style: { background: partColor(part) } }),
                h('span', { className: 'ui-share-name' }, part.label),
                h('span', { className: 'ui-share-value' }, fmt.tokens(part.tokens)),
                h('span', { className: 'ui-share-percent' }, fmt.partPercent(part.tokens / denominator)),
              ),
            ),
          ),
        )
      : countRows(
          env,
          parts.map(part => [part.label, fmt.tokens(part.tokens)]),
        ),
  )
}

function windowBreakdown(env: Env, { used, size }: Window, breakdown: Breakdown): PanelNode {
  const { h, t, fmt } = env
  const categories = breakdown.categories
  const usedParts = categoryParts(
    categories.filter(category => category.kind === 'used'),
    t,
  )
  const classified = sumParts(usedParts)
  const usedDenominator = used !== undefined && classified <= used ? used : undefined
  const usedCaption = [
    ...(used === undefined ? [] : [t.usedTotal(fmt.tokens(used))]),
    ...(classified === used ? [] : [t.classified(fmt.tokens(classified))]),
  ].join(' · ')

  const messageCategory = categories.filter(category => category.kind === 'used' && category.id === 'messages')
  const messageTotal = messageCategory.length > 0 ? sum(messageCategory.map(category => category.tokens)) : undefined
  const messageParts = Object.entries(t.messageParts).flatMap(([field, label], series): Part[] => {
    const tokens = breakdown.messageBreakdown?.[field as MessagePart]
    return tokens === undefined ? [] : [{ label, tokens, series }]
  })
  const hasMessageParts = messageParts.length > 0
  const itemized = sumParts(messageParts)
  const messageDenominator = messageTotal !== undefined && itemized <= messageTotal ? messageTotal : undefined
  if (messageDenominator !== undefined && itemized < messageDenominator) {
    messageParts.push({ label: t.unitemized, tokens: messageDenominator - itemized })
  }

  const freeParts = categoryParts(
    categories.filter(category => category.kind === 'free'),
    t,
  )
  const bufferParts = categoryParts(
    categories.filter(category => category.kind === 'buffer'),
    t,
  )
  const free = sumParts(freeParts)
  const buffer = sumParts(bufferParts)
  const capacityComplete =
    used !== undefined && size !== undefined && size > 0 && freeParts.length > 0 && bufferParts.length > 0 && used + free + buffer === size
  const capacityParts = capacityComplete
    ? [
        { label: t.used, tokens: used, series: 0 },
        { label: t.free, tokens: free },
        { label: t.buffer, tokens: buffer, series: 1 },
      ]
    : [...freeParts, ...bufferParts]
  const deferredParts = categoryParts(
    categories.filter(category => category.kind === 'deferred'),
    t,
  )
  const provider = breakdown.providerUsage

  return h(
    'section',
    { className: 'context-window-breakdown' },
    h('h3', null, t.breakdown),
    usedParts.length > 0
      && h(
        'div',
        null,
        h('h4', null, t.usedCategories),
        h('p', null, usedCaption),
        windowParts(env, usedParts, usedDenominator, 'context-window-used-parts'),
      ),
    hasMessageParts
      && h(
        'details',
        { className: 'context-window-messages' },
        h('summary', null, t.messageBreakdown),
        messageTotal !== undefined && h('p', null, t.messageTotal(fmt.tokens(messageTotal))),
        windowParts(env, messageParts, messageDenominator, 'context-window-message-parts'),
      ),
    capacityParts.length > 0
      && h(
        'div',
        null,
        h('h4', null, t.capacityParts),
        size !== undefined && h('p', null, t.capacityTotal(fmt.tokens(size))),
        windowParts(env, capacityParts, capacityComplete ? size : undefined, 'context-window-capacity-parts'),
      ),
    deferredParts.length > 0
      && h('div', null, h('h4', null, t.deferred), h('p', null, t.deferredNote), windowParts(env, deferredParts, undefined)),
    provider
      && h(
        'div',
        null,
        h('h4', null, t.providerUsage),
        h('p', null, t.providerSource),
        countRows(
          env,
          [
            [t.providerInput, fmt.number(provider.inputTokens)],
            [t.providerOutput, fmt.number(provider.outputTokens)],
          ],
          'context-window-provider-counts',
        ),
      ),
  )
}
function windowChoices(
  { h, t, fmt, counted }: Env,
  rows: readonly WindowRow[],
  chosen: WindowRow | undefined,
  select: (row: WindowRow) => void,
  resets: ReadonlySet<number>,
  completedCompactions: ReadonlySet<string>,
): PanelNode {
  return h(
    'ol',
    { className: 'context-window-choices' },
    rows.map(row => {
      const { turn, window, delta } = row
      const title = h(
        'span',
        { className: 'context-window-turn' },
        counted('turn', turn.number),
        completedCompactions.has(turn.ref) && h('span', { className: 'window-compaction-badge' }, t.compacted),
      )
      return h(
        'li',
        { key: turn.ref },
        resets.has(turn.number) && h('div', { className: 'context-window-reset' }, t.reset),
        window
          ? h(
              'button',
              { type: 'button', className: 'context-window-choice', 'aria-pressed': row === chosen, onClick: () => select(row) },
              title,
              h('span', null, windowReading(fmt, window.used, window.size)),
              window.size! > 0
                && h(
                  'span',
                  { className: 'context-window-choice-meter', 'aria-hidden': true },
                  h('span', { style: { width: `${Math.min(window.used / window.size!, 1) * 100}%` } }),
                ),
              delta !== undefined && h('small', null, t.windowDelta(fmt.signedTokens(delta))),
            )
          : h('div', { className: 'context-window-missing' }, title, h('span', null, t.missing)),
      )
    }),
  )
}

function compactionHistory(env: Env, events: readonly Compaction[], revealTurn: ((ref: string) => void) | undefined): PanelNode {
  const { h, ui, t, fmt, counted } = env
  return h(
    'section',
    { className: 'context-compactions' },
    h('h3', null, t.compaction),
    h(
      'ul',
      null,
      events.toReversed().map(({ at, turn, source, status, trigger, beforeTokens, afterTokens, durationMs }, index) => {
        const readings: Row[] = []
        if (beforeTokens !== undefined) readings.push([t.before, fmt.tokens(beforeTokens)])
        if (afterTokens !== undefined) readings.push([t.after, fmt.tokens(afterTokens)])
        if (durationMs !== undefined) readings.push([t.compactionDuration, fmt.duration(durationMs)])
        return h(
          'li',
          { key: `${at}-${index}` },
          h(
            'div',
            { className: 'context-section-heading' },
            h('strong', null, t.compactionStatus[status]),
            h('time', { dateTime: at }, fmt.time(at)),
          ),
          h(
            'p',
            null,
            [sourceLabel(t, source), ...(trigger ? [t[trigger]] : []), ...(turn ? [counted('turn', turn.number)] : [])].join(' · '),
          ),
          readings.length > 0 && countRows(env, readings),
          turn && revealTurn && h(ui.Button, { variant: 'ghost', onClick: () => revealTurn(turn.ref) }, counted('viewTurn', turn.number)),
        )
      }),
    ),
  )
}

function windowHistory(
  env: Env,
  { window: latest, windows, events = [] }: SessionContext,
  revealTurn: ((ref: string) => void) | undefined,
  pinned: string | undefined,
  setPinned: PanelSetState<string | undefined>,
): PanelNode {
  const { h, ui, t, fmt, fragment, counted } = env
  const reports = windows.filter(row => row.window)
  const latestSample = reports.at(-1)
  const pinnedSample = reports.find(row => row.turn.ref === pinned)
  const latestReading = latestSample?.window
  const sameLatest =
    latestReading
    && latest
    && latestReading.at === latest.at
    && latestReading.used === latest.used
    && latestReading.size === latest.size
    && latestReading.source === latest.source
    && latestReading.epoch === latest.epoch
  const chosen = pinnedSample ?? (!latest || sameLatest ? latestSample : undefined)
  const report = pinnedSample?.window ?? latest ?? latestReading
  const focusedTurn = chosen?.turn
  const breakdown = report?.source === 'claude-sdk' ? (chosen?.window?.breakdown ?? report.breakdown) : undefined
  const resets = new Set(events.flatMap(event => (event.kind === 'reset' && event.turn ? [event.turn.number] : [])))
  const compactions = events.filter(event => event.kind === 'compaction')
  const completedCompactions = new Set(compactions.flatMap(event => (event.status === 'completed' && event.turn ? [event.turn.ref] : [])))
  const largestGrowth = reports.reduce<WindowRow | undefined>((largest, row) => (row.delta! > (largest?.delta ?? 0) ? row : largest), undefined)
  const points = windows.flatMap(({ turn, window, delta }, index) => {
    const point = { key: turn.ref, label: fmt.number(turn.number), title: counted('turn', turn.number), value: window?.used }
    return window && windows[index - 1]?.window && delta === undefined ? [{ key: `gap-${turn.ref}`, label: '' }, point] : [point]
  })
  const firstRecent = reports.length > 3 ? Math.max(0, windows.indexOf(reports.at(-3)!)) : 0
  const choose = (row: WindowRow) => setPinned(row === latestSample && (!latest || sameLatest) ? undefined : row.turn.ref)
  const selected = (rows: readonly WindowRow[]) => windowChoices(env, rows, chosen, choose, resets, completedCompactions)
  const windowSource = report && [sourceLabel(t, report.source), ...(report.configuredSize ? [t.configuredWindow] : [])].join(' · ')
  const showHistory = reports.length > 0 && (windows.length > 1 || (latest && !sameLatest))
  return h(
    fragment,
    null,
    h(
      'section',
      { className: 'context-window-overview' },
      h(
        'header',
        { className: 'context-section-heading' },
        h('h3', null, t.window),
        focusedTurn
          && h(
            'span',
            { className: 'context-window-turn' },
            counted('turn', focusedTurn.number),
            !showHistory && resets.has(focusedTurn.number) && h('span', null, t.reset),
            !showHistory && completedCompactions.has(focusedTurn.ref) && h('span', { className: 'window-compaction-badge' }, t.compacted),
          ),
      ),
      report ? h(fragment, null, windowUsage(env, report, breakdown), reportTime(env, windowSource, report.at)) : h('p', null, t.noWindow),
      ((focusedTurn && revealTurn) || pinnedSample)
        && h(
          'div',
          { className: 'context-window-actions' },
          focusedTurn
            && revealTurn
            && h(ui.Button, { variant: 'ghost', onClick: () => revealTurn(focusedTurn.ref) }, counted('viewTurn', focusedTurn.number)),
          pinnedSample && h(ui.Button, { variant: 'ghost', onClick: () => setPinned(undefined) }, t.latestWindow),
        ),
    ),
    showHistory
      && h(
        'section',
        { className: 'context-window-history' },
        h(
          'header',
          { className: 'context-section-heading' },
          h('h3', null, t.windowHistory),
          h('span', null, counted('reportCount', reports.length)),
        ),
        reports.length >= 3
          && h(
            fragment,
            null,
            h('p', { className: 'window-plot-unit', 'aria-hidden': true }, t.usedTokens),
            h(ui.LineChart, { points, label: t.usedTokens, format: fmt.chartTokens, height: 100 }),
          ),
        largestGrowth
          && h(
            'div',
            { className: 'context-window-growth' },
            h('span', null, t.largestWindowGrowth),
            h(
              ui.Button,
              { variant: 'ghost', onClick: () => (revealTurn ? revealTurn(largestGrowth.turn.ref) : choose(largestGrowth)) },
              counted(revealTurn ? 'viewTurn' : 'turn', largestGrowth.turn.number),
              ' · ',
              fmt.signedTokens(largestGrowth.delta!),
            ),
          ),
        firstRecent > 0 && h('details', null, h('summary', null, t.older), selected(windows.slice(0, firstRecent))),
        selected(windows.slice(firstRecent)),
      ),
    report && breakdown && windowBreakdown(env, report, breakdown),
    compactions.length > 0 && compactionHistory(env, compactions, revealTurn),
  )
}

function requestSummary({ h, t, fmt, fragment }: Env, step: ContextPanelStep, previous: ContextPanelStep | undefined, values: number[]): PanelNode {
  const largest = Math.max(...values)
  const complete =
    !step.freshContext && previous && previous.sequence + 1 === step.sequence && !step.unmeasuredTools && !previous.unmeasuredTools
  const changes = complete ? requestColumn(previous!).values.map((value, index) => values[index] - value) : undefined
  const gain = changes && Math.max(...changes)
  const driver = gain! > 0 ? gain : changes && Math.min(...changes)
  const group = changes && driver ? t[seriesKeys[changes.indexOf(driver)]] : undefined
  return h(
    'dl',
    { className: 'context-request-summary' },
    largest > 0
      && h('div', null, h('dt', null, t.biggest), h('dd', null, t[seriesKeys[values.indexOf(largest)]], ' · ', fmt.exactBytes(largest))),
    changes
      && h(
        'div',
        null,
        group && driver
          ? h(
              fragment,
              null,
              h('dt', null, driver > 0 ? t.growth : t.reduction),
              h('dd', null, driver > 0 ? t.grew(group, fmt.exactBytes(driver)) : t.shrank(group, fmt.exactBytes(-driver))),
            )
          : h(fragment, null, h('dt', null, t.change), h('dd', null, t.unchanged)),
        h('dd', { className: 'context-net-change' }, t.net(fmt.signedBytes(sum(changes)))),
      ),
  )
}

function requestToolResults(
  { h, t, fmt }: Env,
  contributions: ContextPanelStep['toolContributions'],
  revealTool: ((ref: string) => void) | undefined,
): PanelNode {
  if (!contributions) return null
  const { largest } = contributions
  const refs = new Set(largest.flatMap(row => (row.toolRef ? [row.toolRef] : [])))
  const added = contributions.added.filter(row => !row.toolRef || !refs.has(row.toolRef))
  if (!largest.length && !added.length) return null
  const rows = (entries: readonly ContextPanelToolContribution[]) =>
    h(
      'ul',
      { className: 'context-tool-result-rows' },
      entries.map(({ bytes, inclusion, name = t.unnamed, toolRef }, index) => {
        const children = [h('bdi', null, name), h('span', null, fmt.exactBytes(bytes), ' · ', t.inclusion[inclusion])]
        return h(
          'li',
          { key: toolRef ?? index },
          toolRef && revealTool
            ? h(
                'button',
                {
                  type: 'button',
                  className: 'context-tool-result-link',
                  'aria-label': t.viewTool(name),
                  onClick: () => revealTool(toolRef),
                },
                ...children,
              )
            : h('div', { className: 'context-tool-result' }, ...children),
        )
      }),
    )
  return h(
    'section',
    { className: 'context-request-tools' },
    h('h3', null, t.requestTools),
    largest.length > 0 && h('div', null, h('h4', null, t.largest), rows(largest)),
    added.length > 0 && h('div', null, h('h4', null, added.length === contributions.added.length ? t.added : t.additional), rows(added)),
  )
}

function requestDetails({ h, t, fmt }: Env, step: ContextPanelStep): PanelNode {
  const row = (label: string, count: string, bytes: string) => h('tr', { key: label }, h('th', { scope: 'row' }, label), h('td', null, count), h('td', null, bytes))
  return h(
    'details',
    { className: 'context-request-details' },
    h('summary', null, t.detail),
    h(
      'table',
      null,
      h(
        'thead',
        null,
        h(
          'tr',
          null,
          [t.source, t.items, t.bytes].map(label => h('th', { key: label, scope: 'col' }, label)),
        ),
      ),
      h(
        'tbody',
        null,
        sources.map(([label, field, count]) => row(t[label], count ? fmt.number(step[count]) : '—', fmt.number(step.bytes[field]))),
        row(t.images, fmt.number(step.images), '—'),
      ),
    ),
    h('p', null, t.note, step.creator && ` · ${t.creator}`),
  )
}

function requestHistory(
  env: Env,
  steps: readonly ContextPanelStep[],
  revealTurn: ((ref: string) => void) | undefined,
  revealTool: ((ref: string) => void) | undefined,
  pinned: number | undefined,
  setPinned: PanelSetState<number | undefined>,
): PanelNode {
  const { h, ui, t, fmt, fragment, counted } = env
  const last = steps.length - 1
  const selectedIndex = pinned === undefined ? last : steps.findIndex(step => step.sequence === pinned)
  const index = selectedIndex === -1 ? last : selectedIndex
  const step = steps[index]
  const columns = steps.map(item => requestColumn(item, counted('sequence', item.sequence)))
  const column = columns[index]
  const series = seriesKeys.map(key => t[key])
  const select = (target: number) => setPinned(target === last ? undefined : steps[target].sequence)
  const navButton = (label: string, glyph: string, disabled: boolean, onClick: () => void) =>
    h(
      ui.Button,
      {
        variant: 'ghost',
        size: 'sm',
        disabled,
        onClick,
        'aria-label': label,
      },
      h('span', { 'aria-hidden': true }, glyph),
    )
  const move = (event: KeyEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(event.currentTarget.querySelectorAll<SVGGElement>('g[role="button"]'))
    const focused = buttons.indexOf(event.target as SVGGElement)
    if (focused === -1) return
    event.preventDefault()
    const targets: Record<string, number> = { Home: 0, End: last, ArrowLeft: Math.max(0, focused - 1), ArrowRight: Math.min(last, focused + 1) }
    const target = targets[event.key]
    select(target)
    buttons[target]?.focus()
  }
  // A completed request has no status words: the lookup gives nothing and the filter drops it.
  const statusWord = (t as unknown as Partial<Record<string, string>>)[step.status]
  const status = [statusWord, step.toolCalls ? counted('callsRequested', step.toolCalls) : undefined].filter(Boolean).join(' · ')
  return h(
    fragment,
    null,
    h(
      'section',
      { className: 'context-history' },
      h(
        'header',
        { className: 'context-heading' },
        h('h3', null, t.trend),
        h('span', null, counted(steps[0].sequence > 1 ? 'retained' : 'requests', steps.length)),
      ),
      h(
        'div',
        { className: 'context-history-figure' },
        h('strong', null, fmt.exactBytes(sum(column.values))),
        h('span', null, t.textInput),
      ),
      (step.freshContext || step.sequence === 1) && h('p', { className: 'context-history-marker' }, step.freshContext ? t.reset : t.first),
      h(
        'div',
        { onKeyDown: move },
        h(ui.BarChart, {
          label: t.trend,
          columns,
          series,
          selected: column.key,
          format: fmt.bytes,
          height: 128,
          onSelect: key => select(key === undefined ? last : columns.findIndex(item => item.key === key)),
        }),
      ),
      h(
        'div',
        { className: 'context-step-nav' },
        h(
          'div',
          { className: 'context-step-selector' },
          navButton(t.prev, '‹', index === 0, () => select(index - 1)),
          h('span', { 'aria-live': 'polite' }, column.title),
          navButton(t.next, '›', index === last, () => select(index + 1)),
        ),
        index < last ? h(ui.Button, { variant: 'ghost', onClick: () => select(last) }, t.latest) : h('span', null, t.latestMark),
      ),
    ),
    h(
      'section',
      { 'aria-label': t.composition, className: 'context-composition' },
      h('header', { className: 'context-heading' }, h('h3', null, t.composition), h('time', { dateTime: step.at }, fmt.time(step.at))),
      requestSummary(env, step, steps[index - 1], column.values),
      h(ui.ShareBar, {
        label: t.composition,
        parts: seriesKeys.map((key, part) => ({ key, label: t[key], name: t[key], value: column.values[part] })),
        format: fmt.bytes,
      }),
      step.unmeasuredTools! > 0 && h('p', { className: 'context-request-note' }, counted('partial', step.unmeasuredTools!)),
      countRows(
        env,
        [
          [t.input, step.inputTokens === undefined ? t.missing : fmt.number(step.inputTokens)],
          [t.output, step.outputTokens === undefined ? t.missing : fmt.number(step.outputTokens)],
          [t.duration, step.durationMs === undefined ? (step.status === 'running' ? t.running : t.missing) : fmt.duration(step.durationMs)],
        ],
        'context-metrics',
      ),
      status && h('p', { className: 'context-request-note' }, status),
      h(
        'div',
        { className: 'context-request-actions' },
        requestDetails(env, step),
        step.turn
          && revealTurn
          && h(ui.Button, { variant: 'ghost', onClick: () => revealTurn(step.turn!.ref) }, counted('viewTurn', step.turn!.number)),
      ),
    ),
    requestToolResults(env, step.toolContributions, revealTool),
  )
}

function toolActivity(env: Env, { total, failures, groups }: SessionContext['tools']): PanelNode {
  const { h, t, fmt, counted } = env
  const visible = groups.length > 4 ? groups.slice(0, 3) : groups
  const rest = groups.slice(visible.length)
  const restCalls = sum(rest.map(tool => tool.calls))
  const restFailures = sum(rest.map(tool => tool.failed))
  const segments = visible.map((tool, i) => ({ calls: tool.calls, color: chartColors[i] }))
  if (rest.length) segments.push({ calls: restCalls, color: 'var(--faint)' })
  const toolRows = (rows: readonly ContextPanelToolCount[], grouped = false) =>
    h(
      'ul',
      { className: 'context-tool-rows' },
      rows.map((tool, i) => {
        const duration = tool.longestMs >= 1000 ? t.longest(fmt.duration(tool.longestMs)) : ''
        const name = tool.name || t.unknownTool
        return h(
          'li',
          { key: tool.name },
          h('i', { className: 'ui-chart-swatch', 'aria-hidden': true, style: { background: grouped ? 'var(--faint)' : chartColors[i] } }),
          h('bdi', { title: name }, name),
          h('strong', null, counted('callCount', tool.calls)),
          h('span', { className: 'context-tool-share' }, fmt.partPercent(tool.calls / total)),
          (tool.failed > 0 || duration)
            && h(
              'small',
              null,
              tool.failed > 0 && h('span', { className: 'context-tool-failed-count' }, counted('failures', tool.failed)),
              tool.failed > 0 && duration && ' · ',
              duration,
            ),
        )
      }),
    )
  return h(
    'section',
    { className: 'context-tool-activity' },
    h(
      'header',
      { className: 'context-heading' },
      h('h3', null, t.toolActivity),
      total > 0 && h('span', null, counted('calls', total), failures > 0 && ` · ${counted('failures', failures)}`),
    ),
    total > 0
      ? h(
          env.fragment,
          null,
          h(
            'div',
            { className: 'context-tool-composition', 'aria-hidden': true },
            segments.map(({ calls, color }) => h('span', { key: color, style: { width: `${(100 * calls) / total}%`, background: color } })),
          ),
          toolRows(visible),
        )
      : h('p', null, t.noCalls),
    rest.length > 0
      && h(
        'details',
        null,
        h(
          'summary',
          null,
          counted('more', rest.length),
          ' · ',
          counted('callCount', restCalls),
          ' · ',
          fmt.partPercent(restCalls / total),
          restFailures > 0 && h('span', { className: 'context-tool-failed-count' }, ' · ', counted('failures', restFailures)),
        ),
        toolRows(rest, true),
      ),
  )
}

/** The workbench supplies the current session's projected statistics, React and chart controls. */
export default function ContextInsights({ react, ui, locale = 'zh-CN', context, revealTurn, revealTool }: ContextPanelProps): PanelNode {
  const { createElement: h, Fragment: fragment } = react
  const [pinned, setPinned] = react.useState<number>()
  const [pinnedWindow, setPinnedWindow] = react.useState<string>()
  const t = copy[locale] ?? copy['zh-CN']
  const fmt = formatters(locale)
  const env: Env = { h, ui, t, fmt, fragment, counted: (key, n) => t[key](fmt.number(n), n) }
  // A legacy workbench supplied these optional measurements before it supplied the Harness kind.
  const hasRequests = context?.steps.length > 0 || context?.request !== undefined
  const showWindows =
    context
    && (context.kind === 'harness'
      || !hasRequests
      || context.window
      || context.windows.length
      || context.events?.some(event => event.kind === 'compaction'))
  const fresh = context && context.steps.length === 0 && context.windows.length === 0 && context.freshAt
  return h(
    'div',
    { className: 'context-insights' },
    h('style', null, styles),
    context
      ? h(
          fragment,
          null,
          context.steps.length > 0
            ? requestHistory(env, context.steps, revealTurn, revealTool, pinned, setPinned)
            : context.request && latestRequest(env, context.request),
          showWindows && windowHistory(env, context, revealTurn, pinnedWindow, setPinnedWindow),
          fresh && h('section', null, h('h3', null, t.record), reportTime(env, t.fresh, fresh)),
          toolActivity(env, context.tools),
        )
      : h('p', null, t.unavailable),
  )
}
