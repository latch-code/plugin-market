import { createHash } from 'node:crypto'

// Shared pure helpers for the official open-source `lark-cli` (@larksuite/cli),
// supporting multiple Feishu and Lark accounts (`--profile`) routed to multiple
// Latch Personal Agents: profile/auth/preflight parsing, route validation, event
// normalization, mention stripping, scope/allowlist filtering, and bounded trigger keys.
export const PROGRAM = 'lark-cli'
export const MAX_PROFILES = 8
export const MAX_ROUTES = 16
export const MAX_ROUTES_BYTES = 4000

const SYSTEM_PATH = ['/usr/bin', '/bin', '/usr/sbin', '/sbin']
const WITHHELD = /^(LATCH_|NODE_OPTIONS$)/u
const PROFILE_RE = /^[A-Za-z0-9._-]{1,64}$/u
const ROUTE_ID_RE = /^[A-Za-z0-9_-]{1,32}$/u
const AGENT_ID_RE = /^(?:general|agt_[a-f0-9-]{36})$/u
const BRAND_RE = /^[a-z0-9_-]{1,24}$/iu
const CHAT_ID_RE = /^oc_[A-Za-z0-9_-]{4,128}$/u
const OPEN_ID_RE = /^ou_[A-Za-z0-9_-]{4,128}$/u
const MESSAGE_ID_RE = /^om_[A-Za-z0-9_-]{4,128}$/u
const THREAD_ID_RE = /^omt_[A-Za-z0-9_-]{4,128}$/u
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\p{Cf}]/gu
const TITLE_STRIP_CHARS = /[\p{Cc}\p{Cf}]/gu
const MAX_TRIGGER_KEY = 128

export type ChatScope = 'p2p' | 'mentions' | 'all'

export interface EventPreflight {
  ready: boolean
  credentialsOk?: boolean
  consoleEventOk?: boolean
  scopesOk?: boolean
}

export interface LarkAuthSummary {
  installed: boolean
  version?: string
  brand?: string
  botReady?: boolean
  userReady?: boolean
  eventReady?: boolean
  consoleEventOk?: boolean
  scopesOk?: boolean
}

export interface LarkProfileInfo {
  name: string
  botName?: string
  brand?: string
  active: boolean
  botReady?: boolean
  userReady?: boolean
  eventReady?: boolean
  consoleEventOk?: boolean
  scopesOk?: boolean
}

export interface LarkRoute {
  id: string
  name?: string
  enabled: boolean
  /** Omitted means lark-cli's active default profile. */
  profile?: string
  agentId: string
  sourceReply?: boolean
  scope: ChatScope
  allowedChatIds?: string
  allowedSenderIds?: string
}

export interface BridgeProfileTarget {
  sourceReply?: true
  /** A legacy route also needs to keep receiving when the source-reply identity is unavailable. */
  receiveUnbound?: true
  /** Omitted means lark-cli's active default profile. */
  profile?: string
  scope: ChatScope
}

export interface LarkMention {
  id?: string
  key?: string
  name?: string
}

export interface LarkMessageEvent {
  messageId: string
  chatId: string
  chatType: 'p2p' | 'group'
  senderId: string
  senderType: 'user' | 'bot'
  /** The platform explicitly identified a human sender and the kind of conversation. */
  verifiedAudience?: true
  senderName?: string
  chatName?: string
  messageType: string
  content: string
  rootId?: string
  threadId?: string
  replyTo?: string
  mentions: LarkMention[]
  /** Set by the bridge when the profile's own bot open_id is known. */
  mentionedBot?: boolean
  /** Milliseconds from the platform message creation field (not the event delivery time). */
  createdAt?: number
}

export interface QueuedLarkEvent {
  /** Unique across profiles (`<profileKey>:<messageId>`). */
  id: string
  /** Omitted when received by lark-cli's active default profile. */
  profile?: string
  event: LarkMessageEvent
  /** Verified by the consumer at launch. Private to the bridge and Host. */
  account?: BoundLarkAccount
  /** First arrival at this queue, retained when pulled again. Older bridges may omit it. */
  receivedAt?: string
  leaseId?: string
}

