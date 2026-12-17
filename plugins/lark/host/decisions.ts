// An Agent's pending single-choice question, shown as one plain message in the conversation its turn came from, and a
// number sent back there taken as the choice. The Host decides everything that matters: whether a question may leave
// Latch, who may answer it and whether a choice counts. This module only writes the message, recognises a number and
// reports it with the identity of the event that carried it. Everything is kept in memory and bounded; after a restart
// or a new activation an old question can only be answered in Latch.
import { createHash } from 'node:crypto'
import type {
  PluginDecisionInput, PluginDecisionOffer, PluginDecisionOfferResult, PluginDecisionRefusal, PluginDecisionResult,
  PluginDecisionSettlement,
} from './decisions-sdk.ts'
import type { SourceReply, SourceReplyInput, SourceReplyResult } from './source-reply.ts'
import { cleanText, matchRoutes, normalizeForBot, type LarkMessageEvent, type LarkRoute, type QueuedLarkEvent } from '../service/lark.ts'

/** Decisions this activation has shown and not yet heard the end of. */
export const MAX_SHOWN = 256
/** Triggers remembered so that a question can be tied to the conversation its turn came from. */
const MAX_ORIGINS = 256
/** Events already judged, so that an event pulled again is neither reported nor forwarded twice. */
const MAX_VERDICTS = 1024
/** The Host offers two to six choices; a single digit is the most a number reply is asked to carry. */
const MAX_OPTIONS = 9

type Target = Readonly<Record<string, string>>

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])
const oneLine = (value: unknown, max: number): string => (typeof value === 'string' ? cleanText(value.replace(/\s+/gu, ' '), max) : '')

function put<V>(map: Map<string, V>, key: string, value: V, max: number): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > max) map.delete(map.keys().next().value!)
}

/**
 * The choice a message makes among `count` numbered options, or undefined. Only a bare number counts, in ASCII or
 * full-width digits, with at most one closing `.`, `、` or `。`: a sentence that happens to hold a number is a message.
 */
export function parseChoice(text: string, count: number): number | undefined {
  const match = /^([1-9１-９][0-9０-９]?)[.、。]?$/u.exec(text.trim())
  if (!match) return undefined
  const value = Number(match[1]!.replace(/[０-９]/gu, digit => String.fromCharCode(digit.charCodeAt(0) - 0xfee0)))
  return value >= 1 && value <= count ? value : undefined
}

/** What a text message says once this bot's own mention is taken out; undefined for anything that is not plain text. */
export function choiceText(event: LarkMessageEvent, botOpenId: string | undefined): string | undefined {
  return event.messageType === 'text' ? normalizeForBot(event, botOpenId).content : undefined
}

