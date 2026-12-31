import type { ContextPanelControls, ContextPanelToolCount, PanelNode, PanelReact, PanelSetState } from '@latch-code/plugin-sdk'
import type { Copy, Counted } from './copy.ts'
import {
  chartColors,
  stepColumns,
  sum,
  timingShareParts,
  tokenShareParts,
  tokenSourceLabel,
  windowReading,
  type Formatters,
} from './format.ts'
import type {
  InsightsCommands,
  InsightsContext,
  InsightsFiles,
  InsightsSubagent,
  InsightsToolDetail,
  InsightsVitals,
  InsightsWindowStep,
} from './types.ts'

export type CountedKey = { [Key in keyof Copy]: Copy[Key] extends Counted ? Key : never }[keyof Copy]

export interface Env {
  h: PanelReact['createElement']
  react: PanelReact
  ui: ContextPanelControls
  t: Copy
  fmt: Formatters
  fragment: PanelReact['Fragment']
  counted(key: CountedKey, n: number): string
}

interface KeyEvent {
  readonly key: string
  readonly currentTarget: Element
  readonly target: EventTarget | null
  preventDefault(): void
}

export function vitalsSection(env: Env, vitals: InsightsVitals | undefined): PanelNode {
  if (!vitals) return null
  const { h, ui, t, fmt } = env
  const hasTokens = vitals.tokens !== undefined && vitals.tokens.totalTokens > 0
  const hasTiming = vitals.timing !== undefined && vitals.timing.activeMs > 0
  const hasActivity =
    hasTokens
    || hasTiming
    || vitals.turns > 0
    || vitals.steps > 0
    || vitals.toolCalls > 0
    || vitals.subagents > 0
    || vitals.compactions > 0
  if (!hasActivity) return null

  const kpis: Array<readonly [string, string]> = [
    [t.turnsLabel, fmt.number(vitals.turns)],
    [t.stepsLabel, fmt.number(vitals.steps)],
    [t.toolCallsLabel, fmt.number(vitals.toolCalls)],
  ]
  if (vitals.skills > 0) kpis.push([t.skills, fmt.number(vitals.skills)])
  if (vitals.subagents > 0) kpis.push([t.subagentsLabel, fmt.number(vitals.subagents)])
  if (vitals.compactions > 0) kpis.push([t.compactionsLabel, fmt.number(vitals.compactions)])
  if (vitals.resets > 0) kpis.push([t.resetsLabel, fmt.number(vitals.resets)])

  const tokenParts = hasTokens ? tokenShareParts(vitals.tokens!, t) : []
  const timingParts = hasTiming ? timingShareParts(vitals.timing!, t) : []

  return h(
    'section',
    { className: 'context-vitals-section' },
    h('header', { className: 'context-heading' }, h('h3', null, t.vitalsTitle)),
    h(
      'dl',
      { className: 'context-kpi-grid' },
      kpis.map(([label, value]) => h('div', { key: label, className: 'context-kpi-card' }, h('dt', null, label), h('dd', null, value))),
    ),
    (tokenParts.length > 0 || timingParts.length > 0)
      && h(
        'div',
        { className: 'context-vitals-split' },
        tokenParts.length > 0
          && vitals.tokens
          && h(
            'div',
            { className: 'context-subcard' },
            h(
              'div',
              { className: 'context-subcard-head' },
              h('h4', null, t.tokenComposition),
              h('span', null, tokenSourceLabel(t, vitals.tokens.source)),
            ),
            h(
              'div',
              { className: 'context-subcard-hero' },
              h('strong', null, fmt.tokens(vitals.tokens.totalTokens)),
              vitals.tokens.cacheHitRatio !== undefined
                && h('span', { className: 'context-badge context-badge-ok' }, t.cacheHit(fmt.partPercent(vitals.tokens.cacheHitRatio))),
              vitals.cost
                && h(
                  'span',
                  { className: 'context-badge', title: t.costNote },
                  `${t.reportedCost} ${fmt.cost(vitals.cost.amount, vitals.cost.currency)}`,
                ),
            ),
            h(ui.ShareBar, {
              label: t.tokenComposition,
              parts: tokenParts,
              format: fmt.chartTokens,
            }),
          ),
        timingParts.length > 0
          && vitals.timing
          && h(
            'div',
            { className: 'context-subcard' },
            h(
              'div',
              { className: 'context-subcard-head' },
              h('h4', null, t.timingTitle),
              vitals.timing.outputTokensPerSec !== undefined
                && h('span', { className: 'context-badge' }, t.streamRate(fmt.decimal(vitals.timing.outputTokensPerSec))),
            ),
            h(
              'div',
              { className: 'context-subcard-hero' },
              h('strong', null, fmt.duration(vitals.timing.activeMs)),
              h('span', null, t.activeTime),
            ),
            h(ui.ShareBar, {
              label: t.timingTitle,
              parts: timingParts,
              format: fmt.duration,
            }),
          ),
      ),
  )
}