export interface EventFilter {
  scope: ChatScope
  allowedChatIds?: ReadonlySet<string>
  allowedSenderIds?: ReadonlySet<string>
  /** When provided, rejects self-echoes and requires structured open_id match for `mentions`. */
  botOpenId?: string
}

export function cliEnvironment(
  base: Readonly<Record<string, string | undefined>>,
  home: string,
  extraPath: readonly string[] = [],
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(base)) {
    if (value !== undefined && !WITHHELD.test(name)) env[name] = value
  }
  const path: string[] = []
  for (const dir of [...extraPath, ...(base.PATH ?? '').split(':'), ...SYSTEM_PATH]) {
    if (dir && !path.includes(dir)) path.push(dir)
  }
  return {
    ...env,
    PATH: path.join(':'),
    HOME: home,
    LARKSUITE_CLI_NO_UPDATE_NOTIFIER: '1',
    LARKSUITE_CLI_NO_SKILLS_NOTIFIER: '1',
  }
}

export function validProfile(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return PROFILE_RE.test(trimmed) ? trimmed : undefined
}

export function profileKey(profile: string | undefined): string {
  return validProfile(profile) ?? ''
}

export function profileArgs(profile: string | undefined): string[] {
  const clean = validProfile(profile)
  return clean ? ['--profile', clean] : []
}

export function validAgentId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return AGENT_ID_RE.test(trimmed) ? trimmed : undefined
}

export function validRouteId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return ROUTE_ID_RE.test(trimmed) ? trimmed : undefined
}

export function normalizeScope(value: unknown): ChatScope {
  return value === 'mentions' || value === 'all' ? value : 'p2p'
}

export function widerScope(a: ChatScope, b: ChatScope): ChatScope {
  if (a === 'all' || b === 'all') return 'all'
  if (a === 'mentions' || b === 'mentions') return 'mentions'
  return 'p2p'
}

export function validChatId(value: unknown): value is string {
  return typeof value === 'string' && CHAT_ID_RE.test(value.trim())
}

export function validOpenId(value: unknown): value is string {
  return typeof value === 'string' && OPEN_ID_RE.test(value.trim())
}

export function validMessageId(value: unknown): value is string {
  return typeof value === 'string' && MESSAGE_ID_RE.test(value.trim())
}

export function validThreadOrMessageId(value: unknown): value is string {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  return MESSAGE_ID_RE.test(trimmed) || THREAD_ID_RE.test(trimmed)
}

export function parseAllowlist(raw: unknown, validator: (item: string) => boolean): Set<string> | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return undefined
  const items = raw
    .split(/[\s,，;；]+/u)
    .map(item => item.trim())
    .filter(item => item.length > 0 && validator(item))
  return items.length > 0 ? new Set(items) : undefined
}

export function normalizeAllowlistString(raw: unknown, validator: (item: string) => boolean): string | undefined {
  const set = parseAllowlist(raw, validator)
  if (!set || set.size === 0) return undefined
  return [...set].join(', ')
}

export function parseVersion(stdout: string): string | undefined {
  const line = stdout.trim().split('\n')[0]?.trim() ?? ''
  const match = /[0-9]+\.[0-9]+\.[0-9][A-Za-z0-9._+-]{0,24}/u.exec(line)
  if (match) return match[0]
  return /^[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,39}$/u.test(line) ? line : undefined
}

