// Unified turn-feedback coordinator for the official Lark / Feishu plugin.
// - Manages message emoji reactions: adds `Typing` when an inbound turn is accepted, swaps `Typing` -> `DONE`
//   once the reply is confirmed delivered (default `'typing-done'`), or cleanly removes `Typing` on non-reply
//   settlements (`review-pending`, `failed`, `cancelled`, `no-reply`).
// - Delegates direct-reply live progress & typewriter updates to `LarkStreamingCardManager`.
// - Serializes reaction mutations per turn so `DELETE Typing` never races an in-flight `POST Typing`, and trips
//   scoped circuit breakers on missing permissions or 429 rate limits so main reply delivery is never impacted.
import { profileArgs, validMessageId } from '../service/lark.ts'
import {
  classifyLarkApiError,
  invokeSucceeded,
  LarkStreamingCardManager,
  validAppId,
  type CardFinalizeResult,
  type LarkInvoke,
} from './streaming-card.ts'

export type ReactionFeedbackMode = 'typing-done' | 'typing-only' | 'off'

export type RuntimeFeedbackPhase = 'accepted' | 'working' | 'waiting-input' | 'streaming' | 'settled'
export type RuntimeFeedbackOutcome = 'replied' | 'review-pending' | 'failed' | 'cancelled' | 'no-reply'

/** Runtime mirror of Latch SDK's `PluginFeedbackEvent`. */
export interface RuntimeFeedbackEvent {
  turnId: string
  target: Readonly<Record<string, string>>
  phase: RuntimeFeedbackPhase
  directReply: boolean
  activity?: string
  text?: string
  outcome?: RuntimeFeedbackOutcome
  receipt?: string
  signal: AbortSignal
  authorize(): void
}

export interface LarkFeedbackDiagnostics {
  reactionMode: ReactionFeedbackMode
  streamingCards: boolean
  conversationFeedbackSupport: boolean
  reactionScopeMissing?: true
  cardkitScopeMissing?: true
}

const TYPING_EMOJI = 'Typing'
const DONE_EMOJI = 'DONE'
const REACTION_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/u
const SCOPE_COOLDOWN_MS = 10 * 60_000
const RATE_COOLDOWN_MS = 15_000
const REACTION_TTL_MS = 30 * 60_000
const REACTION_TIMEOUT_MS = 8_000

export function normalizeReactionMode(value: unknown): ReactionFeedbackMode {
  return value === 'typing-only' || value === 'off' ? value : 'typing-done'
}

interface ReactionEntry {
  turnId: string
  messageKey: string
  appId: string
  messageId: string
  reactionId?: string
  addedAt: number
  settled: boolean
  doneAdded: boolean
  queue: Promise<void>
}

export interface LarkFeedbackManagerOptions {
  reactionMode: ReactionFeedbackMode
  streamingCards: boolean
  conversationFeedbackSupport: boolean
  invoke: LarkInvoke
  now?: () => number
  cardOpenDelayMs?: number
  cardStreamThrottleMs?: number
}

function parseReactionId(stdout: string): string | undefined {
  try {
    const parsed = JSON.parse(stdout) as { ok?: unknown; code?: unknown; data?: { reaction_id?: unknown } } | null
    const ok = parsed?.ok === true || parsed?.code === 0
    const id = parsed?.data?.reaction_id
    return ok && typeof id === 'string' && REACTION_ID_RE.test(id) ? id : undefined
  } catch {
    return undefined
  }
}

export class LarkFeedbackManager {
  private readonly reactions = new Map<string, ReactionEntry>()
  private readonly byMessage = new Map<string, string>()
  private readonly reactionScopeBlockedUntil = new Map<string, number>()
  private readonly reactionRateBlockedUntil = new Map<string, number>()
  private readonly reactionScopeMissingApps = new Set<string>()
  private readonly options: LarkFeedbackManagerOptions
  private readonly streaming: LarkStreamingCardManager
  private readonly now: () => number
  private disposed = false

  constructor(options: LarkFeedbackManagerOptions) {
    this.options = options
    this.now = options.now ?? Date.now
    this.streaming = new LarkStreamingCardManager({
      enabled: options.streamingCards,
      invoke: options.invoke,
      ...(options.cardOpenDelayMs !== undefined ? { openDelayMs: options.cardOpenDelayMs } : {}),
      ...(options.cardStreamThrottleMs !== undefined ? { streamThrottleMs: options.cardStreamThrottleMs } : {}),
      now: this.now,
    })
  }

