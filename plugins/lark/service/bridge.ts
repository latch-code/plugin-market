// Latch managed service for the Lark / Feishu plugin.
// Runs on 127.0.0.1 only, authenticated by Latch's per-run `--token-file` (except `/healthz`).
// Supervises one official `lark-cli [--profile <name>] event consume im.message.receive_v1 --as bot`
// consumer per active configured account/profile, keeping stdin open (unbounded `event consume`
// treats stdin EOF as shutdown) and verifying exact ready/loss diagnostics on stderr.
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { userInfo } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import { pathToFileURL } from 'node:url'
import {
  buildQueuedEventId,
  buildThreadKey,
  cliEnvironment,
  MAX_PROFILES,
  normalizeForBot,
  normalizeScope,
  parseAuthStatus,
  parseBotOpenId,
  parseEventDryRun,
  parseEventLine,
  profileArgs,
  profileKey,
  resolveReplyProfile,
  PROGRAM,
  shouldForwardEvent,
  validProfile,
  widerScope,
  type BoundLarkAccount,
  type BridgeProfileTarget,
  type ChatScope,
  type LarkMessageEvent,
  type QueuedLarkEvent,
} from './lark.ts'

const HEALTH_PATH = '/healthz'
const EVENT_KEY = 'im.message.receive_v1'
const EXACT_READY_MARKER = `[event] ready event_key=${EVENT_KEY}`
const LOSS_WARNING_RE = /^WARN:.*(?:\bdropp(?:ed|ing)\b|\bmissed\b|\bskipping event\b|\bProcess error:|\bJQ error:)/u
const MAX_QUEUE = 256
const MAX_SEEN = 4096
const MAX_LINE_BYTES = 512 * 1024
const MAX_STDERR_LINE_BYTES = 64 * 1024
const BODY_LIMIT = 64 * 1024
const MAX_PULL_WAIT_MS = 25_000
const STATUS_TIMEOUT_MS = 15_000
const READY_TIMEOUT_MS = 30_000
const LOGIN_RETRY_MS = 30_000
const RESTART_BACKOFF_MS = [2000, 5000, 10_000, 20_000] as const

export type WorkerState = 'connecting' | 'listening' | 'restarting' | 'login-required'
export type AggregateBridgeState = 'standby' | 'idle' | 'connecting' | 'listening' | 'partial' | 'restarting' | 'login-required'

export interface ProfileWorkerSnapshot {
  /** Omitted when using lark-cli's active default profile. */
  profile?: string
  scope: ChatScope
  state: WorkerState
  replyReady?: boolean
  received: number
  filtered: number
  lastEventAt?: string
}

export interface BridgeConfig {
  port: number
  tokenFile: string
  enabled: boolean
  scope: ChatScope
  profile?: string
  /** When true (passed by Latch managed service), waits for Host `POST /config` before spawning consumers. */
  managed?: boolean
}

export function parseBridgeArgs(argv: readonly string[]): BridgeConfig {
  const valueOf = (flag: string): string | undefined => {
    const at = argv.indexOf(flag)
    const next = at >= 0 ? argv[at + 1] : undefined
    return next && !next.startsWith('--') ? next : undefined
  }
  const port = Number(valueOf('--port'))
  if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error('需要 --port <0–65535>')
  const tokenFile = valueOf('--token-file')
  if (!tokenFile) throw new Error('需要 --token-file <文件>')
  const enabled = valueOf('--enabled') === 'true'
  const scope = normalizeScope(valueOf('--scope'))
  const profile = validProfile(valueOf('--profile'))
  const managed = argv.includes('--managed')
  return {
    port,
    tokenFile,
    enabled,
    scope,
    ...(profile ? { profile } : {}),
    ...(managed ? { managed: true } : {}),
  }
}

export function readToken(file: string): string {
  let token: string
  try {
    token = readFileSync(file, 'utf8').trim()
  } catch {
    throw new Error('读不到令牌文件')
  }
  if (!token) throw new Error('令牌文件是空的')
  return token
}