/** Parses `lark-cli auth status` JSON output without retaining any personal openId, appId, or scopes. */
export function parseAuthStatus(stdout: string): Pick<LarkAuthSummary, 'brand' | 'botReady' | 'userReady'> {
  const trimmed = stdout.trim()
  if (!trimmed) return {}
  try {
    const parsed = JSON.parse(trimmed) as {
      brand?: unknown
      identities?: {
        bot?: { available?: unknown; status?: unknown }
        user?: { available?: unknown; status?: unknown }
      }
    }
    const brand = typeof parsed.brand === 'string' && BRAND_RE.test(parsed.brand) ? parsed.brand : undefined
    const bot = parsed.identities?.bot
    const user = parsed.identities?.user
    const botReady = Boolean(bot && (bot.available === true || bot.status === 'ready'))
    const userReady = Boolean(user && (user.available === true || user.status === 'ready'))
    return { ...(brand ? { brand } : {}), botReady, userReady }
  } catch {
    return {}
  }
}

/** Parses `lark-cli event consume im.message.receive_v1 --as bot --dry-run` preflight JSON. */
export function parseEventDryRun(stdout: string): EventPreflight | undefined {
  const trimmed = stdout.trim()
  if (!trimmed) return undefined
  try {
    const parsed = JSON.parse(trimmed) as {
      ok?: unknown
      dry_run?: unknown
      data?: {
        decision?: {
          event_key?: unknown
          status?: unknown
          preconditions?: unknown
        }
      }
    }
    const decision = parsed.data?.decision
    if (parsed.ok !== true || parsed.dry_run !== true || !decision || decision.event_key !== 'im.message.receive_v1') {
      return undefined
    }
    const list = Array.isArray(decision.preconditions) ? decision.preconditions : []
    const check = (name: string): boolean | undefined => {
      const entry = list.find(
        item => item && typeof item === 'object' && (item as { name?: unknown }).name === name,
      ) as { status?: unknown } | undefined
      return entry ? entry.status === 'ok' : undefined
    }
    const credentialsOk = check('credentials_available')
    const consoleEventOk = check('console_event_published')
    const scopesOk = check('scopes_granted')
    const ready =
      decision.status === 'ready'
      && credentialsOk !== false
      && consoleEventOk !== false
      && scopesOk !== false
    return {
      ready,
      ...(credentialsOk !== undefined ? { credentialsOk } : {}),
      ...(consoleEventOk !== undefined ? { consoleEventOk } : {}),
      ...(scopesOk !== undefined ? { scopesOk } : {}),
    }
  } catch {
    return undefined
  }
}

/** Extracts the bot's own open_id from `lark-cli api GET /open-apis/bot/v3/info --as bot --format json`. */
export function parseBotOpenId(stdout: string): string | undefined {
  const trimmed = stdout.trim()
  if (!trimmed) return undefined
  try {
    const parsed = JSON.parse(trimmed) as { ok?: unknown; data?: { open_id?: unknown; bot?: { open_id?: unknown } } }
    if (parsed.ok !== true || !parsed.data || typeof parsed.data !== 'object') return undefined
    const candidate = parsed.data.bot?.open_id ?? parsed.data.open_id
    return validOpenId(candidate) ? candidate.trim() : undefined
  } catch {
    return undefined
  }
}

/** Extracts only the friendly bot display name (`app_name`), discarding open_id and other metadata. */
export function parseBotName(stdout: string): string | undefined {
  const trimmed = stdout.trim()
  if (!trimmed) return undefined
  try {
    const parsed = JSON.parse(trimmed) as { ok?: unknown; data?: { app_name?: unknown; bot?: { app_name?: unknown } } }
    if (parsed.ok !== true || !parsed.data || typeof parsed.data !== 'object') return undefined
    const candidate = parsed.data.bot?.app_name ?? parsed.data.app_name
    if (typeof candidate !== 'string') return undefined
    const clean = cleanText(candidate, 40)
    return clean || undefined
  } catch {
    return undefined
  }
}

export interface BoundLarkAccount {
  profile: string
  appId: string
  botOpenId: string
}

/** Use the same app selector for the account probe, event subscription and send. Alias edits
 * or a switch of the effective default between CLI processes must not redirect a reply. */