/** `HH:mm` on the day of `now`, with the date in front on another day. `timeZone` defaults to this computer's. */
export function clock(until: number, now: number, timeZone?: string): string {
  const format = new Intl.DateTimeFormat('en-US', {
    ...(timeZone ? { timeZone } : {}),
    hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  const parts = (stamp: number): Record<string, string> => Object.fromEntries(format.formatToParts(stamp).map(part => [part.type, part.value]))
  const end = parts(until)
  const start = parts(now)
  const time = `${(end.hour ?? '').padStart(2, '0')}:${(end.minute ?? '').padStart(2, '0')}`
  return end.year === start.year && end.month === start.month && end.day === start.day ? time : `${end.month}月${end.day}日 ${time}`
}

/**
 * The one message that shows a question. The title is the Host's; lines and labels are the Agent's and untrusted, so
 * each is flattened to one line here and the whole text is sent as literal text. Undefined when there is nothing a
 * number could choose between.
 */
export function decisionText(
  offer: Pick<PluginDecisionOffer, 'title' | 'lines' | 'options'>,
  shown: { until: string; group?: boolean },
): string | undefined {
  const labels = list(offer.options).map(option => (isRecord(option) ? oneLine(option.label, 80) : ''))
  if (labels.length < 2 || labels.length > MAX_OPTIONS || labels.some(label => !label)) return undefined
  const title = oneLine(offer.title, 80)
  const lines = list(offer.lines).map(line => oneLine(line, 200)).filter(Boolean).slice(0, 2)
  // A group only hands the bot the messages that mention it.
  const how = shown.group ? '@我并回复数字选择' : '回复数字选择'
  return [
    ...(title ? [title] : []),
    ...lines,
    ...labels.map((label, index) => `${index + 1}. ${label}`),
    `${how}（${shown.until} 前有效），也可以回 Latch 里选。`,
  ].join('\n')
}

/** What the conversation is told when a choice was not taken. `not-allowed` is told nothing: it was an ordinary message. */
export function refusalLine(reason: PluginDecisionRefusal): string | undefined {
  switch (reason) {
    case 'already-answered': return '这个提问已经有人答过了。'
    case 'expired': return '这个提问已结束。'
    case 'confirm-in-latch': return '这一项请到 Latch 里确认。'
    case 'unknown-option': return '这个选项已不在提问里，请到 Latch 里选。'
    case 'rate-limited': return '回得太快了，请过一分钟再回数字。'
    case 'unavailable': return '刚才没记上，请再回一次数字。'
    default: return undefined
  }
}

/** What the conversation is told when a shown question stops waiting. */
export function settledLine(outcome: PluginDecisionSettlement['outcome'], label?: string): string | undefined {
  switch (outcome) {
    case 'answered-here': {
      const chosen = oneLine(label, 80)
      return chosen ? `已选「${chosen}」。` : '已收到选择。'
    }
    case 'answered-in-latch': return '已在 Latch 里回答。'
    case 'closed':
    case 'expired': return '这个提问已结束。'
    default: return undefined
  }
}

/** One platform write per decision and purpose: the platform drops a second request with the same ID. */
export function operationId(decisionId: string, purpose: string): string {
  return createHash('sha256').update(JSON.stringify(['lark-decision', decisionId, purpose])).digest('hex').slice(0, 40)
}

const originKey = (target: Target): string => `${target.route ?? ''}\n${target.message ?? ''}`

function codeOf(cause: unknown): string {
  return isRecord(cause) && typeof cause.code === 'string' && /^[a-z0-9-]{1,64}$/u.test(cause.code) ? `（${cause.code}）` : ''
}

interface Shown {
  decisionId: string
  /** The conversation key of the event that started the turn. */
  conversation: string
  /** Option IDs in the order they were numbered. */
  options: readonly string[]
  expiresAt: number
  receipt: string
  /** On this computer's clock, the one the bridge stamps arrivals with. */
  shownAt: number
  /** Refusal reasons the conversation has already been told about. */
  said: Set<string>
  /** The reply target of the message whose choice is with the Host or was accepted. */
  answerTarget?: Target
}

export interface DecisionDeps {
  decide(input: PluginDecisionInput): Promise<PluginDecisionResult>
  /** The reply handler's own send path, as literal text. */
  send(input: SourceReplyInput): Promise<SourceReplyResult>
  /** Aborts when the plugin is disposed. */
  signal: AbortSignal
  now?: () => number
  timeZone?: string
  /** Never given a key, an ID or message text. */
  log?: (text: string) => void
}

export class ConversationDecisions {
  private readonly deps: DecisionDeps
  private readonly origins = new Map<string, { conversation: string; group: boolean }>()
  private readonly shown = new Map<string, Shown>()
  /** Conversation key to the one decision there that a number answers: the newest shown. */
  private readonly open = new Map<string, string>()
  private readonly verdicts = new Map<string, boolean>()

  constructor(deps: DecisionDeps) {
    this.deps = deps
  }

  /** How many shown decisions are remembered. */
  get size(): number {
    return this.shown.size
  }

  /** Before a trigger: the conversation a question of the turn this event starts would belong to. */
  remember(reply: SourceReply | undefined): void {
    if (!reply?.conversation || !reply.sender || !reply.target.route || !reply.target.message) return
    put(this.origins, originKey(reply.target), { conversation: reply.conversation.key, group: reply.conversation.kind === 'group-mention' }, MAX_ORIGINS)
  }

  /** The decision handler: one message, as a reply to the message that started the turn. */
  async show(offer: PluginDecisionOffer): Promise<PluginDecisionOfferResult> {
    if (!isRecord(offer) || offer.kind !== 'question' || typeof offer.decisionId !== 'string' || !offer.decisionId || !isRecord(offer.target))
      return { status: 'unavailable' }
    const now = this.now()
    const until = typeof offer.expiresAt === 'string' ? Date.parse(offer.expiresAt) : NaN
    const origin = this.origins.get(originKey(offer.target))
    const options = list(offer.options).map(option => (isRecord(option) && typeof option.id === 'string' ? option.id : ''))
    if (!origin || !(until > now) || options.some(id => !id) || new Set(options).size !== options.length) return { status: 'unavailable' }
    const text = decisionText(offer, { until: clock(until, now, this.deps.timeZone), group: origin.group })
    if (!text) return { status: 'unavailable' }
    let sent: SourceReplyResult
    try {
      sent = await this.deps.send({
        target: offer.target,
        text,
        operationId: operationId(offer.decisionId, 'shown'),
        signal: offer.signal,
        authorize: () => offer.authorize(),
      })
    } catch {
      return { status: 'unknown' }
    }
    if (sent.status !== 'sent') return { status: sent.status }
    // Kept even when the Host stopped waiting meanwhile: a number sent to this message is then told the question is over.
    this.sweep(this.now())
    const entry: Shown = {
      decisionId: offer.decisionId, conversation: origin.conversation, options, expiresAt: until, receipt: sent.receipt,
      shownAt: this.now(), said: new Set(),
    }
    this.shown.delete(entry.decisionId)
    this.shown.set(entry.decisionId, entry)
    // A newer question takes the numbers; the older one is answered in Latch.
    this.open.set(entry.conversation, entry.decisionId)
    while (this.shown.size > MAX_SHOWN) this.drop(this.shown.keys().next().value!)
    return { status: 'shown', receipt: sent.receipt }
  }

  /**
   * Whether this event was a choice and is therefore not a message for the Agent. `candidates` are the reply sources of
   * the routes that accepted the event, so a message the route filter drops is never looked at. Both keys handed to the
   * Host come from this very event.
   */
  async take(item: QueuedLarkEvent, candidates: readonly { reply?: SourceReply | undefined }[]): Promise<boolean> {
    const known = this.verdicts.get(item.id)
    if (known !== undefined) return known
    if (!this.open.size) return false
    this.sweep(this.now())
    const arrived = item.receivedAt ? Date.parse(item.receivedAt) : NaN
    for (const { reply } of candidates) {
      const conversation = reply?.conversation?.key
      const sender = reply?.sender?.key
      const decisionId = conversation ? this.open.get(conversation) : undefined
      const entry = decisionId ? this.shown.get(decisionId) : undefined
      // A message that arrived before the question was on screen cannot be an answer to it.
      if (!reply || !conversation || !sender || !entry || !(arrived >= entry.shownAt)) continue
      const choice = parseChoice(choiceText(item.event, reply.target.bot) ?? '', entry.options.length)
      if (choice === undefined) continue
      const verdict = await this.report(entry, entry.options[choice - 1]!, { sender, conversation }, reply.target)
      put(this.verdicts, item.id, verdict, MAX_VERDICTS)
      return verdict
    }
    return false
  }

  /** The `settled` callback. It never waits for a `decide()`: the Host may call it before that one returns. */
  async settled(settlement: PluginDecisionSettlement): Promise<void> {
    if (!isRecord(settlement) || typeof settlement.decisionId !== 'string' || !isRecord(settlement.target)) return
    const entry = this.shown.get(settlement.decisionId)
    this.drop(settlement.decisionId)
    const over = settlement.outcome === 'closed' || settlement.outcome === 'expired'
    if (over && entry?.said.has('expired')) return
    const line = settledLine(settlement.outcome, isRecord(settlement.option) ? settlement.option.label : undefined)
    if (!line) return
    const target = settlement.outcome === 'answered-here' && entry?.answerTarget ? entry.answerTarget : settlement.target
    await this.say(target, line, operationId(settlement.decisionId, 'settled'), settlement.signal)
  }

  private now(): number {
    return (this.deps.now ?? Date.now)()
  }

  private drop(decisionId: string): void {
    const entry = this.shown.get(decisionId)
    if (!entry) return
    this.shown.delete(decisionId)
    this.close(entry)
  }

  /** Numbers in its conversation stop meaning this decision. */
  private close(entry: Shown): void {
    if (this.open.get(entry.conversation) === entry.decisionId) this.open.delete(entry.conversation)
  }

  private sweep(now: number): void {
    for (const entry of [...this.shown.values()]) if (entry.expiresAt <= now) this.drop(entry.decisionId)
  }

  /** True: the message was a choice and goes no further. False: the Host says this person may not choose here. */
  private async report(entry: Shown, optionId: string, keys: { sender: string; conversation: string }, target: Target): Promise<boolean> {
    const before = entry.answerTarget
    entry.answerTarget = target
    let result: PluginDecisionResult
    try {
      result = await this.deps.decide({
        decisionId: entry.decisionId,
        optionId,
        sender: { key: keys.sender },
        conversation: { key: keys.conversation },
      })
    } catch (cause) {
      entry.answerTarget = before
      this.deps.log?.(`对话里的选择没有交到 Latch${codeOf(cause)}。`)
      return true
    }
    if (isRecord(result) && result.status === 'accepted') return true
    entry.answerTarget = before
    const reason = isRecord(result) && result.status === 'refused' ? result.reason : undefined
    if (reason === 'not-allowed') return false
    const line = reason ? refusalLine(reason) : undefined
    if (!reason || !line) {
      this.deps.log?.('Latch 对一次对话里的选择给了读不懂的答复。')
      return true
    }
    // Settled while the Host was deciding: the conversation has already been told how it ended.
    if (this.shown.get(entry.decisionId) !== entry) return true
    if (reason === 'already-answered' || reason === 'expired') this.close(entry)
    if (entry.said.has(reason)) return true
    entry.said.add(reason)
    await this.say(target, line, operationId(entry.decisionId, reason), this.deps.signal)
    return true
  }

  /** A notice is best effort: whether it arrived changes nothing about the decision. */
  private async say(target: Target, text: string, id: string, signal: AbortSignal): Promise<void> {
    try {
      await this.deps.send({ target, text, operationId: id, signal, authorize() {} })
    } catch {
      // Nothing to add: the question itself is unaffected.
    }
  }
}

export interface Intake {
  /** The enabled routes whose account, scope and allow-lists accept the event. */
  matched: LarkRoute[]
  /** The reply source of each accepting route that answers in the original conversation. */
  replies: Map<LarkRoute, SourceReply | undefined>
  /** The event was a choice: it is acknowledged and reaches no Agent. */
  answered: boolean
}

/**
 * What becomes of one incoming event. The route filter comes first: an event no route accepts is never looked at as an
 * answer. Without `decisions` (a Host that lacks the capability) every accepted event is a message, as before.
 */
export async function receive(
  item: QueuedLarkEvent,
  routes: readonly LarkRoute[],
  replyOf: (route: LarkRoute, singleResponder: boolean) => SourceReply | undefined,
  decisions?: ConversationDecisions,
): Promise<Intake> {
  const matched = matchRoutes(routes, item.profile, item.event)
  const replies = new Map<LarkRoute, SourceReply | undefined>()
  if (matched.length === 0) return { matched, replies, answered: false }
  // Multiple answering Agents on one incoming message require a choice of who replies.
  const singleResponder = matched.filter(route => route.sourceReply).length === 1
  for (const route of matched) {
    if (!route.sourceReply) continue
    try {
      replies.set(route, replyOf(route, singleResponder))
    } catch {
      // The caller reports a route without a reply source as an account that cannot be verified.
    }
  }
  const answered = decisions ? await decisions.take(item, matched.map(route => ({ reply: replies.get(route) }))).catch(() => false) : false
  return { matched, replies, answered }
}
