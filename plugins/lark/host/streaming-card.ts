// CardKit 2.0 streaming progress & typewriter reply manager for direct-reply Feishu / Lark turns.
// Only ever opens for turns whose conversation holds a verified direct-reply grant (`directReply === true`).
// Finalizes in-place during `sendSourceReply` so there is never a duplicate reply message, and cleanly
// falls back to ordinary message delivery when `cardkit:card:write` is missing or CardKit errors.
import { randomUUID } from 'node:crypto'
import { hasPlatformMarkup } from './message-format.ts'
import { profileArgs, validChatId, validMessageId, validOpenId } from '../service/lark.ts'

export const CARD_BODY_ELEMENT_ID = 'stream_body'
const APP_ID_RE = /^cli_[A-Za-z0-9_-]{1,60}$/u
const CARD_ID_RE = /^[A-Za-z0-9_.:-]{1,128}$/u
const DEFAULT_OPEN_DELAY_MS = 2_500
const DEFAULT_STREAM_THROTTLE_MS = 280
const SCOPE_COOLDOWN_MS = 10 * 60_000
const RATE_COOLDOWN_MS = 15_000
const BACKGROUND_TIMEOUT_MS = 8_000

export type LarkInvokeResult = {
  code: number | null
  signal: string | null
  timedOut: boolean
  stdout: string
  stderr?: string
}

export type LarkInvoke = (args: readonly string[], options: { signal: AbortSignal; input?: string }) => Promise<LarkInvokeResult>

export type LarkApiErrorKind = 'scope-missing' | 'rate-limited' | 'other'

export type CardFinalizeResult =
  | { status: 'sent'; receipt: string; format: 'markdown' }
  | { status: 'unknown' }
  | undefined

export function invokeSucceeded(res: LarkInvokeResult): boolean {
  return res.code === 0 && res.signal === null && !res.timedOut
}

export function validAppId(value: unknown): value is string {
  return typeof value === 'string' && APP_ID_RE.test(value.trim())
}

/** Classifies a failed Feishu OpenAPI / lark-cli invocation without retaining secrets or raw payloads. */
export function classifyLarkApiError(res: LarkInvokeResult): LarkApiErrorKind {
  let codeNum: number | undefined
  let message = ''
  try {
    const parsed = JSON.parse(res.stdout) as {
      code?: unknown
      msg?: unknown
      error?: { code?: unknown; message?: unknown }
    } | null
    if (parsed && typeof parsed === 'object') {
      if (typeof parsed.code === 'number') codeNum = parsed.code
      else if (typeof parsed.error?.code === 'number') codeNum = parsed.error.code
      if (typeof parsed.msg === 'string') message += ` ${parsed.msg}`
      if (typeof parsed.error?.message === 'string') message += ` ${parsed.error.message}`
    }
  } catch {
    // Non-JSON output; inspect stderr/stdout text patterns below.
  }
  const combined = `${message} ${res.stderr ?? ''} ${res.stdout.slice(0, 400)}`
  if (
    codeNum === 99991672
    || codeNum === 99991663
    || codeNum === 99991664
    || codeNum === 99991668
    || /\b99991672\b|\b99991663\b|\b99991664\b|cardkit:card|im:message\.reactions|access denied|no permission|lacks? required .*scope/iu.test(
      combined,
    )
  )
    return 'scope-missing'
  if (
    codeNum === 99991400
    || codeNum === 99991429
    || codeNum === 429
    || /\b99991400\b|\b99991429\b|\b429\b|too many requests|rate[- ]?limit|frequency limit/iu.test(combined)
  )
    return 'rate-limited'
  return 'other'
}

export function canRenderInCardKit(text: string): boolean {
  return text.trim().length > 0 && text.length <= 4000 && !hasPlatformMarkup(text)
}