export function resolveReplyProfile(stdout: string, profile: string | undefined): Omit<BoundLarkAccount, 'botOpenId'> | undefined {
  let raw: unknown
  try {
    raw = JSON.parse(stdout)
  } catch {
    return undefined
  }
  if (!Array.isArray(raw)) return undefined
  const rows = raw.filter((row): row is Record<string, unknown> => Boolean(row && typeof row === 'object' && !Array.isArray(row)))
  const named = profile ? rows.filter(row => row.name === profile) : []
  const effective = rows.filter(row => row.effective === true)
  const matches = profile
    ? named.length ? named : rows.filter(row => row.appId === profile)
    : effective.length ? effective : rows.filter(row => row.active === true)
  const row = matches.length === 1 ? matches[0] : undefined
  const name = validProfile(row?.name)
  const appId = row?.appId
  if (!name || typeof appId !== 'string' || !/^cli_[A-Za-z0-9_-]{1,60}$/u.test(appId)) return undefined
  // The CLI looks up profile names before app IDs. An ambiguous selector is not pinned.
  if (rows.some(other => other !== row && (other.name === appId || other.appId === appId))) return undefined
  return { profile: name, appId }
}

/**
 * Parses `lark-cli profile list` JSON array without retaining `appId`, `openId`, or other
 * sensitive metadata. Active profile is sorted first, capped at `MAX_PROFILES`.
 */
export function parseProfileList(stdout: string): LarkProfileInfo[] {
  const trimmed = stdout.trim()
  if (!trimmed) return []
  let raw: unknown
  try {
    raw = JSON.parse(trimmed)
  } catch {
    return []
  }
  if (!Array.isArray(raw)) return []
  const seen = new Set<string>()
  const items: LarkProfileInfo[] = []
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const record = entry as Record<string, unknown>
    const name = validProfile(record.name)
    if (!name || seen.has(name)) continue
    seen.add(name)
    const brand = typeof record.brand === 'string' && BRAND_RE.test(record.brand) ? record.brand : undefined
    const active = record.active === true || record.effective === true
    items.push({ name, ...(brand ? { brand } : {}), active })
    if (items.length >= MAX_PROFILES) break
  }
  return items.sort((a, b) => Number(b.active) - Number(a.active))
}

function clipText(value: string, maxUnits: number): string {
  // The Host limits UTF-16 length and rejects unmatched surrogates.
  return value.replace(/\p{Surrogate}/gu, '\uFFFD').slice(0, maxUnits).replace(/[\uD800-\uDBFF]$/u, '')
}

export function cleanText(value: string, maxChars: number): string {
  return clipText(value.replace(CONTROL_CHARS, '').trim(), maxChars)
}

// An invalid saved filter must never turn into permission to reply to every conversation.
function invalidRestriction(raw: unknown, normalized: string | undefined): boolean {
  return raw != null && !normalized && (typeof raw !== 'string' || raw.trim().length > 0)
}

function sanitizeRoute(raw: unknown, index: number, seenIds: Set<string>, conversationDefaults = false): LarkRoute | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const agentId = validAgentId(record.agentId)
  if (!agentId) return undefined
  let id = validRouteId(record.id) ?? `r${index + 1}`
  while (seenIds.has(id)) id = `${id.slice(0, 26)}_${seenIds.size + 1}`
  seenIds.add(id)
  const name = typeof record.name === 'string' ? cleanText(record.name, 40) : ''
  const profile = validProfile(record.profile)
  const allowedChatIds = normalizeAllowlistString(record.allowedChatIds, validChatId)
  const allowedSenderIds = normalizeAllowlistString(record.allowedSenderIds, validOpenId)
  if (conversationDefaults && (invalidRestriction(record.profile, profile)
    || invalidRestriction(record.allowedChatIds, allowedChatIds) || invalidRestriction(record.allowedSenderIds, allowedSenderIds))) return undefined
  return {
    id,
    ...(name ? { name } : {}),
    enabled: record.enabled !== false,
    ...(profile ? { profile } : {}),
    agentId,
    scope: normalizeScope(record.scope),
    ...(typeof record.sourceReply === 'boolean' ? { sourceReply: record.sourceReply } : conversationDefaults ? { sourceReply: true } : {}),
    ...(allowedChatIds ? { allowedChatIds } : {}),
    ...(allowedSenderIds ? { allowedSenderIds } : {}),
  }
}

