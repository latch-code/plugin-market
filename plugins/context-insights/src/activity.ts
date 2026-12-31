import type { ContextPanelControls, ContextPanelToolCount, PanelNode, PanelReact, PanelSetState } from '@latch-code/plugin-sdk'
import type { Copy, Counted } from './copy.ts'
import {
  anatomyColor,
  chartColors,
  layoutTreemapRects,
  stepColumns,
  sum,
  timingShareParts,
  tokenShareParts,
  tokenSourceLabel,
  windowReading,
  type Formatters,
} from './format.ts'
import type {
  InsightsAnatomy,
  InsightsAnatomyCategoryId,
  InsightsAnatomyItem,
  InsightsCommands,
  InsightsContext,
  InsightsDiagnostics,
  InsightsFiles,
  InsightsPhaseSlice,
  InsightsStepMilestone,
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

function seriesFill(series: number | 'rest' | undefined): string {
  return typeof series === 'number' ? (chartColors[series] ?? 'var(--faint)') : 'var(--faint)'
}

function donutRing(
  env: Env,
  label: string,
  centerValue: string,
  centerSub: string,
  parts: ReadonlyArray<{ key: string; label: string; value: number; series?: number | 'rest' }>,
  formatVal: (value: number) => string,
): PanelNode {
  const { h, fmt } = env
  const total = sum(parts.map(p => p.value))
  if (total <= 0) return null
  const size = 92
  const stroke = 8
  const radius = (size - stroke) / 2
  const circumference = 2 * Math.PI * radius
  const gap = parts.length > 1 ? 1.5 : 0
  let offset = 0

  return h(
    'div',
    { className: 'context-donut-layout' },
    h(
      'div',
      { className: 'context-donut-box' },
      h(
        'svg',
        { viewBox: `0 0 ${size} ${size}`, width: size, height: size, role: 'img', 'aria-label': label },
        h('circle', { cx: size / 2, cy: size / 2, r: radius, fill: 'none', stroke: 'var(--track)', strokeWidth: stroke }),
        parts.map(part => {
          const rawLen = (part.value / total) * circumference
          const visibleLen = Math.max(0.5, rawLen - gap)
          const currentOffset = offset
          offset += rawLen
          return h('circle', {
            key: part.key,
            cx: size / 2,
            cy: size / 2,
            r: radius,
            fill: 'none',
            stroke: seriesFill(part.series),
            strokeWidth: stroke,
            strokeDasharray: `${visibleLen} ${circumference}`,
            strokeDashoffset: -currentOffset,
            transform: `rotate(-90 ${size / 2} ${size / 2})`,
          })
        }),
      ),
      h(
        'div',
        { className: 'context-donut-center', 'aria-hidden': true },
        h('strong', null, centerValue),
        h('span', null, centerSub),
      ),
    ),
    h(
      'ul',
      { className: 'context-donut-legend' },
      parts.map(part =>
        h(
          'li',
          { key: part.key },
          h(
            'span',
            { className: 'context-donut-legend-name' },
            h('i', { className: 'ui-chart-swatch', 'aria-hidden': true, style: { background: seriesFill(part.series) } }),
            h('span', null, part.label),
          ),
          h(
            'span',
            { className: 'context-donut-legend-vals' },
            h('span', null, formatVal(part.value)),
            h('span', { className: 'context-donut-legend-pct' }, fmt.partPercent(part.value / total)),
          ),
        ),
      ),
    ),
  )
}

function phaseSliceColor(kind: InsightsPhaseSlice['kind']): string {
  switch (kind) {
    case 'model':
      return chartColors[0]!
    case 'reasoning':
      return chartColors[1]!
    case 'tool':
      return chartColors[3]!
    case 'failed':
      return 'var(--red)'
    case 'wait':
      return 'var(--faint)'
  }
}

function phaseKindLabel(t: Copy, kind: InsightsPhaseSlice['kind']): string {
  switch (kind) {
    case 'model':
      return t.modelTime
    case 'reasoning':
      return t.reasoningTime
    case 'tool':
      return t.toolExecTime
    case 'failed':
      return t.failedToolTime
    case 'wait':
      return t.approvalWaitTime
  }
}

function phaseRibbon(
  env: Env,
  slices: readonly InsightsPhaseSlice[] | undefined,
  totalMs: number,
  revealTool: ((ref: string) => void) | undefined,
): PanelNode {
  if (!slices || slices.length < 2) return null
  const { h, t, fmt, counted } = env
  return h(
    'div',
    { className: 'context-phase-ribbon-wrap' },
    h(
      'div',
      { className: 'context-phase-ribbon', role: 'group', 'aria-label': t.phaseRibbonLabel },
      slices.map((slice, idx) => {
        const showDuration = slice.kind === 'model' || slice.kind === 'reasoning' || slice.durationMs >= 1000
        const title = [
          slice.label ?? phaseKindLabel(t, slice.kind),
          ...(showDuration ? [fmt.duration(slice.durationMs)] : []),
          ...(slice.turn ? [counted('turn', slice.turn.number)] : []),
        ].join(' · ')
        const style = { width: `${Math.max(0.8, slice.share * 100)}%`, background: phaseSliceColor(slice.kind) }
        return slice.toolRef && revealTool
          ? h('button', {
              key: idx,
              type: 'button',
              className: 'context-phase-slice context-phase-slice-btn',
              style,
              title,
              'aria-label': title,
              onClick: () => revealTool(slice.toolRef!),
            })
          : h('span', { key: idx, className: 'context-phase-slice', style, title })
      }),
    ),
    h(
      'div',
      { className: 'context-phase-ticks', 'aria-hidden': true },
      h('span', null, t.phaseStart),
      h('span', null, t.phaseRibbonLabel),
      h('span', null, fmt.duration(totalMs)),
    ),
  )
}

export function diagnosticsSection(
  env: Env,
  diagnostics: InsightsDiagnostics | undefined,
  revealTurn: ((ref: string) => void) | undefined,
  revealTool: ((ref: string) => void) | undefined,
  revealFile: ((ref: string) => void) | undefined,
): PanelNode {
  if (!diagnostics) return null
  const { h, t, fmt, fragment, counted } = env
  const { acquisition, execution, hygiene } = diagnostics
  const hasAcq = acquisition.readCalls > 0 || acquisition.writeCalls > 0 || acquisition.searchCalls > 0
  const hasExec = execution.settledCalls > 0 || execution.slowCalls > 0
  const hasHyg = hygiene.activeBytes > 0 || hygiene.largestSpikeSeq !== undefined
  if (!hasAcq && !hasExec && !hasHyg) return null

  const touchLabel =
    acquisition.filesRead > 0 || acquisition.filesModified > 0
      ? t.filesTouchSummary(fmt.number(acquisition.filesRead), fmt.number(acquisition.filesModified))
      : t.opsTouchSummary(fmt.number(acquisition.readCalls), fmt.number(acquisition.writeCalls))
  const effectiveRatio =
    hygiene.activeBytes > 0 ? Math.max(0, (hygiene.activeBytes - hygiene.noiseBytes) / hygiene.activeBytes) : undefined

  const largestOutputNode =
    hygiene.largestToolBytes > 0
      ? (() => {
          const text = [
            t.largestSingleOutput(fmt.bytes(hygiene.largestToolBytes)),
            ...(hygiene.largestToolLines ? [counted('lineCount', hygiene.largestToolLines)] : []),
          ].join(' · ')
          return hygiene.largestToolRef && revealTool
            ? h('button', { type: 'button', className: 'context-inline-jump', onClick: () => revealTool(hygiene.largestToolRef!) }, text)
            : h('span', { className: 'context-badge' }, text)
        })()
      : null

  return h(
    'section',
    { className: 'context-diagnostics context-span-full' },
    h(
      'header',
      { className: 'context-heading' },
      h('h3', null, t.diagnosticsTitle),
      hygiene.activeFromTurn !== undefined && h('span', { className: 'context-badge' }, counted('activeSinceTurn', hygiene.activeFromTurn)),
    ),
    h(
      'div',
      { className: 'context-diag-list' },
      hasAcq
        && h(
          'div',
          { className: 'context-diag-row' },
          h(
            'div',
            { className: 'context-diag-head' },
            h('span', { className: 'context-diag-title' }, t.diagAcquisition),
            h(
              'span',
              { className: 'context-diag-fact' },
              [touchLabel, ...(acquisition.searchCalls > 0 ? [counted('searchCount', acquisition.searchCalls)] : [])].join(' · '),
            ),
          ),
          h(
            'div',
            { className: 'context-diag-signals' },
            acquisition.redundantReads > 0
              ? h(
                  fragment,
                  null,
                  h('span', { className: 'context-badge context-badge-warn' }, counted('redundantReadsCount', acquisition.redundantReads)),
                  acquisition.repeatedFiles.slice(0, 2).map((rep, idx) => {
                    const jump =
                      rep.fileRef && revealFile
                        ? () => revealFile(rep.fileRef!)
                        : rep.toolRef && revealTool
                          ? () => revealTool(rep.toolRef!)
                          : undefined
                    const text = `${rep.path} ×${fmt.number(rep.reads)}`
                    const key = rep.fileRef ?? `${rep.path}-${idx}`
                    return jump
                      ? h('button', { key, type: 'button', className: 'context-inline-jump', onClick: jump }, text)
                      : h('span', { key, className: 'context-code-tag' }, text)
                  }),
                )
              : acquisition.readCalls > 0 && h('span', { className: 'context-badge context-badge-ok' }, t.zeroRedundant),
            acquisition.failedLookups > 0
              && (acquisition.failedLookupRef && revealTool
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'context-inline-jump context-inline-jump-err',
                      onClick: () => revealTool(acquisition.failedLookupRef!),
                    },
                    counted('failedLookupsCount', acquisition.failedLookups),
                  )
                : h('span', { className: 'context-badge context-badge-err' }, counted('failedLookupsCount', acquisition.failedLookups))),
          ),
        ),
      hasExec
        && h(
          'div',
          { className: 'context-diag-row' },
          h(
            'div',
            { className: 'context-diag-head' },
            h('span', { className: 'context-diag-title' }, t.diagExecution),
            execution.settledCalls > 0
              && h(
                'span',
                { className: 'context-diag-fact' },
                t.firstTryRate(
                  fmt.partPercent(execution.succeededCalls / execution.settledCalls),
                  fmt.number(execution.succeededCalls),
                  fmt.number(execution.settledCalls),
                ),
              ),
          ),
          h(
            'div',
            { className: 'context-diag-signals' },
            execution.unresolvedFailure
              ? execution.unresolvedRef && revealTool
                ? h(
                    'button',
                    {
                      type: 'button',
                      className: 'context-inline-jump context-inline-jump-err',
                      onClick: () => revealTool(execution.unresolvedRef!),
                    },
                    t.unresolvedFail,
                  )
                : h('span', { className: 'context-badge context-badge-err' }, t.unresolvedFail)
              : execution.maxFailureStreak >= 2
                ? execution.streakRef && revealTool
                  ? h(
                      'button',
                      {
                        type: 'button',
                        className: 'context-inline-jump context-inline-jump-warn',
                        onClick: () => revealTool(execution.streakRef!),
                      },
                      counted('failStreak', execution.maxFailureStreak),
                    )
                  : h('span', { className: 'context-badge context-badge-warn' }, counted('failStreak', execution.maxFailureStreak))
                : execution.failedCalls > 0 && execution.recoveredStreaks > 0
                  ? h(
                      fragment,
                      null,
                      h('span', { className: 'context-badge' }, counted('selfHealed', execution.failedCalls)),
                      execution.streakRef
                        && revealTool
                        && h(
                          'button',
                          { type: 'button', className: 'context-inline-jump', onClick: () => revealTool(execution.streakRef!) },
                          t.jumpFailure,
                        ),
                    )
                  : execution.settledCalls > 0 && h('span', { className: 'context-badge context-badge-ok' }, t.allFirstTry),
            execution.slowCalls > 0
              && (execution.slowestRef && revealTool
                ? h(
                    'button',
                    { type: 'button', className: 'context-inline-jump', onClick: () => revealTool(execution.slowestRef!) },
                    t.slowSummary(fmt.number(execution.slowCalls), fmt.duration(execution.longestCallMs)),
                  )
                : h(
                    'span',
                    { className: 'context-badge' },
                    t.slowSummary(fmt.number(execution.slowCalls), fmt.duration(execution.longestCallMs)),
                  )),
          ),
        ),
      hasHyg
        && h(
          'div',
          { className: 'context-diag-row' },
          h(
            'div',
            { className: 'context-diag-head' },
            h('span', { className: 'context-diag-title' }, t.diagHygiene),
            effectiveRatio !== undefined
              && h('span', { className: 'context-diag-fact' }, t.effectivePayloadRate(fmt.partPercent(effectiveRatio))),
          ),
          h(
            'div',
            { className: 'context-diag-signals' },
            hygiene.activeBytes > 0
              && (hygiene.noiseBytes > 0
                ? h('span', { className: 'context-badge context-badge-warn' }, t.noisePayload(fmt.bytes(hygiene.noiseBytes)))
                : h('span', { className: 'context-badge context-badge-ok' }, t.cleanPayload)),
            largestOutputNode,
            hygiene.reasoningOutputRatio !== undefined
              && hygiene.reasoningOutputRatio > 0
              && h('span', { className: 'context-badge' }, t.thinkingShare(fmt.partPercent(hygiene.reasoningOutputRatio))),
            hygiene.largestSpikeTurn
              && hygiene.largestSpikeTokens !== undefined
              && revealTurn
              && h(
                'button',
                {
                  type: 'button',
                  className: 'context-inline-jump',
                  onClick: () => revealTurn(hygiene.largestSpikeTurn!.ref),
                },
                `${counted('turnShort', hygiene.largestSpikeTurn.number)} +${fmt.chartTokens(hygiene.largestSpikeTokens)}`,
              ),
          ),
        ),
    ),
  )
}