const digest = (text: string) => createHash('sha256').update(text).digest()

export function authorized(headers: IncomingHttpHeaders, token: string): boolean {
  const expected = digest(token)
  const bearer = typeof headers.authorization === 'string' && headers.authorization.startsWith('Bearer ') ? headers.authorization.slice(7) : ''
  const key = typeof headers['x-api-key'] === 'string' ? headers['x-api-key'] : ''
  const viaBearer = timingSafeEqual(digest(bearer), expected)
  const viaKey = timingSafeEqual(digest(key), expected)
  return (viaBearer && bearer !== '') || (viaKey && key !== '')
}

function readJsonBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > BODY_LIMIT) {
        reject(new Error('request too large'))
        request.destroy()
      } else chunks.push(chunk)
    })
    request.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new Error('invalid json'))
      }
    })
    request.on('error', reject)
  })
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(payload),
    'cache-control': 'no-store',
  })
  response.end(payload)
}

/** Bounded UTF-8 line decoder so oversized output never exhausts memory. */
function createLineDecoder(limitBytes: number, onLine: (line: string) => void, onOverflow: () => void) {
  const decoder = new StringDecoder('utf8')
  let pending = ''
  let overflowed = false
  return (chunk: Buffer) => {
    if (overflowed) return
    pending += decoder.write(chunk)
    let newline = pending.indexOf('\n')
    while (newline >= 0) {
      const line = pending.slice(0, newline).replace(/\r$/u, '')
      pending = pending.slice(newline + 1)
      if (Buffer.byteLength(line, 'utf8') > limitBytes) {
        overflowed = true
        onOverflow()
        return
      }
      onLine(line)
      newline = pending.indexOf('\n')
    }
    if (Buffer.byteLength(pending, 'utf8') > limitBytes) {
      overflowed = true
      onOverflow()
    }
  }
}

interface QueueEntry {
  item: QueuedLarkEvent
  thread: string
  retryAt: number
  retries: number
  lease?: { until: number; id?: string }
}

export class EventQueue {
  // Pending and leased entries stay in arrival order and remain deduplicated until acknowledged.
  private readonly entries = new Map<string, QueueEntry>()
  private readonly settled = new Set<string>()
  private readonly waiters = new Set<() => void>()
  private readonly now: () => number
  received = 0
  filtered = 0
  dropped = 0
  acked = 0
  lastEventAt?: string

  constructor(now: () => number = Date.now) {
    this.now = now
  }

  private remember(id: string): void {
    this.settled.add(id)
    if (this.settled.size > MAX_SEEN) this.settled.delete(this.settled.values().next().value!)
  }

  private notifyWaiters(): void {
    if (!this.waiters.size) return
    for (const wake of [...this.waiters]) wake()
  }

  private hasReady(now = this.now()): boolean {
    const threads = new Set<string>()
    for (const entry of this.entries.values()) {
      if (threads.has(entry.thread)) continue
      threads.add(entry.thread)
      if (entry.retryAt <= now && (!entry.lease || entry.lease.until <= now)) return true
    }
    return false
  }

  private nextReadyDelayMs(now = this.now()): number | undefined {
    let soonest: number | undefined
    const threads = new Set<string>()
    for (const entry of this.entries.values()) {
      if (threads.has(entry.thread)) continue
      threads.add(entry.thread)
      const due = Math.max(entry.retryAt, entry.lease?.until ?? 0)
      if (due <= now) return 0
      const delta = due - now
      if (soonest === undefined || delta < soonest) soonest = delta
    }
    return soonest
  }