/** Parses stored `routesJson` string; returns `undefined` if absent or malformed. */
export function parseRoutes(raw: unknown, conversationDefaults = false): LarkRoute[] | undefined {
  if (typeof raw !== 'string') return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    return undefined
  }
  if (!Array.isArray(parsed)) return undefined
  const seenIds = new Set<string>()
  const routes: LarkRoute[] = []
  for (let i = 0; i < parsed.length && routes.length < MAX_ROUTES; i++) {
    const route = sanitizeRoute(parsed[i], i, seenIds, conversationDefaults)
    if (route) routes.push(route)
  }
  return routes
}

/** Serializes routes compactly while enforcing Latch's 4096-byte text setting limit. */
export function serializeRoutes(routes: readonly LarkRoute[]): string {
  if (routes.length > MAX_ROUTES) throw new Error(`最多支持 ${MAX_ROUTES} 条路由规则。`)
  const seenIds = new Set<string>()
  const cleaned: LarkRoute[] = []
  for (let i = 0; i < routes.length; i++) {
    const route = sanitizeRoute(routes[i], i, seenIds)
    if (!route) throw new Error(`第 ${i + 1} 条路由缺少有效的目标 Agent。`)
    cleaned.push(route)
  }
  const json = JSON.stringify(cleaned)
  if (Buffer.byteLength(json, 'utf8') > MAX_ROUTES_BYTES) {
    throw new Error('路由配置体积超出上限（4 KB），请精简规则数量或白名单长度。')
  }
  return json
}

export type RouteSettingKey = 'routesJson' | 'targetAgentId' | 'chatScope' | 'allowedChatIds' | 'allowedSenderIds' | 'profile'

/**
 * Resolves configured routes: prefers `routesJson` when present; otherwise falls back to
 * legacy single-route settings (`targetAgentId`, `chatScope`, `allowedChatIds`, `allowedSenderIds`, `profile`).
 */
export function resolveRoutes(read: (key: RouteSettingKey) => unknown, conversationDefaults = false): LarkRoute[] {
  const stored = read('routesJson')
  const parsed = parseRoutes(stored, conversationDefaults)
  if (parsed !== undefined) return parsed
  if (conversationDefaults && typeof stored === 'string' && stored.trim()) return []
  const legacyAgent = validAgentId(read('targetAgentId'))
  if (!legacyAgent) return []
  const profile = validProfile(read('profile'))
  const allowedChatIds = normalizeAllowlistString(read('allowedChatIds'), validChatId)
  const allowedSenderIds = normalizeAllowlistString(read('allowedSenderIds'), validOpenId)
  if (conversationDefaults && (invalidRestriction(read('profile'), profile)
    || invalidRestriction(read('allowedChatIds'), allowedChatIds) || invalidRestriction(read('allowedSenderIds'), allowedSenderIds))) return []
  return [
    {
      id: 'default',
      enabled: true,
      ...(profile ? { profile } : {}),
      agentId: legacyAgent,
      scope: normalizeScope(read('chatScope')),
      ...(conversationDefaults ? { sourceReply: true } : {}),
      ...(allowedChatIds ? { allowedChatIds } : {}),
      ...(allowedSenderIds ? { allowedSenderIds } : {}),
    },
  ]
}

/** Deduplicates enabled routes by profile and computes the widest required bridge scope per profile. */
export function buildBridgeTargets(routes: readonly LarkRoute[]): BridgeProfileTarget[] {
  const byKey = new Map<string, BridgeProfileTarget>()
  for (const route of routes) {
    if (!route.enabled) continue
    const key = profileKey(route.profile)
    const existing = byKey.get(key)
    if (existing) {
      existing.scope = widerScope(existing.scope, route.scope)
      if (Boolean(existing.sourceReply) !== (route.sourceReply === true)) existing.receiveUnbound = true
      if (route.sourceReply) existing.sourceReply = true
    } else if (byKey.size < MAX_PROFILES) {
      byKey.set(key, {
        ...(route.profile ? { profile: route.profile } : {}),
        scope: route.scope,
        ...(route.sourceReply ? { sourceReply: true } : {}),
      })
    }
  }
  return [...byKey.values()]
}

