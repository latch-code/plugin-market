import type {
  ContextPanelProps,
  ContextPanelStep,
  ContextPanelToolCount,
  ContextPanelTurn,
  SessionContext,
} from '@latch-code/plugin-sdk'

export interface InsightsTokenUsage {
  inputTokens: number
  outputTokens: number
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
}

export interface InsightsStep extends ContextPanelStep {
  cacheReadTokens?: number
  cacheWriteTokens?: number
  reasoningTokens?: number
}

export interface InsightsVitals {
  turns: number
  steps: number
  toolCalls: number
  skills: number
  subagents: number
  compactions: number
  resets: number
  tokens?: InsightsTokenUsage & {
    totalTokens: number
    cacheHitRatio?: number
    source: 'harness' | 'gateway' | 'standard'
  }
  cost?: { amount: number; currency: string }
  timing?: {
    activeMs: number
    timedTurns: number
    waitMs?: number
    toolMs?: number
    reasoningMs?: number
    modelMs?: number
    outputTokensPerSec?: number
  }
}

export interface InsightsWindowStep {
  sequence: number
  at: string
  turn?: ContextPanelTurn
  stepInTurn?: number
  used?: number
  size?: number
  delta?: number
  source?: 'acp' | 'claude-sdk'
  epoch?: number
  configuredSize?: true
  usage?: InsightsTokenUsage
  durationMs?: number
  toolCalls?: number
  freshContext?: true
  compacted?: true
}

export type InsightsToolKind = 'read' | 'edit' | 'delete' | 'move' | 'search' | 'execute' | 'think' | 'fetch' | 'other'

export interface InsightsToolDetail extends ContextPanelToolCount {
  kind: InsightsToolKind
  totalMs: number
  longestRef?: string
  failedRef?: string
  latestRef?: string
}

export interface InsightsCommandProgram {
  name: string
  runs: number
  failed: number
}

export interface InsightsCommandRun {
  status: 'running' | 'completed' | 'failed'
  program?: string
  command?: string
  exitCode?: number
  durationMs?: number
  turn?: ContextPanelTurn
  toolRef: string
}

export interface InsightsCommands {
  runs: number
  failed: number
  slow: number
  totalMs: number
  longestMs: number
  programs: readonly InsightsCommandProgram[]
  records: readonly InsightsCommandRun[]
}

export interface InsightsFileEntry {
  path: string
  ext?: string
  reads: number
  writes: number
  searches: number
  addedLines: number
  removedLines: number
  latestTurn?: ContextPanelTurn
  toolRef?: string
  fileRef?: string
}

export interface InsightsFiles {
  totalFiles: number
  reads: number
  writes: number
  searches: number
  images: number
  addedLines: number
  removedLines: number
  entries: readonly InsightsFileEntry[]
}

export interface InsightsSubagent {
  index: number
  status: 'running' | 'waiting' | 'done' | 'failed' | 'cancelled' | 'unknown'
  label: string
  toolCalls: number
  durationMs?: number
  usage?: InsightsTokenUsage
  turn?: ContextPanelTurn
  toolRef?: string
}

export interface InsightsContext extends Omit<SessionContext, 'steps'> {
  steps: InsightsStep[]
  windowSteps?: readonly InsightsWindowStep[]
  toolDetails?: readonly InsightsToolDetail[]
  commands?: InsightsCommands
  files?: InsightsFiles
  subagents?: readonly InsightsSubagent[]
  vitals?: InsightsVitals
  loadingOlder?: true
}

export interface InsightsPanelProps extends ContextPanelProps<InsightsContext> {
  revealFile?(ref: string): void
}