  /** Wait until at least one pullable event arrives, a retry/lease expires, `waitMs` elapses, or `signal` aborts. */
  waitForReady(waitMs: number, signal?: AbortSignal): Promise<void> {
    const bounded = Math.max(0, Math.min(Math.floor(waitMs), MAX_PULL_WAIT_MS))
    if (bounded <= 0 || signal?.aborted || this.hasReady()) return Promise.resolve()
    const nextDue = this.nextReadyDelayMs()
    const timeoutMs = nextDue !== undefined ? Math.min(bounded, Math.max(1, nextDue)) : bounded
    return new Promise<void>(resolve => {
      let settled = false
      let timer: ReturnType<typeof setTimeout> | undefined
      const done = () => {
        if (settled) return
        settled = true
        this.waiters.delete(done)
        if (timer) clearTimeout(timer)
        signal?.removeEventListener('abort', done)
        resolve()
      }
      this.waiters.add(done)
      timer = setTimeout(done, timeoutMs)
      signal?.addEventListener('abort', done, { once: true })
    })
  }

  /** Wake all pending long-poll waiters during shutdown so HTTP connections close promptly. */
  closeWaiters(): void {
    this.notifyWaiters()
  }

  push(
    event: LarkMessageEvent,
    scope: ChatScope,
    profile?: string,
    botOpenId?: string,
    account?: BoundLarkAccount,
  ): 'enqueued' | 'filtered' | 'duplicate' | 'full' {
    const id = buildQueuedEventId(profile, event.messageId)
    if (this.entries.has(id) || this.settled.has(id)) return 'duplicate'
    this.received++
    const normalized = normalizeForBot(event, botOpenId)
    if (!shouldForwardEvent(normalized, { scope, ...(botOpenId ? { botOpenId } : {}) })) {
      this.filtered++
      this.remember(id)
      return 'filtered'
    }
    // Leave accepted work intact. A platform redelivery of a rejected event can still enter later.
    if (this.entries.size >= MAX_QUEUE) {
      this.dropped++
      return 'full'
    }
    const cleanProfile = validProfile(profile)
    const receivedAt = new Date(this.now()).toISOString()
    const item = { id, receivedAt, ...(cleanProfile ? { profile: cleanProfile } : {}), event: normalized, ...(account ? { account } : {}) }
    this.entries.set(id, { item, thread: buildThreadKey(normalized, cleanProfile), retryAt: 0, retries: 0 })
    this.lastEventAt = receivedAt
    this.notifyWaiters()
    return 'enqueued'
  }

  pull(limit: number, leaseIds = false): QueuedLarkEvent[] {
    const now = this.now()
    const count = Math.max(1, Math.min(limit, 16))
    const batch: QueuedLarkEvent[] = []
    const threads = new Set<string>()
    for (const entry of this.entries.values()) {
      if (threads.has(entry.thread)) continue
      threads.add(entry.thread)
      if (entry.retryAt > now || (entry.lease && entry.lease.until > now)) continue
      const leaseId = leaseIds ? randomUUID() : undefined
      entry.lease = { until: now + 60_000, ...(leaseId ? { id: leaseId } : {}) }
      batch.push({ ...entry.item, ...(leaseId ? { leaseId } : {}) })
      if (batch.length >= count) break
    }
    return batch
  }

  ack(ids: readonly string[], requeue = false, leaseId?: string): number {
    const now = this.now()
    let count = 0
    for (const rawId of ids) {
      // Old callers may acknowledge the default profile using the bare message ID.
      const entry = this.entries.get(rawId) ?? this.entries.get(`:${rawId}`)
      if (!entry?.lease || entry.lease.id !== leaseId || entry.lease.until <= now) continue
      if (requeue) {
        entry.lease = undefined
        entry.retryAt = now + Math.min(60_000, 2000 * 2 ** Math.min(entry.retries++, 5))
      } else {
        this.entries.delete(entry.item.id)
        this.remember(entry.item.id)
        this.acked++
      }
      count++
    }
    // Acknowledging a thread's active event may unblock the next queued message in the same thread immediately.
    if (count > 0 && this.hasReady(now)) this.notifyWaiters()
    return count
  }