export interface AnatomyViewState {
  readonly viewMode: 'treemap' | 'tree'
  readonly setViewMode: PanelSetState<'treemap' | 'tree'>
  readonly selectedId: string | undefined
  readonly setSelectedId: PanelSetState<string | undefined>
  readonly openCatId: InsightsAnatomyCategoryId | null | undefined
  readonly setOpenCatId: PanelSetState<InsightsAnatomyCategoryId | null | undefined>
}

interface AnatomyTreemapBlock {
  readonly id: string
  readonly catId: InsightsAnatomyCategoryId
  readonly label: string
  readonly bytes: number
  readonly lines?: number
  readonly status?: 'ok' | 'failed' | 'redundant'
  readonly turn?: InsightsAnatomyItem['turn']
  readonly toolRef?: string
  readonly fileRef?: string
}

function anatomyCatName(t: Copy, id: InsightsAnatomyCategoryId): string {
  switch (id) {
    case 'toolOutputs':
      return t.catToolOutputs
    case 'toolSchemas':
      return t.catToolSchemas
    case 'reasoning':
      return t.catReasoning
    case 'assistant':
      return t.catAssistant
    case 'userAndRefs':
      return t.catUserAndRefs
    case 'instructionsAndSkills':
      return t.catInstructions
  }
}