/**
 * Matches an inbound event from `sourceProfile` against enabled routes.
 * Deduplicates by `agentId` so overlapping rules never double-trigger the same Agent for one message.
 */
export function matchRoutes(
  routes: readonly LarkRoute[],
  sourceProfile: string | undefined,
  event: LarkMessageEvent,
): LarkRoute[] {
  const sourceKey = profileKey(sourceProfile)
  const matched: LarkRoute[] = []
  const seenAgents = new Set<string>()
  for (const route of routes) {
    if (!route.enabled) continue
    if (profileKey(route.profile) !== sourceKey) continue
    if (seenAgents.has(route.agentId)) continue
    const allowedChatIds = parseAllowlist(route.allowedChatIds, validChatId)
    const allowedSenderIds = parseAllowlist(route.allowedSenderIds, validOpenId)
    const ok = shouldForwardEvent(event, {
      scope: route.scope,
      ...(allowedChatIds ? { allowedChatIds } : {}),
      ...(allowedSenderIds ? { allowedSenderIds } : {}),
    })
    if (ok) {
      seenAgents.add(route.agentId)
      matched.push(route)
    }
  }
  return matched
}

export function chatLabel(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const label = clipText(value.replace(TITLE_STRIP_CHARS, '').trim(), 80)
  return label && !validOpenId(label) && !validChatId(label) ? label : undefined
}

/** Parses one NDJSON line emitted by `lark-cli event consume im.message.receive_v1 --as bot`. */
export function parseEventLine(line: string): LarkMessageEvent | undefined {
  const trimmed = line.trim()
  if (!trimmed.startsWith('{')) return undefined
  let parsed: Record<string, unknown>
  try {
    const raw: unknown = JSON.parse(trimmed)
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
    parsed = raw as Record<string, unknown>
  } catch {
    return undefined
  }
  if (parsed.type !== undefined && parsed.type !== 'im.message.receive_v1') return undefined
  const messageId =
    typeof parsed.message_id === 'string'
      ? parsed.message_id.trim()
      : typeof parsed.id === 'string'
        ? parsed.id.trim()
        : ''
  const chatId = typeof parsed.chat_id === 'string' ? parsed.chat_id.trim() : ''
  if (!MESSAGE_ID_RE.test(messageId) || !CHAT_ID_RE.test(chatId)) return undefined
  const chatType = parsed.chat_type === 'group' ? 'group' : 'p2p'
  const senderType = parsed.sender_type === 'bot' ? 'bot' : 'user'
  const senderId = typeof parsed.sender_id === 'string' ? parsed.sender_id.trim() : ''
  // Optional labels from the event envelope. A mention or a fragment of message text cannot identify the sender.
  const senderName = parsed.sender_type === 'user' && validOpenId(senderId) ? chatLabel(parsed.sender_name) : undefined
  const chatName = parsed.chat_type === 'group' ? chatLabel(parsed.chat_name) : undefined
  const messageType = typeof parsed.message_type === 'string' ? cleanText(parsed.message_type, 32) || 'text' : 'text'
  const content = typeof parsed.content === 'string' ? cleanText(parsed.content, 8000) : ''
  const rootId = typeof parsed.root_id === 'string' && MESSAGE_ID_RE.test(parsed.root_id.trim()) ? parsed.root_id.trim() : undefined
  const threadId = typeof parsed.thread_id === 'string' && THREAD_ID_RE.test(parsed.thread_id.trim()) ? parsed.thread_id.trim() : undefined
  const replyTo = typeof parsed.reply_to === 'string' && MESSAGE_ID_RE.test(parsed.reply_to.trim()) ? parsed.reply_to.trim() : undefined
  const mentions = Array.isArray(parsed.mentions)
    ? parsed.mentions
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .slice(0, 16)
        .map(item => ({
          ...(typeof item.id === 'string' && OPEN_ID_RE.test(item.id.trim()) ? { id: item.id.trim() } : {}),
          ...(typeof item.key === 'string' && /^@[A-Za-z0-9_-]{1,32}$/u.test(item.key.trim()) ? { key: item.key.trim() } : {}),
          ...(typeof item.name === 'string' ? { name: cleanText(item.name, 64) } : {}),
        }))
    : []
  const createdAt = typeof parsed.create_time === 'string' && /^\d{13}$/u.test(parsed.create_time)
    ? Number(parsed.create_time) : undefined
  return {
    messageId,
    chatId,
    chatType,
    senderId,
    senderType,
    ...(senderName ? { senderName } : {}),
    ...(chatName ? { chatName } : {}),
    ...(parsed.sender_type === 'user' && (parsed.chat_type === 'p2p' || parsed.chat_type === 'group') ? { verifiedAudience: true as const } : {}),
    messageType,
    content,
    ...(rootId ? { rootId } : {}),
    ...(threadId ? { threadId } : {}),
    ...(replyTo ? { replyTo } : {}),
    mentions,
    ...(createdAt !== undefined ? { createdAt } : {}),
  }
}