  diagnostics(): LarkFeedbackDiagnostics {
    return {
      reactionMode: this.options.reactionMode,
      streamingCards: this.options.streamingCards,
      conversationFeedbackSupport: this.options.conversationFeedbackSupport,
      ...(this.reactionScopeMissingApps.size > 0 ? { reactionScopeMissing: true as const } : {}),
      ...(this.streaming.hasScopeMissing() ? { cardkitScopeMissing: true as const } : {}),
    }
  }

  private reactionBlocked(appId: string): boolean {
    const current = this.now()
    return (
      (this.reactionScopeBlockedUntil.get(appId) ?? 0) > current
      || (this.reactionRateBlockedUntil.get(appId) ?? 0) > current
    )
  }

  private noteReactionFailure(appId: string, res: Awaited<ReturnType<LarkInvoke>>): void {
    const kind = classifyLarkApiError(res)
    if (kind === 'scope-missing') {
      this.reactionScopeMissingApps.add(appId)
      this.reactionScopeBlockedUntil.set(appId, this.now() + SCOPE_COOLDOWN_MS)
    } else if (kind === 'rate-limited') {
      this.reactionRateBlockedUntil.set(appId, this.now() + RATE_COOLDOWN_MS)
    }
  }

  private sweepExpired(): void {
    const cutoff = this.now() - REACTION_TTL_MS
    for (const [turnId, entry] of this.reactions) {
      if (entry.addedAt >= cutoff) continue
      this.reactions.delete(turnId)
      if (this.byMessage.get(entry.messageKey) === turnId) this.byMessage.delete(entry.messageKey)
      if (entry.reactionId && !entry.settled && !this.disposed) {
        void this.deleteReaction(entry.appId, entry.messageId, entry.reactionId, AbortSignal.timeout(REACTION_TIMEOUT_MS))
      }
    }
  }

  private serial(entry: ReactionEntry, work: () => Promise<void>): Promise<void> {
    const next = entry.queue.catch(() => undefined).then(work)
    entry.queue = next.catch(() => undefined)
    return next
  }

  private async postReaction(
    appId: string,
    messageId: string,
    emojiType: string,
    signal: AbortSignal,
  ): Promise<string | undefined> {
    if (this.disposed || this.reactionBlocked(appId) || signal.aborted) return undefined
    const res = await this.options
      .invoke(
        [
          ...profileArgs(appId),
          'api',
          'POST',
          `/open-apis/im/v1/messages/${messageId}/reactions`,
          '--as',
          'bot',
          '--data',
          '-',
          '--format',
          'json',
        ],
        {
          signal,
          input: JSON.stringify({ reaction_type: { emoji_type: emojiType } }),
        },
      )
      .catch(() => undefined)
    if (!res || !invokeSucceeded(res)) {
      if (res) this.noteReactionFailure(appId, res)
      return undefined
    }
    const id = parseReactionId(res.stdout)
    if (!id) this.noteReactionFailure(appId, res)
    return id
  }

  private async deleteReaction(appId: string, messageId: string, reactionId: string, signal: AbortSignal): Promise<void> {
    if (this.reactionBlocked(appId) || signal.aborted) return
    const res = await this.options
      .invoke(
        [
          ...profileArgs(appId),
          'api',
          'DELETE',
          `/open-apis/im/v1/messages/${messageId}/reactions/${reactionId}`,
          '--as',
          'bot',
          '--format',
          'json',
        ],
        { signal },
      )
      .catch(() => undefined)
    if (res && !invokeSucceeded(res)) this.noteReactionFailure(appId, res)
  }

  private startTyping(turnId: string, target: Readonly<Record<string, string>>, signal?: AbortSignal): Promise<void> {
    if (this.disposed || this.options.reactionMode === 'off') return Promise.resolve()
    this.sweepExpired()
    if (!validAppId(target.app) || !validMessageId(target.message)) return Promise.resolve()
    const appId = target.app.trim()
    const messageId = target.message.trim()
    if (this.reactionBlocked(appId)) return Promise.resolve()
    if (this.reactions.has(turnId)) return Promise.resolve()
    const messageKey = `${appId}:${messageId}`
    const entry: ReactionEntry = {
      turnId,
      messageKey,
      appId,
      messageId,
      addedAt: this.now(),
      settled: false,
      doneAdded: false,
      queue: Promise.resolve(),
    }
    this.reactions.set(turnId, entry)
    this.byMessage.set(messageKey, turnId)
    return this.serial(entry, async () => {
      if (this.disposed || entry.settled) return
      const id = await this.postReaction(appId, messageId, TYPING_EMOJI, signal ?? AbortSignal.timeout(REACTION_TIMEOUT_MS))
      if (id) entry.reactionId = id
    })
  }