function anatomyItemLabel(env: Env, item: InsightsAnatomyItem, catId: InsightsAnatomyCategoryId): string {
  const { t, counted } = env
  if (item.id.startsWith('brief-')) return t.entryAgentBrief
  if (item.id === 'std-instr') return t.entryInstructions
  if (item.id === 'std-skills') return t.entrySkills
  if (item.id === 'std-schemas') {
    const n = Number.parseInt(item.label, 10)
    return Number.isFinite(n) && n > 0 ? counted('entrySchemas', n) : t.catToolSchemas
  }
  if (catId === 'userAndRefs' && item.label.startsWith('#')) {
    const rest = item.label.slice(1)
    const dot = rest.indexOf(' · ')
    const num = Number.parseInt(dot >= 0 ? rest.slice(0, dot) : rest, 10)
    if (Number.isFinite(num)) return `${counted('turn', num)}${dot >= 0 ? rest.slice(dot) : ''}`
  }
  if ((catId === 'reasoning' || catId === 'assistant') && item.label.startsWith('#')) {
    const parts = item.label.split(' · ')
    const tNum = Number.parseInt(parts[0]!.slice(1), 10)
    const kindWord = catId === 'reasoning' ? t.catReasoning : t.catAssistant
    if (Number.isFinite(tNum)) return `${counted('turn', tNum)} · ${kindWord}`
  }
  return item.label
}