export interface StepTimelineState {
  readonly mode: 'total' | 'delta'
  readonly setMode: PanelSetState<'total' | 'delta'>
  readonly pinnedSeq: number | undefined
  readonly setPinnedSeq: PanelSetState<number | undefined>
}

export function stepTimelineSection(
  env: Env,
  steps: readonly InsightsWindowStep[] | undefined,
  revealTurn: ((ref: string) => void) | undefined,
  state: StepTimelineState,
): PanelNode {
  const { h, ui, t, fmt, counted } = env
  const { mode, setMode, pinnedSeq, setPinnedSeq } = state
  if (!steps || steps.length < 2) return null

  const hasDeltas = steps.some(step => step.delta !== undefined && step.delta !== 0)
  const activeMode = mode === 'delta' && !hasDeltas ? 'total' : mode
  const lastIndex = steps.length - 1
  const matched = pinnedSeq === undefined ? -1 : steps.findIndex(step => step.sequence === pinnedSeq)
  const index = matched < 0 ? lastIndex : matched
  const current = steps[index]!

  const titleFor = (step: InsightsWindowStep) =>
    step.turn && step.stepInTurn !== undefined
      ? `${counted('stepLabel', step.sequence)}（${t.turnStep(fmt.number(step.turn.number), fmt.number(step.stepInTurn))}）`
      : counted('stepLabel', step.sequence)

  const columns = stepColumns(steps, activeMode, titleFor)
  const hasCachedSeries = activeMode === 'total' && columns.some(col => col.values.length > 1)
  const normalizedColumns =
    activeMode === 'total' && hasCachedSeries
      ? columns.map(col => (col.values.length === 1 ? { ...col, values: [0, col.values[0]!] } : col))
      : columns
  const series =
    activeMode === 'delta'
      ? [t.stepIncrease, t.stepDecrease]
      : hasCachedSeries
        ? [t.cacheRead, t.uncachedInput]
        : [t.usedTokens]

  const selectIndex = (target: number) => setPinnedSeq(target === lastIndex ? undefined : steps[target]?.sequence)
  const move = (event: KeyEvent) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
    const buttons = Array.from(event.currentTarget.querySelectorAll<SVGGElement>('g[role="button"]'))
    const focused = buttons.indexOf(event.target as SVGGElement)
    if (focused === -1) return
    event.preventDefault()
    const targets: Record<string, number> = {
      Home: 0,
      End: lastIndex,
      ArrowLeft: Math.max(0, focused - 1),
      ArrowRight: Math.min(lastIndex, focused + 1),
    }
    const target = targets[event.key]!
    selectIndex(target)
    buttons[target]?.focus()
  }

  const used = current.used ?? current.usage?.inputTokens
  return h(
    'section',
    { className: 'context-step-timeline context-span-full' },
    h(
      'header',
      { className: 'context-heading' },
      h(
        'div',
        { className: 'context-title-row' },
        h('h3', null, t.stepTimeline),
        h('span', null, counted('stepCount', steps.length)),
      ),
      hasDeltas
        && h(
          'div',
          { className: 'context-mode-switch', role: 'group', 'aria-label': t.stepTimeline },
          (['total', 'delta'] as const).map(option =>
            h(
              'button',
              {
                key: option,
                type: 'button',
                className: 'context-pill',
                'aria-pressed': activeMode === option,
                onClick: () => setMode(option),
              },
              option === 'total' ? t.modeTotal : t.modeDelta,
            ),
          ),
        ),
    ),
    h(
      'div',
      { onKeyDown: move },
      h(ui.BarChart, {
        label: t.stepTimeline,
        columns: normalizedColumns,
        series,
        selected: String(current.sequence),
        format: fmt.chartTokens,
        height: 120,
        onSelect: key => selectIndex(key === undefined ? lastIndex : normalizedColumns.findIndex(col => col.key === key)),
      }),
    ),
    h(
      'div',
      { className: 'context-step-detail' },
      h(
        'div',
        { className: 'context-step-detail-head' },
        h(
          'div',
          { className: 'context-title-row' },
          h('strong', null, counted('stepLabel', current.sequence)),
          current.turn
            && current.stepInTurn !== undefined
            && h('span', null, t.turnStep(fmt.number(current.turn.number), fmt.number(current.stepInTurn))),
          current.freshContext && h('span', { className: 'context-badge' }, t.reset),
          current.compacted && h('span', { className: 'context-badge' }, t.compacted),
        ),
        h('time', { dateTime: current.at }, fmt.time(current.at)),
      ),
      h(
        'div',
        { className: 'context-step-detail-figures' },
        used !== undefined && h('span', { className: 'context-step-reading' }, windowReading(fmt, used, current.size)),
        current.delta !== undefined
          && h(
            'span',
            { className: current.delta > 0 ? 'context-delta-up' : 'context-delta-down' },
            fmt.signedTokens(current.delta),
          ),
        current.durationMs !== undefined && h('span', null, fmt.duration(current.durationMs)),
        current.toolCalls !== undefined && current.toolCalls > 0 && h('span', null, counted('callCount', current.toolCalls)),
      ),
      current.usage
        && h(
          'p',
          { className: 'context-step-tokens' },
          [
            `${t.input} ${fmt.number(current.usage.inputTokens)}`,
            ...(current.usage.cacheReadTokens !== undefined ? [`${t.cacheRead} ${fmt.number(current.usage.cacheReadTokens)}`] : []),
            `${t.output} ${fmt.number(current.usage.outputTokens)}`,
            ...(current.usage.reasoningTokens !== undefined && current.usage.reasoningTokens > 0
              ? [`${t.reasoning} ${fmt.number(current.usage.reasoningTokens)}`]
              : []),
          ].join(' · '),
        ),
      ((current.turn && revealTurn) || index < lastIndex)
        && h(
          'div',
          { className: 'context-window-actions' },
          current.turn
            && revealTurn
            && h(
              ui.Button,
              { variant: 'ghost', size: 'sm', onClick: () => revealTurn(current.turn!.ref) },
              counted('locateTurn', current.turn.number),
            ),
          index < lastIndex
            && h(ui.Button, { variant: 'ghost', size: 'sm', onClick: () => selectIndex(lastIndex) }, t.returnLatestStep),
        ),
    ),
  )
}

