// The Host retains this binding for the original input only. A draft contributes just its text.
import { createHash } from 'node:crypto'
import { messageBody, type ReplyFormat } from './message-format.ts'
import {
  chatLabel, cleanText, parseBotOpenId, profileArgs, resolveReplyProfile, validChatId, validMessageId,
  validOpenId, type BoundLarkAccount, type LarkRoute, type QueuedLarkEvent,
} from '../service/lark.ts'

export interface SourceReply {
  account: string
  destination: string
  message: string
  target: Record<string, string>
  chat?: { kind: 'private' | 'group'; title?: string; sender?: string; body: string; truncated?: true }
  receivedAt?: string
  conversation?: { key: string; kind: 'private' | 'group-mention' }
  /** Only for a Host with `conversationDecisions`: an older Host refuses a source with a field it does not know. */
  sender?: { key: string; name?: string }
}

export interface SourceReplyInput {
  target: Readonly<Record<string, string>>
  text: string
  operationId: string
  turnId?: string
  signal: AbortSignal
  authorize(): void
}

export type SourceReplyResult = { status: 'sent'; receipt: string; format: ReplyFormat } | { status: 'unknown' | 'unavailable' }
type Result = { code: number | null; signal: string | null; timedOut: boolean; stdout: string; stderr?: string }
type Invoke = (args: readonly string[], options: { signal: AbortSignal; input?: string }) => Promise<Result>

export interface SendSourceReplyHooks {
  /** Finalize an already-open CardKit 2.0 streaming card in place; return `undefined` to send a standard message. */
  finalizeCard?(
    turnId: string | undefined,
    text: string,
    signal: AbortSignal,
    authorize: () => void,
  ): Promise<SourceReplyResult | undefined>
  /** Runs best-effort after a reply has been verified as delivered (e.g. swap `Typing` reaction to `DONE`). */
  onDelivered?(turnId: string | undefined, target: Readonly<Record<string, string>>): void | Promise<void>
}

const routeHash = (route: LarkRoute): string => createHash('sha256').update(JSON.stringify(route)).digest('hex')
const succeeded = (res: Result): boolean => res.code === 0 && res.signal === null && !res.timedOut

/**
 * The stable identity of one person as one app sees them: an open_id belongs to the app that received the event. Only
 * event metadata goes in, never message text, and neither the route nor the profile's local name, so that editing
 * either leaves the person the same.
 */
export function senderKey(account: Pick<BoundLarkAccount, 'appId'>, senderId: string): string {
  return createHash('sha256').update(JSON.stringify(['lark-sender', account.appId, senderId])).digest('hex')
}

export function sourceReply(
  item: QueuedLarkEvent, route: LarkRoute, conversationReplies = false, conversationDefaults = false, conversationDecisions = false,
): SourceReply | undefined {
  const { account, event } = item
  if (!account || !validOpenId(account.botOpenId) || !validChatId(event.chatId) || !validMessageId(event.messageId)) return undefined
  const person = event.verifiedAudience && event.senderType === 'user' && validOpenId(event.senderId) && event.senderId !== account.botOpenId
  const kind = event.chatType === 'p2p' ? 'private'
    : event.chatType === 'group' && event.mentions.some(mention => mention.id === account.botOpenId) ? 'group-mention' : undefined
  const canRemember = conversationReplies && kind && person
  const arrival = item.receivedAt ? Date.parse(item.receivedAt) : NaN
  const reliableTime = Number.isFinite(arrival) && Number.isSafeInteger(event.createdAt)
  const routeRevision = routeHash(route)
  const text = event.content.replace(/\r\n?/gu, '\n')
  const body = cleanText(text, 2000)
  const namedChat = route.allowedChatIds === event.chatId ? chatLabel(route.name) : undefined
  const title = (event.chatType === 'p2p' ? event.senderName : event.chatName) ?? namedChat
  return {
    ...(conversationDefaults && event.verifiedAudience ? { chat: {
      kind: event.chatType === 'p2p' ? 'private' as const : 'group' as const,
      ...(title ? { title } : {}),
      ...(event.senderName ? { sender: event.senderName } : {}),
      body: body || `（${cleanText(event.messageType, 30)} 消息）`,
      ...(body.length < text.length ? { truncated: true as const } : {}),
    } } : {}),
    ...(canRemember && reliableTime ? { receivedAt: new Date(Math.min(arrival, event.createdAt!)).toISOString() } : {}),
    ...(canRemember ? { conversation: {
      kind,
      key: createHash('sha256').update(JSON.stringify([routeRevision, account.profile, account.appId, account.botOpenId,
        kind, event.chatId, kind === 'private' ? event.senderId : null])).digest('hex'),
    } } : {}),
    ...(conversationDecisions && person ? { sender: {
      key: senderKey(account, event.senderId),
      ...(event.senderName ? { name: event.senderName } : {}),
    } } : {}),
    account: `${account.profile}（机器人）`,
    destination: `${event.chatType === 'group' ? '群聊' : '私聊'} · ${event.chatId}`,
    message: cleanText(text, 300) || `（${cleanText(event.messageType, 30)} 消息）`,
    target: {
      route: route.id, routeHash: routeRevision, profile: account.profile,
      app: account.appId, bot: account.botOpenId, chat: event.chatId, message: event.messageId,
      ...(event.threadId ? { thread: 'true' } : {}),
    },
  }
}