function buildAnatomyBlocks(env: Env, anatomy: InsightsAnatomy): AnatomyTreemapBlock[] {
  const { t, counted } = env
  const candidates: AnatomyTreemapBlock[] = []
  for (const cat of anatomy.categories) {
    let entrySum = 0
    const topSlice = cat.entries.slice(0, 4)
    for (const entry of topSlice) {
      entrySum += entry.bytes
      candidates.push({
        id: `${cat.id}:${entry.id}`,
        catId: cat.id,
        label: anatomyItemLabel(env, entry, cat.id),
        bytes: entry.bytes,
        ...(entry.lines !== undefined ? { lines: entry.lines } : {}),
        ...(entry.status ? { status: entry.status } : {}),
        ...(entry.turn ? { turn: entry.turn } : {}),
        ...(entry.toolRef ? { toolRef: entry.toolRef } : {}),
        ...(entry.fileRef ? { fileRef: entry.fileRef } : {}),
      })
    }
    const restBytes = cat.bytes - entrySum
    const restItems = Math.max(1, cat.items - topSlice.length)
    if (restBytes > 0) {
      candidates.push({
        id: `${cat.id}:rest`,
        catId: cat.id,
        label: topSlice.length > 0 ? `${anatomyCatName(t, cat.id)} · ${counted('otherEntries', restItems)}` : anatomyCatName(t, cat.id),
        bytes: restBytes,
      })
    }
  }
  const sorted = candidates.sort((a, b) => b.bytes - a.bytes)
  if (sorted.length <= 12) return sorted
  const head = sorted.slice(0, 11)
  const tail = sorted.slice(11)
  const tailBytes = sum(tail.map(item => item.bytes))
  if (tailBytes > 0) {
    head.push({
      id: '__other__',
      catId: tail[0]!.catId,
      label: counted('otherEntries', tail.length),
      bytes: tailBytes,
    })
  }
  return head
}