/** Single-line chat preview summary shown in Feishu's conversation list (<= 60 chars, no lone surrogates). */
export function compactCardSummary(text: string, fallback = '新回复'): string {
  const flat = text
    .replace(/```[A-Za-z0-9_-]*\n?/gu, ' ')
    .replace(/[`#>*_~]/gu, '')
    .replace(/\s+/gu, ' ')
    .trim()
  if (!flat) return fallback
  const clipped = flat.length > 60 ? `${flat.slice(0, 59).replace(/[\uD800-\uDBFF]$/u, '')}…` : flat
  return clipped || fallback
}

/** Card JSON 2.0 payload for `POST /open-apis/cardkit/v1/cards`. */
export function buildStreamingCardData(initialContent: string, summary: string) {
  return {
    type: 'card_json',
    data: JSON.stringify({
      schema: '2.0',
      config: {
        streaming_mode: true,
        update_multi: true,
        summary: { content: compactCardSummary(summary, '正在思考…') },
        streaming_config: {
          print_frequency_ms: { default: 50, android: 50, ios: 50, pc: 50 },
          print_step: { default: 2, android: 2, ios: 2, pc: 2 },
          print_strategy: 'fast',
        },
      },
      body: {
        elements: [
          {
            tag: 'markdown',
            content: initialContent,
            element_id: CARD_BODY_ELEMENT_ID,
          },
        ],
      },
    }),
  }
}

/** Reply payload referencing a CardKit entity for `POST /open-apis/im/v1/messages/:id/reply`. */
export function buildCardReplyPayload(cardId: string, uuid: string, replyInThread: boolean) {
  return {
    msg_type: 'interactive',
    content: JSON.stringify({ type: 'card', data: { card_id: cardId } }),
    uuid,
    ...(replyInThread ? { reply_in_thread: true } : {}),
  }
}

/** Element text update payload for `PUT /open-apis/cardkit/v1/cards/:card_id/elements/:element_id/content`. */
export function buildStreamContentPayload(content: string, sequence: number, uuid: string) {
  return { content, sequence, uuid }
}

/** Finalize payload closing `streaming_mode` for `PATCH /open-apis/cardkit/v1/cards/:card_id/settings`. */
export function buildStreamCloseSettingsPayload(summary: string, sequence: number, uuid: string) {
  return {
    settings: JSON.stringify({
      config: {
        streaming_mode: false,
        update_multi: true,
        summary: { content: compactCardSummary(summary) },
      },
    }),
    sequence,
    uuid,
  }
}

interface CardSession {
  turnId: string
  appId: string
  messageId: string
  chatId: string
  replyInThread: boolean
  cardId?: string
  cardMessageId?: string
  sequence: number
  openedWithBody: boolean
  lastContent?: string
  lastSentAt: number
  pendingContent?: string
  pendingAuthorize?: () => void
  flushTimer?: ReturnType<typeof setTimeout>
  openTimer?: ReturnType<typeof setTimeout>
  latestActivity: string
  closed: boolean
  queue: Promise<void>
}

export interface StreamingCardManagerOptions {
  enabled: boolean
  invoke: LarkInvoke
  openDelayMs?: number
  streamThrottleMs?: number
  now?: () => number
}

function parseCardId(stdout: string): string | undefined {
  try {
    const parsed = JSON.parse(stdout) as { ok?: unknown; code?: unknown; data?: { card_id?: unknown } } | null
    const ok = parsed?.ok === true || parsed?.code === 0
    const cardId = parsed?.data?.card_id
    return ok && typeof cardId === 'string' && CARD_ID_RE.test(cardId) ? cardId : undefined
  } catch {
    return undefined
  }
}

function parseReplyMessageId(stdout: string, expectedChatId: string, sourceMessageId: string): string | undefined {
  try {
    const parsed = JSON.parse(stdout) as {
      ok?: unknown
      code?: unknown
      data?: { message_id?: unknown; chat_id?: unknown }
    } | null
    const ok = parsed?.ok === true || parsed?.code === 0
    const messageId = parsed?.data?.message_id
    if (
      ok
      && typeof messageId === 'string'
      && validMessageId(messageId)
      && messageId !== sourceMessageId
      && parsed?.data?.chat_id === expectedChatId
    )
      return messageId
  } catch {
    // Malformed reply envelope.
  }
  return undefined
}

function parseApiOk(stdout: string): boolean {
  try {
    const parsed = JSON.parse(stdout) as { ok?: unknown; code?: unknown } | null
    return Boolean(parsed && (parsed.ok === true || parsed.code === 0))
  } catch {
    return false
  }
}

export class LarkStreamingCardManager {
  private readonly sessions = new Map<string, CardSession>()
  private readonly scopeBlockedUntil = new Map<string, number>()
  private readonly rateBlockedUntil = new Map<string, number>()
  private readonly scopeMissingApps = new Set<string>()
  private readonly options: StreamingCardManagerOptions
  private readonly now: () => number
  private readonly openDelayMs: number
  private readonly streamThrottleMs: number
  private disposed = false

  constructor(options: StreamingCardManagerOptions) {
    this.options = options
    this.now = options.now ?? Date.now
    this.openDelayMs = options.openDelayMs ?? DEFAULT_OPEN_DELAY_MS
    this.streamThrottleMs = options.streamThrottleMs ?? DEFAULT_STREAM_THROTTLE_MS
  }

  hasScopeMissing(): boolean {
    return this.scopeMissingApps.size > 0
  }

  private isBlocked(appId: string): boolean {
    const current = this.now()
    return (this.scopeBlockedUntil.get(appId) ?? 0) > current || (this.rateBlockedUntil.get(appId) ?? 0) > current
  }

  private noteFailure(appId: string, res: LarkInvokeResult): void {
    const kind = classifyLarkApiError(res)
    if (kind === 'scope-missing') {
      this.scopeMissingApps.add(appId)
      this.scopeBlockedUntil.set(appId, this.now() + SCOPE_COOLDOWN_MS)
    } else if (kind === 'rate-limited') {
      this.rateBlockedUntil.set(appId, this.now() + RATE_COOLDOWN_MS)
    }
  }

  private ensureSession(turnId: string, target: Readonly<Record<string, string>>): CardSession | undefined {
    if (!this.options.enabled || this.disposed) return undefined
    const existing = this.sessions.get(turnId)
    if (existing) return existing.closed ? undefined : existing
    if (!validAppId(target.app) || !validMessageId(target.message) || !validChatId(target.chat) || !validOpenId(target.bot))
      return undefined
    if (this.isBlocked(target.app)) return undefined
    const session: CardSession = {
      turnId,
      appId: target.app.trim(),
      messageId: target.message.trim(),
      chatId: target.chat.trim(),
      replyInThread: target.thread === 'true',
      sequence: 0,
      openedWithBody: false,
      lastSentAt: 0,
      latestActivity: '正在思考…',
      closed: false,
      queue: Promise.resolve(),
    }
    this.sessions.set(turnId, session)
    return session
  }

  private serial(session: CardSession, work: () => Promise<void>): Promise<void> {
    const next = session.queue.catch(() => undefined).then(work)
    session.queue = next.catch(() => undefined)
    return next
  }

  /** Arms a delayed thinking card for long-running direct-reply turns so short answers stay single-shot. */
  onAccepted(turnId: string, target: Readonly<Record<string, string>>, directReply: boolean): void {
    if (!directReply || !this.options.enabled || this.disposed) return
    const session = this.ensureSession(turnId, target)
    if (!session || session.openTimer || session.cardId) return
    session.openTimer = setTimeout(() => {
      session.openTimer = undefined
      if (this.disposed || session.closed || session.cardId || this.isBlocked(session.appId)) return
      void this.serial(session, async () => {
        if (this.disposed || session.closed || session.cardId || this.isBlocked(session.appId)) return
        await this.openCard(session, session.latestActivity, false, AbortSignal.timeout(BACKGROUND_TIMEOUT_MS))
      })
    }, this.openDelayMs)
  }

  /** Updates the high-level status label; cancels delayed card opening if direct-reply permission was revoked. */
  onWorking(turnId: string, target: Readonly<Record<string, string>>, directReply: boolean, activity: string): void {
    const session = this.sessions.get(turnId)
    if (!directReply) {
      if (session?.openTimer) {
        clearTimeout(session.openTimer)
        session.openTimer = undefined
      }
      return
    }
    const active = session ?? this.ensureSession(turnId, target)
    if (!active || active.closed) return
    active.latestActivity = activity || '正在思考…'
    if (active.cardId && !active.openedWithBody && active.lastContent !== active.latestActivity) {
      this.scheduleFlush(active, active.latestActivity)
    }
  }

  /** Streams verified `latch-reply` body text into the card with throttling and latest-wins coalescing. */
  onStreaming(
    turnId: string,
    target: Readonly<Record<string, string>>,
    text: string,
    signal: AbortSignal,
    authorize: () => void,
  ): void {
    if (!this.options.enabled || this.disposed || !canRenderInCardKit(text)) return
    const session = this.ensureSession(turnId, target)
    if (!session || session.closed || this.isBlocked(session.appId)) return
    if (session.openTimer) {
      clearTimeout(session.openTimer)
      session.openTimer = undefined
    }
    if (!session.cardId) {
      void this.serial(session, async () => {
        if (this.disposed || session.closed || signal.aborted || this.isBlocked(session.appId)) return
        try {
          authorize()
        } catch {
          return
        }
        if (!session.cardId) {
          await this.openCard(session, text, true, signal)
        } else if (session.lastContent !== text) {
          await this.putContent(session, text, signal)
          session.openedWithBody = true
        }
      })
      return
    }
    session.openedWithBody = true
    this.scheduleFlush(session, text, authorize)
  }

  private scheduleFlush(session: CardSession, content: string, authorize?: () => void): void {
    if (session.closed || this.disposed) return
    session.pendingContent = content
    if (authorize) session.pendingAuthorize = authorize
    if (session.flushTimer) return
    const elapsed = this.now() - session.lastSentAt
    const wait = Math.max(0, this.streamThrottleMs - elapsed)
    session.flushTimer = setTimeout(() => {
      session.flushTimer = undefined
      if (this.disposed || session.closed) return
      const nextText = session.pendingContent
      const nextAuth = session.pendingAuthorize
      session.pendingContent = undefined
      session.pendingAuthorize = undefined
      if (!nextText || nextText === session.lastContent) return
      void this.serial(session, async () => {
        if (this.disposed || session.closed || !session.cardId || this.isBlocked(session.appId)) return
        try {
          nextAuth?.()
        } catch {
          return
        }
        await this.putContent(session, nextText, AbortSignal.timeout(BACKGROUND_TIMEOUT_MS))
      })
    }, wait)
  }

  private async openCard(session: CardSession, initialContent: string, isBody: boolean, signal: AbortSignal): Promise<void> {
    if (this.isBlocked(session.appId) || signal.aborted) return
    const createRes = await this.options
      .invoke([...profileArgs(session.appId), 'api', 'POST', '/open-apis/cardkit/v1/cards', '--as', 'bot', '--data', '-', '--format', 'json'], {
        signal,
        input: JSON.stringify(buildStreamingCardData(initialContent, isBody ? initialContent : session.latestActivity)),
      })
      .catch(() => undefined)
    if (!createRes || !invokeSucceeded(createRes)) {
      if (createRes) this.noteFailure(session.appId, createRes)
      return
    }
    const cardId = parseCardId(createRes.stdout)
    if (!cardId) {
      this.noteFailure(session.appId, createRes)
      return
    }
    const replyRes = await this.options
      .invoke(
        [
          ...profileArgs(session.appId),
          'api',
          'POST',
          `/open-apis/im/v1/messages/${session.messageId}/reply`,
          '--as',
          'bot',
          '--data',
          '-',
          '--format',
          'json',
        ],
        {
          signal,
          input: JSON.stringify(buildCardReplyPayload(cardId, randomUUID(), session.replyInThread)),
        },
      )
      .catch(() => undefined)
    if (!replyRes || !invokeSucceeded(replyRes)) {
      if (replyRes) this.noteFailure(session.appId, replyRes)
      return
    }
    const cardMessageId = parseReplyMessageId(replyRes.stdout, session.chatId, session.messageId)
    if (!cardMessageId) {
      this.noteFailure(session.appId, replyRes)
      return
    }
    session.cardId = cardId
    session.cardMessageId = cardMessageId
    session.openedWithBody = isBody
    session.lastContent = initialContent
    session.lastSentAt = this.now()
  }

  private async putContent(session: CardSession, content: string, signal: AbortSignal): Promise<boolean> {
    if (!session.cardId || signal.aborted) return false
    const sequence = ++session.sequence
    const res = await this.options
      .invoke(
        [
          ...profileArgs(session.appId),
          'api',
          'PUT',
          `/open-apis/cardkit/v1/cards/${session.cardId}/elements/${CARD_BODY_ELEMENT_ID}/content`,
          '--as',
          'bot',
          '--data',
          '-',
          '--format',
          'json',
        ],
        {
          signal,
          input: JSON.stringify(buildStreamContentPayload(content, sequence, randomUUID())),
        },
      )
      .catch(() => undefined)
    if (!res || !invokeSucceeded(res) || !parseApiOk(res.stdout)) {
      if (res) this.noteFailure(session.appId, res)
      return false
    }
    session.lastContent = content
    session.lastSentAt = this.now()
    return true
  }

  private async closeStreamingMode(session: CardSession, summary: string, signal: AbortSignal): Promise<boolean> {
    if (!session.cardId || signal.aborted) return false
    const sequence = ++session.sequence
    const res = await this.options
      .invoke(
        [
          ...profileArgs(session.appId),
          'api',
          'PATCH',
          `/open-apis/cardkit/v1/cards/${session.cardId}/settings`,
          '--as',
          'bot',
          '--data',
          '-',
          '--format',
          'json',
        ],
        {
          signal,
          input: JSON.stringify(buildStreamCloseSettingsPayload(summary, sequence, randomUUID())),
        },
      )
      .catch(() => undefined)
    if (!res || !invokeSucceeded(res) || !parseApiOk(res.stdout)) {
      if (res) this.noteFailure(session.appId, res)
      return false
    }
    return true
  }

  private async recallCardMessage(session: CardSession, signal: AbortSignal): Promise<boolean> {
    if (!session.cardMessageId || signal.aborted) return false
    const res = await this.options
      .invoke(
        [
          ...profileArgs(session.appId),
          'api',
          'DELETE',
          `/open-apis/im/v1/messages/${session.cardMessageId}`,
          '--as',
          'bot',
          '--format',
          'json',
        ],
        { signal },
      )
      .catch(() => undefined)
    return Boolean(res && invokeSucceeded(res) && parseApiOk(res.stdout))
  }

  private clearTimers(session: CardSession): void {
    if (session.openTimer) {
      clearTimeout(session.openTimer)
      session.openTimer = undefined
    }
    if (session.flushTimer) {
      clearTimeout(session.flushTimer)
      session.flushTimer = undefined
    }
    session.pendingContent = undefined
    session.pendingAuthorize = undefined
  }

  /**
   * Called inside `sendSourceReply` after route, account, bot and Host authorization checks pass.
   * - Returns `undefined` if no card opened (caller delivers a standard message reply).
   * - Finalizes the open CardKit card in-place and returns `{ status: 'sent', receipt, format: 'markdown' }`.
   */
  async finalizeInReply(
    turnId: string | undefined,
    text: string,
    signal: AbortSignal,
    authorize: () => void,
  ): Promise<CardFinalizeResult> {
    if (!turnId) return undefined
    const session = this.sessions.get(turnId)
    if (!session) return undefined
    this.clearTimers(session)
    session.closed = true
    this.sessions.delete(turnId)
    await session.queue.catch(() => undefined)
    if (!session.cardId || !session.cardMessageId) return undefined

    // If only a thinking placeholder opened and the final reply uses literal platform markup, recall it and
    // fall back to a literal post message so tags render verbatim.
    if (!canRenderInCardKit(text) && !session.openedWithBody) {
      await this.recallCardMessage(session, signal).catch(() => undefined)
      return undefined
    }

    try {
      authorize()
    } catch {
      return undefined
    }

    if (session.lastContent !== text) {
      const updated = await this.putContent(session, text, signal)
      if (!updated) return { status: 'unknown' }
    }
    const closed = await this.closeStreamingMode(session, text, signal)
    if (!closed) {
      // One retry with next monotonic sequence in case of transient sequence/network race.
      await this.closeStreamingMode(session, text, signal).catch(() => undefined)
    }
    return { status: 'sent', receipt: session.cardMessageId, format: 'markdown' }
  }

  /** Cleans up or recalls any open card when a turn settles without going through `finalizeInReply`. */
  async onSettled(
    turnId: string,
    outcome: 'replied' | 'review-pending' | 'failed' | 'cancelled' | 'no-reply',
    signal?: AbortSignal,
  ): Promise<void> {
    const session = this.sessions.get(turnId)
    if (!session) return
    this.clearTimers(session)
    session.closed = true
    this.sessions.delete(turnId)
    await session.queue.catch(() => undefined)
    if (!session.cardId || !session.cardMessageId) return
    const effectiveSignal = signal ?? AbortSignal.timeout(BACKGROUND_TIMEOUT_MS)

    if (!session.openedWithBody) {
      const recalled = await this.recallCardMessage(session, effectiveSignal)
      if (recalled) return
      const fallbackText =
        outcome === 'review-pending'
          ? '回复草稿已生成，等待在 Latch 中审阅。'
          : outcome === 'cancelled'
            ? '本次处理已取消。'
            : outcome === 'failed'
              ? '本次处理未完成，请在 Latch 中查看。'
              : '本次处理已结束。'
      await this.putContent(session, fallbackText, effectiveSignal)
      await this.closeStreamingMode(session, fallbackText, effectiveSignal)
      return
    }

    // Partial body was already rendered; close streaming mode cleanly with a short notice rather than leaving a stuck cursor.
    if (outcome !== 'replied') {
      const note =
        outcome === 'review-pending'
          ? '\n\n---\n*已转入 Latch 审阅*'
          : outcome === 'cancelled'
            ? '\n\n---\n*本次回复已取消*'
            : '\n\n---\n*本次回复未完成，请在 Latch 中查看*'
      const next = `${session.lastContent ?? ''}${note}`
      await this.putContent(session, next, effectiveSignal)
      await this.closeStreamingMode(session, session.lastContent ?? '回复未完成', effectiveSignal)
    } else {
      await this.closeStreamingMode(session, session.lastContent ?? '回复完成', effectiveSignal)
    }
  }

  dispose(): void {
    this.disposed = true
    for (const session of this.sessions.values()) {
      this.clearTimers(session)
      session.closed = true
    }
    this.sessions.clear()
  }
}