/**
 * Resolves whether this specific bot was mentioned (by structured open_id) and strips
 * the bot's own mention placeholders/tags from the message content.
 */
export function normalizeForBot(event: LarkMessageEvent, botOpenId: string | undefined): LarkMessageEvent {
  if (!botOpenId) return event
  const ownMentions = event.mentions.filter(item => item.id === botOpenId)
  const mentionedBot = ownMentions.length > 0
  if (!mentionedBot) return { ...event, mentionedBot: false }

  let text = event.content
  for (const mention of ownMentions) {
    if (mention.key) text = text.split(mention.key).join('')
  }
  text = text
    .replace(/<at\b[^>]*user_id=["']([^"']+)["'][^>]*>[^<]*<\/at>/gu, (tag, userId: string) => (userId === botOpenId ? '' : tag))
    .trim()
  for (const mention of ownMentions) {
    const label = mention.name ? `@${mention.name}` : `@${botOpenId}`
    if (text.startsWith(label) && (text.length === label.length || /\s/u.test(text[label.length]!))) {
      text = text.slice(label.length).trimStart()
    }
  }
  return { ...event, content: text, mentionedBot: true }
}

export function shouldForwardEvent(event: LarkMessageEvent, filter: EventFilter): boolean {
  // Never echo bot messages or self-sent messages back into an agent loop.
  if (event.senderType === 'bot') return false
  if (filter.botOpenId && event.senderId === filter.botOpenId) return false
  if (filter.allowedChatIds && !filter.allowedChatIds.has(event.chatId)) return false
  if (filter.allowedSenderIds && (!event.senderId || !filter.allowedSenderIds.has(event.senderId))) return false
  if (filter.scope === 'p2p') return event.chatType === 'p2p'
  if (filter.scope === 'mentions') {
    if (event.chatType === 'p2p') return true
    if (filter.botOpenId) return event.mentions.some(item => item.id === filter.botOpenId)
    if (event.mentionedBot !== undefined) return event.mentionedBot
    return event.mentions.length > 0
  }
  return true
}

function boundedKey(prefix: string, raw: string): string {
  const direct = `${prefix}:${raw}`
  if (direct.length <= MAX_TRIGGER_KEY) return direct
  const hash = createHash('sha256').update(direct).digest('hex').slice(0, 48)
  return `${prefix}:h:${hash}`
}

export function buildQueuedEventId(profile: string | undefined, messageId: string): string {
  return `${profileKey(profile)}:${messageId}`
}