export function anatomySection(
  env: Env,
  anatomy: InsightsAnatomy | undefined,
  revealTurn: ((ref: string) => void) | undefined,
  revealTool: ((ref: string) => void) | undefined,
  revealFile: ((ref: string) => void) | undefined,
  state: AnatomyViewState,
): PanelNode {
  if (!anatomy || anatomy.totalBytes <= 0 || anatomy.categories.length === 0) return null
  const { h, t, fmt, fragment, counted } = env
  const { viewMode, setViewMode, selectedId, setSelectedId, openCatId, setOpenCatId } = state

  const blocks = buildAnatomyBlocks(env, anatomy)
  const rects = layoutTreemapRects(blocks)
  const activeBlock = blocks.find(b => b.id === selectedId) ?? blocks[0]
  const effectiveOpenCat =
    openCatId === null
      ? null
      : openCatId && anatomy.categories.some(c => c.id === openCatId)
        ? openCatId
        : anatomy.categories[0]!.id

  return h(
    'section',
    { className: 'context-anatomy context-span-full' },
    h(
      'header',
      { className: 'context-heading' },
      h(
        'div',
        { className: 'context-title-row' },
        h('h3', null, t.anatomyTitle),
        h('span', null, fmt.bytes(anatomy.totalBytes)),
      ),
      h(
        'div',
        { className: 'context-mode-switch', role: 'group', 'aria-label': t.anatomyTitle },
        (['treemap', 'tree'] as const).map(option =>
          h(
            'button',
            {
              key: option,
              type: 'button',
              className: 'context-pill',
              'aria-pressed': viewMode === option,
              onClick: () => setViewMode(option),
            },
            option === 'treemap' ? t.viewTreemap : t.viewTree,
          ),
        ),
      ),
    ),
    h(
      'p',
      { className: 'context-anatomy-caption' },
      [t.anatomyBasis, ...(anatomy.activeFromTurn !== undefined ? [counted('activeSinceTurn', anatomy.activeFromTurn)] : [])].join(' · '),
    ),
    viewMode === 'treemap'
      ? h(
          fragment,
          null,
          h(
            'div',
            { className: 'context-treemap-stage', role: 'group', 'aria-label': t.viewTreemap },
            rects.map(({ block, x, y, w, h: cellH }) => {
              const isSelected = activeBlock?.id === block.id
              const color = anatomyColor(block.catId)
              const shareText = fmt.partPercent(block.bytes / anatomy.totalBytes)
              const showTitle = w >= 18 && cellH >= 18
              const showMeta = w >= 24 && cellH >= 28
              return h(
                'button',
                {
                  key: block.id,
                  type: 'button',
                  className: 'context-treemap-cell',
                  'data-status': block.status,
                  'aria-pressed': isSelected,
                  title: `${anatomyCatName(t, block.catId)} · ${block.label} · ${fmt.bytes(block.bytes)} (${shareText})`,
                  style: { left: `${x}%`, top: `${y}%`, width: `${w}%`, height: `${cellH}%`, '--treemap-hue': color } as Record<
                    string,
                    string
                  >,
                  onClick: () => setSelectedId(block.id),
                },
                showTitle && h('span', { className: 'context-treemap-title' }, block.label),
                showMeta && h('span', { className: 'context-treemap-size' }, `${fmt.bytes(block.bytes)} · ${shareText}`),
              )
            }),
          ),
          h(
            'ul',
            { className: 'context-anatomy-legend' },
            anatomy.categories.map(cat =>
              h(
                'li',
                { key: cat.id },
                h('i', { className: 'ui-chart-swatch', 'aria-hidden': true, style: { background: anatomyColor(cat.id) } }),
                h('span', null, anatomyCatName(t, cat.id)),
                h('span', { className: 'context-anatomy-legend-pct' }, fmt.partPercent(cat.bytes / anatomy.totalBytes)),
              ),
            ),
          ),
          activeBlock
            && h(
              'div',
              { className: 'context-treemap-inspector' },
              h(
                'div',
                { className: 'context-treemap-inspector-head' },
                h(
                  'span',
                  { className: 'context-title-row' },
                  h('i', { className: 'ui-chart-swatch', 'aria-hidden': true, style: { background: anatomyColor(activeBlock.catId) } }),
                  h('strong', null, activeBlock.label),
                  activeBlock.status === 'failed' && h('span', { className: 'context-badge context-badge-err' }, t.statusFailed),
                  activeBlock.status === 'redundant' && h('span', { className: 'context-badge context-badge-warn' }, t.statusRedundant),
                ),
                h(
                  'span',
                  { className: 'context-activity-meta' },
                  [
                    anatomyCatName(t, activeBlock.catId),
                    fmt.bytes(activeBlock.bytes),
                    ...(activeBlock.lines !== undefined ? [counted('lineCount', activeBlock.lines)] : []),
                    fmt.partPercent(activeBlock.bytes / anatomy.totalBytes),
                  ].join(' · '),
                ),
              ),
              ((activeBlock.toolRef && revealTool) || (activeBlock.turn && revealTurn) || (activeBlock.fileRef && revealFile))
                && h(
                  'div',
                  { className: 'context-tool-jumps' },
                  activeBlock.toolRef && revealTool
                    ? h(
                        'button',
                        { type: 'button', className: 'context-inline-jump', onClick: () => revealTool(activeBlock.toolRef!) },
                        t.locateInChat,
                      )
                    : activeBlock.turn
                      && revealTurn
                      && h(
                        'button',
                        { type: 'button', className: 'context-inline-jump', onClick: () => revealTurn(activeBlock.turn!.ref) },
                        counted('locateTurn', activeBlock.turn.number),
                      ),
                  activeBlock.fileRef
                    && revealFile
                    && h(
                      'button',
                      { type: 'button', className: 'context-inline-jump', onClick: () => revealFile(activeBlock.fileRef!) },
                      t.openFilePreview,
                    ),
                ),
            ),
        )
      : h(
          'div',
          { className: 'context-anatomy-tree' },
          anatomy.categories.map(cat => {
            const isOpen = effectiveOpenCat === cat.id
            return h(
              'div',
              { key: cat.id, className: 'context-anatomy-cat' },
              h(
                'button',
                {
                  type: 'button',
                  className: 'context-anatomy-cat-btn',
                  'aria-expanded': isOpen,
                  onClick: () => setOpenCatId(isOpen ? null : cat.id),
                },
                h(
                  'span',
                  { className: 'context-title-row' },
                  h('i', { className: 'ui-chart-swatch', 'aria-hidden': true, style: { background: anatomyColor(cat.id) } }),
                  h('strong', null, anatomyCatName(t, cat.id)),
                  h('span', { className: 'context-activity-meta' }, counted('itemCount', cat.items)),
                  cat.noiseBytes !== undefined
                    && cat.noiseBytes > 0
                    && h('span', { className: 'context-badge context-badge-warn' }, fmt.bytes(cat.noiseBytes)),
                ),
                h(
                  'span',
                  { className: 'context-activity-meta' },
                  `${fmt.bytes(cat.bytes)} · ${fmt.partPercent(cat.bytes / anatomy.totalBytes)}`,
                ),
              ),
              isOpen
                && cat.entries.length > 0
                && h(
                  'div',
                  { className: 'context-anatomy-entries' },
                  cat.entries.map(entry => {
                    const onJump =
                      entry.fileRef && revealFile
                        ? () => revealFile(entry.fileRef!)
                        : entry.toolRef && revealTool
                          ? () => revealTool(entry.toolRef!)
                          : entry.turn && revealTurn
                            ? () => revealTurn(entry.turn!.ref)
                            : undefined
                    const inner = h(
                      'div',
                      { className: 'context-activity-row-head' },
                      h(
                        'span',
                        { className: 'context-title-row' },
                        h('bdi', { className: 'context-file-path' }, anatomyItemLabel(env, entry, cat.id)),
                        entry.status === 'failed' && h('span', { className: 'context-badge context-badge-err' }, t.statusFailed),
                        entry.status === 'redundant' && h('span', { className: 'context-badge context-badge-warn' }, t.statusRedundant),
                      ),
                      h(
                        'span',
                        { className: 'context-activity-meta' },
                        [...(entry.lines !== undefined ? [counted('lineCount', entry.lines)] : []), fmt.bytes(entry.bytes)].join(' · '),
                      ),
                    )
                    return onJump
                      ? h('button', { key: entry.id, type: 'button', className: 'context-activity-button', onClick: onJump }, inner)
                      : h('div', { key: entry.id, className: 'context-activity-static' }, inner)
                  }),
                ),
            )
          }),
        ),
  )
}