  private settleReaction(turnId: string, addDone: boolean, signal?: AbortSignal): Promise<void> {
    const entry = this.reactions.get(turnId)
    if (!entry) return Promise.resolve()
    return this.serial(entry, async () => {
      if (entry.settled && (!addDone || entry.doneAdded)) return
      entry.settled = true
      const effectiveSignal = signal ?? AbortSignal.timeout(REACTION_TIMEOUT_MS)
      if (entry.reactionId) {
        const reactionId = entry.reactionId
        entry.reactionId = undefined
        await this.deleteReaction(entry.appId, entry.messageId, reactionId, effectiveSignal)
      }
      if (addDone && this.options.reactionMode === 'typing-done' && !entry.doneAdded) {
        entry.doneAdded = true
        await this.postReaction(entry.appId, entry.messageId, DONE_EMOJI, effectiveSignal)
      }
      this.reactions.delete(turnId)
      if (this.byMessage.get(entry.messageKey) === turnId) this.byMessage.delete(entry.messageKey)
    })
  }

  /** Handles one Host-emitted turn-feedback event (`registerFeedbackHandler`). Never throws. */
  async handle(event: RuntimeFeedbackEvent): Promise<void> {
    if (this.disposed) return
    try {
      switch (event.phase) {
        case 'accepted':
          this.streaming.onAccepted(event.turnId, event.target, event.directReply)
          await this.startTyping(event.turnId, event.target, event.signal)
          return
        case 'working':
        case 'waiting-input':
          this.streaming.onWorking(event.turnId, event.target, event.directReply, event.activity ?? '正在思考…')
          return
        case 'streaming':
          if (event.directReply && event.text) {
            this.streaming.onStreaming(event.turnId, event.target, event.text, event.signal, event.authorize)
          }
          return
        case 'settled': {
          const outcome = event.outcome ?? 'no-reply'
          await Promise.all([
            this.streaming.onSettled(event.turnId, outcome, event.signal),
            this.settleReaction(event.turnId, outcome === 'replied', event.signal),
          ])
          return
        }
      }
    } catch {
      // Best-effort UX feedback must never disrupt Host turns or reply processing.
    }
  }

  /**
   * Fallback for older Latch Hosts without `conversationFeedback`: adds `Typing` right after an accepted,
   * non-held, non-replayed source-reply trigger.
   */
  onLegacyAccepted(target: Readonly<Record<string, string>>): void {
    if (this.options.conversationFeedbackSupport || this.disposed) return
    if (!validAppId(target.app) || !validMessageId(target.message)) return
    const key = `legacy:${target.app.trim()}:${target.message.trim()}`
    void this.startTyping(key, target)
  }

  /**
   * Finalizes an open CardKit 2.0 streaming card inside `sendSourceReply` before falling back to normal send.
   */
  finalizeReplyCard(
    turnId: string | undefined,
    text: string,
    signal: AbortSignal,
    authorize: () => void,
  ): Promise<CardFinalizeResult> {
    return this.streaming.finalizeInReply(turnId, text, signal, authorize)
  }

  /**
   * Called immediately after `sendSourceReply` confirms a message was sent.
   * Swaps any active `Typing` reaction to `DONE`, or adds `DONE` directly for later human-approved review replies.
   */
  async onReplyDelivered(turnId: string | undefined, target: Readonly<Record<string, string>>): Promise<void> {
    if (this.disposed || this.options.reactionMode === 'off') return
    if (!validAppId(target.app) || !validMessageId(target.message)) return
    const appId = target.app.trim()
    const messageId = target.message.trim()
    const messageKey = `${appId}:${messageId}`
    const trackedId = (turnId && this.reactions.has(turnId) ? turnId : undefined) ?? this.byMessage.get(messageKey)
    if (trackedId) {
      await this.settleReaction(trackedId, true)
      return
    }
    // Review-mode reply approved later after `Typing` was already cleared on `review-pending`.
    if (this.options.reactionMode === 'typing-done') {
      await this.postReaction(appId, messageId, DONE_EMOJI, AbortSignal.timeout(REACTION_TIMEOUT_MS))
    }
  }

  /** Best-effort cleanup of timers and any dangling `Typing` reactions on plugin disable/reload. */
  async dispose(): Promise<void> {
    this.disposed = true
    this.streaming.dispose()
    const active = [...this.reactions.values()]
    this.reactions.clear()
    this.byMessage.clear()
    await Promise.allSettled(
      active.map(async entry => {
        await entry.queue.catch(() => undefined)
        if (entry.reactionId && !entry.settled) {
          await this.deleteReaction(entry.appId, entry.messageId, entry.reactionId, AbortSignal.timeout(1500))
        }
      }),
    )
  }
}