export function buildRequestId(messageId: string, routeId?: string): string {
  const cleanRoute = routeId && routeId !== 'default' ? validRouteId(routeId) : undefined
  return boundedKey('lark', cleanRoute ? `${cleanRoute}:${messageId}` : messageId)
}

/**
 * Only a native Lark topic (`thread_id`, `omt_...`) opens a separate Latch external thread.
 * Ordinary quote-replies carry `root_id` but remain in the same conversation thread.
 */
export function buildThreadKey(
  event: Pick<LarkMessageEvent, 'chatId' | 'threadId'>,
  profile?: string,
): string {
  const base = event.threadId ? `${event.chatId}:${event.threadId}` : event.chatId
  const cleanProfile = validProfile(profile)
  return boundedKey('lark', cleanProfile ? `${cleanProfile}:${base}` : base)
}

export function buildThreadTitle(
  event: Pick<LarkMessageEvent, 'chatType' | 'content'>,
  route?: Pick<LarkRoute, 'name' | 'profile'>,
): string {
  const kind = event.chatType === 'group' ? '群聊' : '私聊'
  const rawLabel = route?.name || route?.profile || ''
  const label = clipText(rawLabel.replace(TITLE_STRIP_CHARS, '').trim(), 20).trim()
  const prefix = label ? `飞书 / Lark（${label}·${kind}）` : `飞书 / Lark ${kind}`
  const firstLine = clipText((event.content.split('\n')[0] ?? '').replace(TITLE_STRIP_CHARS, '').trim(), 40).trim()
  return firstLine ? `${prefix} · ${firstLine}` : prefix
}

export function buildTriggerPrompt(
  event: LarkMessageEvent,
  route?: Pick<LarkRoute, 'name' | 'profile'>,
  replyMode: 'legacy' | 'receive-only' | 'source' | 'conversation' = 'legacy',
): string {
  const cleanProfile = validProfile(route?.profile)
  const cleanRouteName = route?.name ? cleanText(route.name, 40) : undefined
  const profileHint = cleanProfile ? `（传入 profile: "${cleanProfile}"）` : ''
  const replyFence = '最终答复只写一个 latch-reply 围栏，普通正文以 ```latch-reply 开始、以 ``` 结束。正文含反引号代码围栏时，外层使用比正文最长围栏多一个的反引号，开头和结尾数量相同。'
  const legacyHint = `这条路由只接收来信。需要回复且本轮有 lark_reply_message 工具时，可调用它${profileHint}提交审批；工具不可用时，在 Latch 留下回复草稿。`
  const lines = [
    `来源：飞书 / Lark（${event.chatType === 'group' ? '群聊' : '私聊'}）`,
    ...(cleanProfile ? [`profile: ${cleanProfile}`] : []),
    ...(cleanRouteName ? [`route: ${cleanRouteName}`] : []),
    `chat_id: ${event.chatId}`,
    `message_id: ${event.messageId}`,
    ...(event.threadId ? [`thread_id: ${event.threadId}`] : []),
    ...(event.rootId ? [`root_id: ${event.rootId}`] : []),
    ...(event.replyTo ? [`reply_to: ${event.replyTo}`] : []),
    ...(event.senderId ? [`sender_id: ${event.senderId}`] : []),
    `message_type: ${event.messageType}`,
    '',
    '消息正文：',
    event.content || '（非纯文本消息或正文为空，可用 lark_read_messages 查看上下文）',
    '',
    replyMode === 'conversation'
      ? `需要回复时，${replyFence}围栏内写给对方看的完整正文。Latch 按用户为这个会话选择的方式发送。无需回复时，在 Latch 内正常说明。`
      : replyMode === 'source'
      ? `请先判断是否需要回复原消息。需要时，${replyFence}围栏内只写给对方看的完整正文。Latch 会把正文交给用户审阅，批准后由收到此消息的机器人回复原消息。无需回复时，在 Latch 内正常说明。`
      : replyMode === 'receive-only'
      ? '用户已为此连接选择仅接收来信。将处理结果留在 Latch。'
      : legacyHint,
  ]
  return lines.join('\n')
}