  stats() {
    const now = this.now()
    let leased = 0
    for (const entry of this.entries.values()) if (entry.lease && entry.lease.until > now) leased++
    return {
      queued: this.entries.size - leased, leased,
      received: this.received, filtered: this.filtered, dropped: this.dropped, acked: this.acked,
      ...(this.lastEventAt ? { lastEventAt: this.lastEventAt } : {}),
    }
  }
}

export interface BridgeHandle {
  port: number
  close(): Promise<void>
}

interface ProfileWorker {
  readonly key: string
  readonly profile?: string
  sourceReply?: true
  receiveUnbound?: true
  replyReady?: boolean
  scope: ChatScope
  state: WorkerState
  child?: ChildProcessWithoutNullStreams
  killTimer?: ReturnType<typeof setTimeout>
  readyTimer?: ReturnType<typeof setTimeout>
  restartAttempt: number
  timer?: ReturnType<typeof setTimeout>
  generation: number
  received: number
  filtered: number
  lastEventAt?: string
}

function execLarkJson(command: string, args: readonly string[], env: Record<string, string>): Promise<string | undefined> {
  return new Promise(resolve => {
    execFile(
      command,
      [...args],
      { env, encoding: 'utf8', timeout: STATUS_TIMEOUT_MS, maxBuffer: 64 * 1024, windowsHide: true },
      (error, stdout) => {
        if (error) return resolve(undefined)
        resolve(stdout)
      },
    )
  })
}

async function probeBotReadyAsync(
  command: string,
  env: Record<string, string>,
  profile: string | undefined,
): Promise<boolean> {
  const prefix = profileArgs(profile)
  // Prefer official read-only preflight (verifies credentials, published console event, and scopes).
  const dryOut = await execLarkJson(command, [...prefix, 'event', 'consume', EVENT_KEY, '--as', 'bot', '--dry-run'], env)
  if (dryOut) {
    const parsed = parseEventDryRun(dryOut)
    if (parsed !== undefined) return parsed.ready
  }
  const authOut = await execLarkJson(command, [...prefix, 'auth', 'status'], env)
  return authOut ? parseAuthStatus(authOut).botReady === true : false
}

async function probeBotOpenIdAsync(
  command: string,
  env: Record<string, string>,
  profile: string | undefined,
): Promise<string | undefined> {
  const stdout = await execLarkJson(
    command,
    [...profileArgs(profile), 'api', 'GET', '/open-apis/bot/v3/info', '--as', 'bot', '--format', 'json'],
    env,
  )
  return stdout ? parseBotOpenId(stdout) : undefined
}

function parseConfigTargets(body: unknown, fallbackScope: ChatScope): { enabled?: boolean; targets: BridgeProfileTarget[] } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { targets: [] }
  }
  const record = body as { enabled?: unknown; targets?: unknown; profile?: unknown; scope?: unknown }
  const enabled = typeof record.enabled === 'boolean' ? record.enabled : undefined
  if (Array.isArray(record.targets)) {
    const byKey = new Map<string, BridgeProfileTarget>()
    for (const raw of record.targets) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const item = raw as { profile?: unknown; scope?: unknown; sourceReply?: unknown; receiveUnbound?: unknown }
      const profile = validProfile(item.profile)
      const scope = normalizeScope(item.scope ?? fallbackScope)
      const key = profileKey(profile)
      const existing = byKey.get(key)
      if (existing) {
        existing.scope = widerScope(existing.scope, scope)
        if (item.receiveUnbound === true || Boolean(existing.sourceReply) !== (item.sourceReply === true)) existing.receiveUnbound = true
        if (item.sourceReply === true) existing.sourceReply = true
      } else if (byKey.size < MAX_PROFILES) {
        byKey.set(key, { ...(profile ? { profile } : {}), scope, ...(item.sourceReply === true ? { sourceReply: true } : {}),
          ...(item.receiveUnbound === true ? { receiveUnbound: true } : {}) })
      }
    }
    return { ...(enabled !== undefined ? { enabled } : {}), targets: [...byKey.values()] }
  }
  const profile = validProfile(record.profile)
  const scope = normalizeScope(record.scope ?? fallbackScope)
  return {
    ...(enabled !== undefined ? { enabled } : {}),
    targets: [{ ...(profile ? { profile } : {}), scope }],
  }
}