export function vitalsSection(
  env: Env,
  vitals: InsightsVitals | undefined,
  timelineRibbon?: readonly InsightsPhaseSlice[],
  revealTool?: ((ref: string) => void) | undefined,
): PanelNode {
  if (!vitals) return null
  const { h, t, fmt } = env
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
            donutRing(env, t.tokenComposition, fmt.chartTokens(vitals.tokens.totalTokens), t.totalShort, tokenParts, fmt.chartTokens),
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
            donutRing(env, t.timingTitle, fmt.duration(vitals.timing.activeMs), t.activeTime, timingParts, fmt.duration),
            phaseRibbon(env, timelineRibbon, vitals.timing.activeMs, revealTool),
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

function milestoneLabel(env: Env, milestone: InsightsStepMilestone, seq: number): string {
  switch (milestone) {
    case 'spike':
      return env.counted('milestoneSpike', seq)
    case 'compacted':
      return env.counted('milestoneCompacted', seq)
    case 'slow':
      return env.counted('milestoneSlow', seq)
    case 'failed':
      return env.counted('milestoneFailed', seq)
    case 'reset':
      return env.counted('milestoneReset', seq)
  }
}

export function stepTimelineSection(
  env: Env,
  steps: readonly InsightsWindowStep[] | undefined,
  revealTurn: ((ref: string) => void) | undefined,
  state: StepTimelineState,
  revealTool?: ((ref: string) => void) | undefined,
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

  const milestones = steps
    .map((st, idx) => ({ st, idx }))
    .filter(item => item.st.milestone !== undefined)
    .slice(-4)

  const turnSpans: Array<{ turnNumber: number; count: number; lastIdx: number }> = []
  for (let i = 0; i < steps.length; i++) {
    const tNum = steps[i]!.turn?.number
    if (tNum === undefined) continue
    const prevSpan = turnSpans.at(-1)
    if (prevSpan && prevSpan.turnNumber === tNum) {
      prevSpan.count++
      prevSpan.lastIdx = i
    } else {
      turnSpans.push({ turnNumber: tNum, count: 1, lastIdx: i })
    }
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
    milestones.length > 0
      && h(
        'div',
        { className: 'context-milestone-strip' },
        milestones.map(({ st, idx }) =>
          h(
            'button',
            {
              key: st.sequence,
              type: 'button',
              className: 'context-pill',
              'data-milestone': st.milestone,
              'aria-pressed': index === idx,
              onClick: () => selectIndex(idx),
            },
            milestoneLabel(env, st.milestone!, st.sequence),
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
    turnSpans.length >= 2
      && h(
        'div',
        { className: 'context-turn-band' },
        turnSpans.map((span, sIdx) =>
          h(
            'button',
            {
              key: `${span.turnNumber}-${sIdx}`,
              type: 'button',
              className: 'context-turn-band-seg',
              'aria-pressed': current.turn?.number === span.turnNumber,
              style: { flexGrow: span.count },
              onClick: () => selectIndex(span.lastIdx),
            },
            counted(span.count >= 3 || turnSpans.length <= 4 ? 'turn' : 'turnShort', span.turnNumber),
          ),
        ),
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
      current.actions
        && current.actions.length > 0
        && h(
          'div',
          { className: 'context-step-actions', 'aria-label': t.stepActionsLabel },
          current.actions.map((act, aIdx) => {
            const meta = [
              ...(act.durationMs !== undefined && act.durationMs >= 1000 ? [fmt.duration(act.durationMs)] : []),
              ...(act.bytes !== undefined ? [fmt.bytes(act.bytes)] : []),
            ].join(' · ')
            const inner = [
              h(
                'span',
                { key: 'title', className: 'context-title-row' },
                h('span', {
                  className: `context-status-dot ${act.failed ? 'context-status-failed' : 'context-status-completed'}`,
                  'aria-hidden': true,
                }),
                h('bdi', { className: 'context-file-path' }, act.label),
              ),
              meta && h('span', { key: 'meta', className: 'context-activity-meta' }, meta),
            ]
            return act.toolRef && revealTool
              ? h(
                  'button',
                  {
                    key: `${act.label}-${aIdx}`,
                    type: 'button',
                    className: 'context-step-action-row context-step-action-btn',
                    onClick: () => revealTool(act.toolRef!),
                  },
                  ...inner,
                )
              : h('div', { key: `${act.label}-${aIdx}`, className: 'context-step-action-row' }, ...inner)
          }),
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

export type FileOpFilterOption = 'all' | 'write' | 'read' | 'redundant' | 'search'

export interface FilesFilterState {
  readonly opFilter: FileOpFilterOption
  readonly setOpFilter: PanelSetState<FileOpFilterOption>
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
  const redundantFileCount = files.entries.filter(entry => (entry.redundantReads ?? 0) > 0).length
  const opKindsCount = [files.writes > 0, files.reads > 0, files.searches > 0, redundantFileCount > 0].filter(Boolean).length
  const activeOp: FileOpFilterOption =
    (opFilter === 'write' && files.writes === 0)
    || (opFilter === 'read' && files.reads === 0)
    || (opFilter === 'redundant' && redundantFileCount === 0)
    || (opFilter === 'search' && files.searches === 0)
      ? 'all'
      : opFilter
  const needle = query.trim().toLowerCase()

  const filtered = files.entries.filter(entry => {
    if (activeOp === 'write' && entry.writes === 0) return false
    if (activeOp === 'read' && entry.reads === 0) return false
    if (activeOp === 'redundant' && !(entry.redundantReads && entry.redundantReads > 0)) return false
    if (activeOp === 'search' && entry.searches === 0) return false
    if (needle && !entry.path.toLowerCase().includes(needle)) return false
    return true
  })

  const renderRows = (rows: typeof filtered) =>
    h(
      'div',
      { className: 'context-activity-rows' },
      rows.map((entry, idx) => {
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
        const rowKey = entry.fileRef ?? `${entry.path}-${idx}`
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
            entry.redundantReads !== undefined
              && entry.redundantReads > 0
              && h('span', { className: 'context-badge context-badge-warn' }, counted('opRedundant', entry.redundantReads)),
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
                key: rowKey,
                type: 'button',
                className: 'context-activity-button context-file-row',
                onClick: onActivate,
              },
              ...inner,
            )
          : h('div', { key: rowKey, className: 'context-activity-static context-file-row' }, ...inner)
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
            redundantFileCount > 0
              && h(
                'button',
                {
                  type: 'button',
                  className: 'context-pill',
                  'aria-pressed': activeOp === 'redundant',
                  onClick: () => setOpFilter('redundant'),
                },
                `${t.filterRedundant} ${fmt.number(redundantFileCount)}`,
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