export function toolActivitySection(
  env: Env,
  tools: InsightsContext['tools'],
  toolDetails: readonly InsightsToolDetail[] | undefined,
  revealTool: ((ref: string) => void) | undefined,
): PanelNode {
  const { h, t, fmt, counted } = env
  const { total, failures } = tools
  const sourceRows: ReadonlyArray<ContextPanelToolCount | InsightsToolDetail> =
    toolDetails && toolDetails.length > 0 ? toolDetails : tools.groups
  const visible = sourceRows.length > 4 ? sourceRows.slice(0, 3) : sourceRows
  const rest = sourceRows.slice(visible.length)
  const restCalls = sum(rest.map(tool => tool.calls))
  const restFailures = sum(rest.map(tool => tool.failed))
  const segments = visible.map((tool, i) => ({ calls: tool.calls, color: chartColors[i]! }))
  if (rest.length) segments.push({ calls: restCalls, color: 'var(--faint)' })

  const isDetail = (row: ContextPanelToolCount | InsightsToolDetail): row is InsightsToolDetail => 'totalMs' in row

  const toolRows = (rows: ReadonlyArray<ContextPanelToolCount | InsightsToolDetail>, grouped = false) =>
    h(
      'ul',
      { className: 'context-tool-rows' },
      rows.map((tool, i) => {
        const duration = tool.longestMs >= 1000 ? t.longest(fmt.duration(tool.longestMs)) : ''
        const totalDuration =
          isDetail(tool) && tool.calls > 1 && tool.totalMs >= 1000 && tool.totalMs > tool.longestMs
            ? t.totalTime(fmt.duration(tool.totalMs))
            : ''
        const name = tool.name || t.unknownTool
        const detail = isDetail(tool) ? tool : undefined
        const showFailedJump = Boolean(revealTool && detail?.failedRef && tool.failed > 0)
        const showSlowestJump = Boolean(revealTool && detail?.longestRef && tool.longestMs >= 1000)
        return h(
          'li',
          { key: `${tool.name}-${i}` },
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
          (totalDuration || showFailedJump || showSlowestJump)
            && h(
              'div',
              { className: 'context-tool-jumps' },
              totalDuration && h('span', { className: 'context-tool-total-ms' }, totalDuration),
              showFailedJump
                && h(
                  'button',
                  {
                    type: 'button',
                    className: 'context-inline-jump context-inline-jump-err',
                    onClick: () => revealTool!(detail!.failedRef!),
                  },
                  t.jumpFailed,
                ),
              showSlowestJump
                && h(
                  'button',
                  {
                    type: 'button',
                    className: 'context-inline-jump',
                    onClick: () => revealTool!(detail!.longestRef!),
                  },
                  t.jumpSlowest,
                ),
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
            segments.map(({ calls, color }, idx) =>
              h('span', { key: `${color}-${idx}`, style: { width: `${(100 * calls) / total}%`, background: color } }),
            ),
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

export interface CommandsFilterState {
  readonly statusFilter: 'all' | 'failed' | 'slow'
  readonly setStatusFilter: PanelSetState<'all' | 'failed' | 'slow'>
  readonly programFilter: string | undefined
  readonly setProgramFilter: PanelSetState<string | undefined>
}

export function commandsSection(
  env: Env,
  commands: InsightsCommands | undefined,
  revealTool: ((ref: string) => void) | undefined,
  state: CommandsFilterState,
): PanelNode {
  const { h, t, fmt, counted } = env
  const { statusFilter, setStatusFilter, programFilter, setProgramFilter } = state
  if (!commands || commands.runs === 0) return null

  const activeStatus =
    (statusFilter === 'failed' && commands.failed === 0) || (statusFilter === 'slow' && commands.slow === 0) ? 'all' : statusFilter
  const activeProgram = commands.programs.some(p => p.name === programFilter) ? programFilter : undefined

  const filtered = commands.records.filter(run => {
    if (activeStatus === 'failed' && run.status !== 'failed') return false
    if (activeStatus === 'slow' && (run.durationMs ?? 0) < 5_000) return false
    if (activeProgram && run.program !== activeProgram) return false
    return true
  })

  const renderRows = (rows: typeof filtered) =>
    h(
      'div',
      { className: 'context-activity-rows' },
      rows.map((run, idx) => {
        const inner = [
          h(
            'div',
            { key: 'top', className: 'context-activity-row-head' },
            h(
              'span',
              { className: 'context-title-row' },
              h('span', {
                className: `context-status-dot context-status-${run.status}`,
                'aria-hidden': true,
              }),
              run.program && h('span', { className: 'context-code-tag' }, run.program),
              run.exitCode !== undefined
                && run.exitCode !== 0
                && h('span', { className: 'context-badge context-badge-err' }, t.exitCode(fmt.number(run.exitCode))),
            ),
            h(
              'span',
              { className: 'context-activity-meta' },
              [
                ...(run.durationMs !== undefined ? [fmt.duration(run.durationMs)] : []),
                ...(run.turn ? [counted('turn', run.turn.number)] : []),
              ].join(' · '),
            ),
          ),
          run.command && h('code', { key: 'cmd', className: 'context-command-preview' }, run.command),
        ]
        return revealTool
          ? h(
              'button',
              {
                key: `${run.toolRef}-${idx}`,
                type: 'button',
                className: 'context-activity-button',
                onClick: () => revealTool(run.toolRef),
              },
              ...inner,
            )
          : h('div', { key: `${run.toolRef}-${idx}`, className: 'context-activity-static' }, ...inner)
      }),
    )

  const summaryParts = [
    counted('commandRuns', commands.runs),
    ...(commands.failed > 0 ? [counted('failures', commands.failed)] : []),
    ...(commands.slow > 0 ? [counted('slowCommands', commands.slow)] : []),
    ...(commands.totalMs >= 1000 ? [t.totalTime(fmt.duration(commands.totalMs))] : []),
  ]

  return h(
    'section',
    { className: 'context-commands' },
    h(
      'header',
      { className: 'context-heading' },
      h('h3', null, t.commandsTitle),
      h('span', null, summaryParts.join(' · ')),
    ),
    (commands.programs.length > 0 || commands.failed > 0 || commands.slow > 0)
      && h(
        'div',
        { className: 'context-filter-bar' },
        (commands.failed > 0 || commands.slow > 0)
          && h(
            'div',
            { className: 'context-pills' },
            h(
              'button',
              {
                type: 'button',
                className: 'context-pill',
                'aria-pressed': activeStatus === 'all' && !activeProgram,
                onClick: () => {
                  setStatusFilter('all')
                  setProgramFilter(undefined)
                },
              },
              t.filterAll,
            ),
            commands.failed > 0
              && h(
                'button',
                {
                  type: 'button',
                  className: 'context-pill',
                  'aria-pressed': activeStatus === 'failed',
                  onClick: () => setStatusFilter(activeStatus === 'failed' ? 'all' : 'failed'),
                },
                `${t.filterFailed} ${fmt.number(commands.failed)}`,
              ),
            commands.slow > 0
              && h(
                'button',
                {
                  type: 'button',
                  className: 'context-pill',
                  'aria-pressed': activeStatus === 'slow',
                  onClick: () => setStatusFilter(activeStatus === 'slow' ? 'all' : 'slow'),
                },
                `${t.filterSlow} ${fmt.number(commands.slow)}`,
              ),
          ),
        commands.programs.length > 0
          && h(
            'div',
            { className: 'context-pills' },
            commands.programs.slice(0, 8).map(prog =>
              h(
                'button',
                {
                  key: prog.name,
                  type: 'button',
                  className: 'context-pill',
                  'aria-pressed': activeProgram === prog.name,
                  onClick: () => setProgramFilter(activeProgram === prog.name ? undefined : prog.name),
                },
                prog.name,
                ' ',
                h('span', { className: 'context-pill-count' }, fmt.number(prog.runs)),
              ),
            ),
          ),
      ),
    filtered.length > 0 && renderRows(filtered.slice(0, 6)),
    filtered.length > 6
      && h(
        'details',
        null,
        h('summary', null, counted('moreCommands', filtered.length - 6)),
        renderRows(filtered.slice(6)),
      ),
  )
}

export interface FilesFilterState {
  readonly opFilter: 'all' | 'write' | 'read' | 'search'
  readonly setOpFilter: PanelSetState<'all' | 'write' | 'read' | 'search'>
  readonly query: string
  readonly setQuery: PanelSetState<string>
}

export function filesSection(
  env: Env,
  files: InsightsFiles | undefined,
  revealFile: ((ref: string) => void) | undefined,
  revealTool: ((ref: string) => void) | undefined,
  state: FilesFilterState,
): PanelNode {
  const { h, t, fmt, counted } = env
  const { opFilter, setOpFilter, query, setQuery } = state
  if (!files || files.entries.length === 0) return null

  const detailedPaths = files.entries.some(entry => entry.fileRef !== undefined || entry.path.includes('/'))
  const opKindsCount = [files.writes > 0, files.reads > 0, files.searches > 0].filter(Boolean).length
  const activeOp =
    (opFilter === 'write' && files.writes === 0)
    || (opFilter === 'read' && files.reads === 0)
    || (opFilter === 'search' && files.searches === 0)
      ? 'all'
      : opFilter
  const needle = query.trim().toLowerCase()

  const filtered = files.entries.filter(entry => {
    if (activeOp === 'write' && entry.writes === 0) return false
    if (activeOp === 'read' && entry.reads === 0) return false
    if (activeOp === 'search' && entry.searches === 0) return false
    if (needle && !entry.path.toLowerCase().includes(needle)) return false
    return true
  })

  const renderRows = (rows: typeof filtered) =>
    h(
      'div',
      { className: 'context-activity-rows' },
      rows.map(entry => {
        const ops: string[] = []
        if (entry.writes > 0) ops.push(counted('opWrites', entry.writes))
        if (entry.reads > 0) ops.push(counted('opReads', entry.reads))
        if (entry.searches > 0) ops.push(counted('opSearches', entry.searches))
        const hasDiff = entry.addedLines > 0 || entry.removedLines > 0
        const onActivate =
          entry.fileRef && revealFile
            ? () => revealFile(entry.fileRef!)
            : entry.toolRef && revealTool
              ? () => revealTool(entry.toolRef!)
              : undefined
        const inner = [
          h(
            'div',
            { key: 'main', className: 'context-file-row-main' },
            entry.ext && h('span', { className: 'context-code-tag' }, entry.ext),
            h('bdi', { className: 'context-file-path', title: entry.path }, entry.path),
          ),
          h(
            'div',
            { key: 'stats', className: 'context-file-row-stats' },
            hasDiff
              && h(
                'span',
                { className: 'context-diff-stat' },
                h('span', { className: 'context-diff-add' }, `+${fmt.number(entry.addedLines)}`),
                ' ',
                h('span', { className: 'context-diff-del' }, `-${fmt.number(entry.removedLines)}`),
              ),
            ops.length > 0 && h('span', { className: 'context-activity-meta' }, ops.join(' · ')),
          ),
        ]
        return onActivate
          ? h(
              'button',
              {
                key: entry.path,
                type: 'button',
                className: 'context-activity-button context-file-row',
                onClick: onActivate,
              },
              ...inner,
            )
          : h('div', { key: entry.path, className: 'context-activity-static context-file-row' }, ...inner)
      }),
    )

  return h(
    'section',
    { className: 'context-files' },
    h(
      'header',
      { className: 'context-heading' },
      h('h3', null, t.filesTitle),
      h(
        'span',
        { className: 'context-title-row' },
        h('span', null, counted(detailedPaths ? 'fileCount' : 'fileTypesCount', files.totalFiles)),
        (files.addedLines > 0 || files.removedLines > 0)
          && h(
            'span',
            { className: 'context-diff-stat' },
            h('span', { className: 'context-diff-add' }, `+${fmt.number(files.addedLines)}`),
            ' ',
            h('span', { className: 'context-diff-del' }, `-${fmt.number(files.removedLines)}`),
          ),
      ),
    ),
    (opKindsCount > 1 || (detailedPaths && files.entries.length > 6))
      && h(
        'div',
        { className: 'context-filter-bar' },
        opKindsCount > 1
          && h(
            'div',
            { className: 'context-pills' },
            h(
              'button',
              { type: 'button', className: 'context-pill', 'aria-pressed': activeOp === 'all', onClick: () => setOpFilter('all') },
              t.filterAll,
            ),
            files.writes > 0
              && h(
                'button',
                { type: 'button', className: 'context-pill', 'aria-pressed': activeOp === 'write', onClick: () => setOpFilter('write') },
                `${t.filterModified} ${fmt.number(files.writes)}`,
              ),
            files.reads > 0
              && h(
                'button',
                { type: 'button', className: 'context-pill', 'aria-pressed': activeOp === 'read', onClick: () => setOpFilter('read') },
                `${t.filterRead} ${fmt.number(files.reads)}`,
              ),
            files.searches > 0
              && h(
                'button',
                { type: 'button', className: 'context-pill', 'aria-pressed': activeOp === 'search', onClick: () => setOpFilter('search') },
                `${t.filterSearch} ${fmt.number(files.searches)}`,
              ),
          ),
        detailedPaths
          && files.entries.length > 6
          && h('input', {
            type: 'search',
            className: 'context-search-input',
            value: query,
            placeholder: t.filterFilesPlaceholder,
            'aria-label': t.filterFilesPlaceholder,
            onChange: (event: { readonly target: { readonly value: string } }) => setQuery(event.target.value),
          }),
      ),
    filtered.length > 0 && renderRows(filtered.slice(0, 8)),
    filtered.length > 8
      && h(
        'details',
        null,
        h('summary', null, counted('moreFiles', filtered.length - 8)),
        renderRows(filtered.slice(8)),
      ),
  )
}

export function subagentsSection(
  env: Env,
  subagents: readonly InsightsSubagent[] | undefined,
  revealTool: ((ref: string) => void) | undefined,
): PanelNode {
  const { h, t, fmt, counted } = env
  if (!subagents || subagents.length === 0) return null
  return h(
    'section',
    { className: 'context-subagents' },
    h(
      'header',
      { className: 'context-heading' },
      h('h3', null, t.subagentsLabel),
      h('span', null, fmt.number(subagents.length)),
    ),
    h(
      'div',
      { className: 'context-activity-rows' },
      subagents.map(item => {
        const totalTokens = item.usage ? item.usage.inputTokens + item.usage.outputTokens : undefined
        const meta = [
          counted('callCount', item.toolCalls),
          ...(item.durationMs !== undefined ? [fmt.duration(item.durationMs)] : []),
          ...(totalTokens !== undefined && totalTokens > 0 ? [fmt.tokens(totalTokens)] : []),
        ].join(' · ')
        const inner = [
          h(
            'div',
            { key: 'head', className: 'context-activity-row-head' },
            h(
              'span',
              { className: 'context-title-row' },
              h('span', { className: 'context-badge' }, t.subagentStatus[item.status]),
              h('strong', null, item.label),
            ),
            h('span', { className: 'context-activity-meta' }, meta),
          ),
        ]
        return item.toolRef && revealTool
          ? h(
              'button',
              {
                key: item.index,
                type: 'button',
                className: 'context-activity-button',
                onClick: () => revealTool(item.toolRef!),
              },
              ...inner,
            )
          : h('div', { key: item.index, className: 'context-activity-static' }, ...inner)
      }),
    ),
  )
}