export async function startBridge(
  config: BridgeConfig,
  options: {
    token: string
    home?: string
    command?: string
    env?: Readonly<Record<string, string | undefined>>
    /** Override auth/event preflight probe for tests. */
    checkBotReady?: (profile?: string) => boolean | Promise<boolean>
    /** Override bot open_id probe for tests. */
    resolveBotOpenId?: (profile?: string) => string | undefined | Promise<string | undefined>
  },
): Promise<BridgeHandle> {
  const command = options.command ?? PROGRAM
  const home = options.home ?? userInfo().homedir
  const env = cliEnvironment(options.env ?? process.env, home)
  const queue = new EventQueue()
  const workers = new Map<string, ProfileWorker>()
  let enabled = config.enabled
  let closing = false

  const checkBotReady = options.checkBotReady ?? ((profile?: string) => probeBotReadyAsync(command, env, profile))
  const resolveBotOpenId = options.resolveBotOpenId ?? ((profile?: string) => probeBotOpenIdAsync(command, env, profile))

  function stopWorker(worker: ProfileWorker): Promise<void> {
    worker.generation++
    if (worker.timer) {
      clearTimeout(worker.timer)
      worker.timer = undefined
    }
    if (worker.readyTimer) {
      clearTimeout(worker.readyTimer)
      worker.readyTimer = undefined
    }
    if (worker.killTimer) {
      clearTimeout(worker.killTimer)
      worker.killTimer = undefined
    }
    const child = worker.child
    worker.child = undefined
    if (!child || child.exitCode !== null) return Promise.resolve()
    return new Promise<void>(resolve => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        if (worker.killTimer) {
          clearTimeout(worker.killTimer)
          worker.killTimer = undefined
        }
        resolve()
      }
      child.once('close', done)
      try {
        // Unbounded `lark-cli event consume` shuts down cleanly when stdin reaches EOF.
        child.stdin.end()
      } catch {
        // Ignore broken pipe when child already exited.
      }
      if (!child.killed) child.kill('SIGTERM')
      worker.killTimer = setTimeout(() => {
        if (child.exitCode === null) {
          try {
            child.kill('SIGKILL')
          } catch {
            // Ignore already-dead process.
          }
        }
        done()
      }, 1500)
    })
  }

  async function stopAllWorkers(): Promise<void> {
    const stops = [...workers.values()].map(worker => stopWorker(worker))
    workers.clear()
    await Promise.all(stops)
  }

  function scheduleWorkerStart(worker: ProfileWorker, delayMs: number): void {
    if (closing || !enabled || workers.get(worker.key) !== worker) return
    if (worker.timer) clearTimeout(worker.timer)
    const gen = worker.generation
    worker.timer = setTimeout(() => {
      worker.timer = undefined
      if (closing || !enabled || worker.generation !== gen || workers.get(worker.key) !== worker) return
      void launchWorker(worker)
    }, delayMs)
  }

  function restartWorkerOnFailure(worker: ProfileWorker, expectedGen: number): void {
    if (worker.generation !== expectedGen || closing || !enabled || workers.get(worker.key) !== worker) return
    const delayMs = RESTART_BACKOFF_MS[Math.min(worker.restartAttempt, RESTART_BACKOFF_MS.length - 1)] ?? 20_000
    worker.restartAttempt++
    worker.state = 'restarting'
    void stopWorker(worker).then(() => {
      if (!closing && enabled && workers.get(worker.key) === worker) {
        scheduleWorkerStart(worker, delayMs)
      }
    })
  }

  async function launchWorker(worker: ProfileWorker): Promise<void> {
    if (closing || !enabled || workers.get(worker.key) !== worker) return
    await stopWorker(worker)
    if (closing || !enabled || workers.get(worker.key) !== worker) return
    const gen = worker.generation
    worker.state = 'connecting'

    const account = worker.sourceReply
      ? resolveReplyProfile((await execLarkJson(command, ['profile', 'list'], env)) ?? '', worker.profile)
      : undefined
    // Use a stable selector even when the route follows the active default profile.
    const selector = account?.appId ?? worker.profile
    let ready = false
    try {
      ready = Boolean(await checkBotReady(selector))
    } catch {
      ready = false
    }
    if (closing || !enabled || worker.generation !== gen || workers.get(worker.key) !== worker) return
    if (!ready) {
      worker.state = 'login-required'
      scheduleWorkerStart(worker, LOGIN_RETRY_MS)
      return
    }

    let botOpenId: string | undefined
    try {
      botOpenId = await resolveBotOpenId(selector)
    } catch {
      botOpenId = undefined
    }
    if (closing || !enabled || worker.generation !== gen || workers.get(worker.key) !== worker) return
    const bound = account && botOpenId ? { ...account, botOpenId } : undefined
    worker.replyReady = Boolean(bound)
    if (worker.sourceReply && !bound && !worker.receiveUnbound) {
      worker.state = 'login-required'
      scheduleWorkerStart(worker, LOGIN_RETRY_MS)
      return
    }

    const args = [...profileArgs(selector), 'event', 'consume', EVENT_KEY, '--as', 'bot']
    // Keep stdin open (`pipe`): unbounded `lark-cli event consume` treats stdin EOF as a shutdown request.
    const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true })
    worker.child = child
    if (worker.sourceReply && !bound) scheduleWorkerStart(worker, LOGIN_RETRY_MS)
    child.stdin.on('error', () => undefined)

    worker.readyTimer = setTimeout(() => {
      worker.readyTimer = undefined
      if (worker.generation === gen && worker.state !== 'listening') {
        restartWorkerOnFailure(worker, gen)
      }
    }, READY_TIMEOUT_MS)

    const markListening = () => {
      if (worker.generation !== gen) return
      if (worker.readyTimer) {
        clearTimeout(worker.readyTimer)
        worker.readyTimer = undefined
      }
      worker.state = 'listening'
      worker.restartAttempt = 0
    }

    child.stdout.on(
      'data',
      createLineDecoder(
        MAX_LINE_BYTES,
        line => {
          if (worker.generation !== gen || !line.trim()) return
          markListening()
          const event = parseEventLine(line)
          if (!event) return
          const outcome = queue.push(event, worker.scope, worker.profile, botOpenId, bound)
          if (outcome !== 'duplicate') {
            worker.received++
            if (outcome === 'filtered') worker.filtered++
            else if (outcome === 'enqueued') worker.lastEventAt = new Date().toISOString()
          }
        },
        () => restartWorkerOnFailure(worker, gen),
      ),
    )

    child.stderr.on(
      'data',
      createLineDecoder(
        MAX_STDERR_LINE_BYTES,
        line => {
          if (worker.generation !== gen) return
          // Do not stay silently green if lark-cli reports dropped/missed events or a command failure envelope.
          if (LOSS_WARNING_RE.test(line)) {
            restartWorkerOnFailure(worker, gen)
            return
          }
          if (line.startsWith('{')) {
            try {
              const diag = JSON.parse(line) as { ok?: unknown }
              if (diag && typeof diag === 'object' && diag.ok === false) {
                restartWorkerOnFailure(worker, gen)
                return
              }
            } catch {
              // Non-JSON diagnostic line.
            }
          }
          if (line === EXACT_READY_MARKER || /\bsubscription ready\b/iu.test(line)) {
            markListening()
          }
        },
        () => restartWorkerOnFailure(worker, gen),
      ),
    )

    child.on('exit', () => {
      if (worker.child !== child || worker.generation !== gen) return
      worker.child = undefined
      if (worker.readyTimer) {
        clearTimeout(worker.readyTimer)
        worker.readyTimer = undefined
      }
      if (closing || !enabled || workers.get(worker.key) !== worker) return
      worker.state = 'restarting'
      const delayMs = RESTART_BACKOFF_MS[Math.min(worker.restartAttempt, RESTART_BACKOFF_MS.length - 1)] ?? 20_000
      worker.restartAttempt++
      scheduleWorkerStart(worker, delayMs)
    })

    child.on('error', () => {
      if (worker.child !== child || worker.generation !== gen) return
      worker.child = undefined
      if (worker.readyTimer) {
        clearTimeout(worker.readyTimer)
        worker.readyTimer = undefined
      }
      worker.state = 'login-required'
      scheduleWorkerStart(worker, LOGIN_RETRY_MS)
    })
  }

  function reconcileTargets(nextEnabled: boolean, targets: readonly BridgeProfileTarget[]): void {
    enabled = nextEnabled
    if (!enabled || targets.length === 0) {
      void stopAllWorkers()
      return
    }
    const wanted = new Map<string, BridgeProfileTarget>()
    for (const target of targets) {
      if (wanted.size >= MAX_PROFILES) break
      const key = profileKey(target.profile)
      if (!wanted.has(key)) wanted.set(key, target)
    }
    for (const [key, worker] of workers.entries()) {
      if (!wanted.has(key)) {
        workers.delete(key)
        void stopWorker(worker)
      }
    }
    for (const [key, target] of wanted.entries()) {
      const existing = workers.get(key)
      if (existing) {
        existing.scope = target.scope
        const changed = existing.sourceReply !== target.sourceReply || existing.receiveUnbound !== target.receiveUnbound
        existing.sourceReply = target.sourceReply
        existing.receiveUnbound = target.receiveUnbound
        if (changed || existing.state === 'login-required') void launchWorker(existing)
      } else {
        const worker: ProfileWorker = {
          key,
          ...(target.profile ? { profile: target.profile } : {}),
          scope: target.scope,
          ...(target.sourceReply ? { sourceReply: true } : {}),
          ...(target.receiveUnbound ? { receiveUnbound: true } : {}),
          state: 'connecting',
          restartAttempt: 0,
          generation: 0,
          received: 0,
          filtered: 0,
        }
        workers.set(key, worker)
        void launchWorker(worker)
      }
    }
  }

  function aggregateState(): AggregateBridgeState {
    if (!enabled) return 'standby'
    if (workers.size === 0) return 'idle'
    let listening = 0
    let connecting = 0
    let restarting = 0
    for (const worker of workers.values()) {
      if (worker.state === 'listening') listening++
      else if (worker.state === 'connecting') connecting++
      else if (worker.state === 'restarting') restarting++
    }
    if (listening === workers.size) return 'listening'
    if (listening > 0) return 'partial'
    if (connecting > 0) return 'connecting'
    if (restarting > 0) return 'restarting'
    return 'login-required'
  }

  function workerSnapshots(): ProfileWorkerSnapshot[] {
    return [...workers.values()].map(worker => ({
      ...(worker.profile ? { profile: worker.profile } : {}),
      scope: worker.scope,
      state: worker.state,
      ...(worker.sourceReply ? { replyReady: worker.replyReady === true } : {}),
      received: worker.received,
      filtered: worker.filtered,
      ...(worker.lastEventAt ? { lastEventAt: worker.lastEventAt } : {}),
    }))
  }

  if (enabled && !config.managed) {
    reconcileTargets(true, [{ ...(config.profile ? { profile: config.profile } : {}), scope: config.scope }])
  }

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (request.method === 'GET' && url.pathname === HEALTH_PATH) {
      sendJson(response, 200, { ok: true, state: aggregateState() })
      return
    }
    if (!authorized(request.headers, options.token)) {
      sendJson(response, 401, { error: 'unauthorized' })
      return
    }
    if (request.method === 'GET' && url.pathname === '/status') {
      sendJson(response, 200, {
        enabled,
        state: aggregateState(),
        profiles: workerSnapshots(),
        ...queue.stats(),
      })
      return
    }
    if (request.method === 'POST' && url.pathname === '/config') {
      void readJsonBody(request)
        .then(body => {
          const parsed = parseConfigTargets(body, config.scope)
          const nextEnabled = parsed.enabled ?? enabled
          reconcileTargets(nextEnabled, parsed.targets)
          sendJson(response, 200, { ok: true, state: aggregateState(), activeProfiles: workers.size })
        })
        .catch(() => sendJson(response, 400, { error: 'invalid-request' }))
      return
    }
    if (request.method === 'POST' && url.pathname === '/events/pull') {
      void readJsonBody(request)
        .then(async body => {
          const limit =
            body && typeof body === 'object' && typeof (body as { limit?: unknown }).limit === 'number'
              ? (body as { limit: number }).limit
              : 8
          const leaseIds = Boolean(body && typeof body === 'object' && (body as { leaseIds?: unknown }).leaseIds === true)
          const rawWait =
            body && typeof body === 'object' && typeof (body as { waitMs?: unknown }).waitMs === 'number'
              ? (body as { waitMs: number }).waitMs
              : 0
          const waitMs = Number.isFinite(rawWait) ? Math.max(0, Math.min(Math.floor(rawWait), MAX_PULL_WAIT_MS)) : 0
          let events = queue.pull(limit, leaseIds)
          if (events.length === 0 && waitMs > 0 && !closing) {
            const abort = new AbortController()
            const cancel = () => abort.abort()
            request.once('close', cancel)
            response.once('close', cancel)
            try {
              await queue.waitForReady(waitMs, abort.signal)
            } finally {
              request.off('close', cancel)
              response.off('close', cancel)
            }
            if (response.destroyed || response.writableEnded) return
            events = closing ? [] : queue.pull(limit, leaseIds)
          }
          if (!response.destroyed && !response.writableEnded) sendJson(response, 200, { events })
        })
        .catch(() => {
          if (!response.destroyed && !response.writableEnded) sendJson(response, 400, { error: 'invalid-request' })
        })
      return
    }
    if (request.method === 'POST' && url.pathname === '/events/ack') {
      void readJsonBody(request)
        .then(body => {
          const record =
            body && typeof body === 'object' ? (body as { ids?: unknown; messageIds?: unknown; requeue?: unknown; leaseId?: unknown }) : {}
          const rawList = Array.isArray(record.ids) ? record.ids : Array.isArray(record.messageIds) ? record.messageIds : []
          const ids = rawList.filter((item): item is string => typeof item === 'string')
          const count = queue.ack(ids, record.requeue === true, typeof record.leaseId === 'string' ? record.leaseId : undefined)
          sendJson(response, 200, { acked: count })
        })
        .catch(() => sendJson(response, 400, { error: 'invalid-request' }))
      return
    }
    sendJson(response, 404, { error: 'not-found' })
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  const address = server.address() as AddressInfo

  return {
    port: address.port,
    async close() {
      closing = true
      queue.closeWaiters()
      await stopAllWorkers()
      await new Promise<void>(resolve => server.close(() => resolve()))
    },
  }
}

async function main(): Promise<void> {
  const config = parseBridgeArgs(process.argv.slice(2))
  const token = readToken(config.tokenFile)
  try {
    const handle = await startBridge(config, { token })
    const shutdown = () => {
      void handle.close().finally(() => process.exit(0))
    }
    process.once('SIGTERM', shutdown)
    process.once('SIGINT', shutdown)
  } catch (error) {
    const code = error && typeof error === 'object' && 'exitCode' in error && typeof error.exitCode === 'number' ? error.exitCode : 1
    const message = error instanceof Error ? error.message : String(error)
    process.stderr.write(`${message}\n`)
    process.exit(code)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
}