export async function sendSourceReply(
  { target, text, operationId, turnId, signal, authorize }: SourceReplyInput,
  currentRoute: () => LarkRoute | undefined,
  invoke: Invoke,
  format: ReplyFormat | 'auto' | 'literal' = 'auto',
  hooks?: SendSourceReplyHooks,
): Promise<SourceReplyResult> {
  const route = currentRoute()
  const matchesRoute = (now: LarkRoute | undefined) =>
    now?.enabled && now.sourceReply === true && now.id === target.route && routeHash(now) === target.routeHash
  if (!route || !matchesRoute(route) || !validMessageId(target.message) || !validChatId(target.chat)
    || !validOpenId(target.bot) || !text.trim() || text.length > 4000 || signal.aborted
    || !/^[A-Za-z0-9_-]{1,50}$/u.test(operationId)) return { status: 'unavailable' }

  try {
    const profiles = await invoke(['profile', 'list'], { signal })
    const current = succeeded(profiles) && resolveReplyProfile(profiles.stdout, route.profile)
    if (!current || current.profile !== target.profile || current.appId !== target.app) return { status: 'unavailable' }
    const info = await invoke([...profileArgs(current.appId), 'api', 'GET', '/open-apis/bot/v3/info', '--as', 'bot', '--format', 'json'], { signal })
    if (!succeeded(info) || parseBotOpenId(info.stdout) !== target.bot || !matchesRoute(currentRoute()) || signal.aborted) {
      return { status: 'unavailable' }
    }
    authorize()
  } catch {
    return { status: 'unavailable' }
  }

  if (hooks?.finalizeCard) {
    try {
      const finalized = await hooks.finalizeCard(turnId, text, signal, authorize)
      if (finalized) {
        if (finalized.status === 'sent') {
          void Promise.resolve(hooks.onDelivered?.(turnId, target)).catch(() => undefined)
        }
        return finalized
      }
    } catch {
      // Fall through to standard reply delivery only if card finalization threw before touching the card.
    }
  }

  try {
    const { msg_type, content, format: sentAs } = messageBody(text, format)
    const data = { msg_type, content, uuid: operationId, ...(target.thread === 'true' ? { reply_in_thread: true } : {}) }
    const result = await invoke([
      ...profileArgs(target.app), 'api', 'POST', `/open-apis/im/v1/messages/${target.message}/reply`,
      '--as', 'bot', '--data', '-', '--format', 'json',
    ], { signal, input: JSON.stringify(data) })
    if (succeeded(result)) {
      const response = JSON.parse(result.stdout) as { ok?: unknown; data?: { message_id?: unknown; chat_id?: unknown } } | null
      const receipt = response?.data?.message_id
      if (response?.ok === true && typeof receipt === 'string' && validMessageId(receipt) && receipt !== target.message && response.data?.chat_id === target.chat) {
        void Promise.resolve(hooks?.onDelivered?.(turnId, target)).catch(() => undefined)
        return { status: 'sent', receipt, format: sentAs }
      }
    }
  } catch {
    // Once POST may have reached Lark, absence of a verifiable receipt is inconclusive.
  }
  return { status: 'unknown' }
}
