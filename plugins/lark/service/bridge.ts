// Latch managed service for the Lark / Feishu plugin.
// Runs on 127.0.0.1 only, authenticated by Latch's per-run `--token-file` (except `/healthz`).
// Supervises one official `lark-cli [--profile <name>] event consume im.message.receive_v1 --as bot`
// consumer per active configured account/profile, keeping stdin open (unbounded `event consume`
// treats stdin EOF as shutdown) and verifying exact ready/loss diagnostics on stderr.
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { userInfo } from 'node:os'
import { StringDecoder } from 'node:string_decoder'
import { pathToFileURL } from 'node:url'
import {
  buildQueuedEventId,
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
  PROGRAM,
  shouldForwardEvent,
  validProfile,
  widerScope,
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

export class EventQueue {
  private readonly seen = new Set<string>()
  private readonly seenOrder: string[] = []
  private readonly pending: QueuedLarkEvent[] = []
  private readonly leased = new Map<string, QueuedLarkEvent>()
  received = 0
  filtered = 0
  dropped = 0
  acked = 0
  lastEventAt?: string

  push(
    event: LarkMessageEvent,
    scope: ChatScope,
    profile?: string,
    botOpenId?: string,
  ): 'enqueued' | 'filtered' | 'duplicate' {
    const id = buildQueuedEventId(profile, event.messageId)
    if (this.seen.has(id)) return 'duplicate'
    this.seen.add(id)
    this.seenOrder.push(id)
    if (this.seenOrder.length > MAX_SEEN) {
      const oldest = this.seenOrder.shift()
      if (oldest) this.seen.delete(oldest)
    }
    this.received++
    const normalized = normalizeForBot(event, botOpenId)
    if (!shouldForwardEvent(normalized, { scope, ...(botOpenId ? { botOpenId } : {}) })) {
      this.filtered++
      return 'filtered'
    }
    if (this.pending.length >= MAX_QUEUE) {
      this.pending.shift()
      this.dropped++
    }
    const cleanProfile = validProfile(profile)
    this.pending.push({ id, ...(cleanProfile ? { profile: cleanProfile } : {}), event: normalized })
    this.lastEventAt = new Date().toISOString()
    return 'enqueued'
  }

  pull(limit: number): QueuedLarkEvent[] {
    const count = Math.max(1, Math.min(limit, 16))
    const batch = this.pending.splice(0, count)
    for (const item of batch) this.leased.set(item.id, item)
    return batch
  }

  ack(ids: readonly string[], requeue = false): number {
    let count = 0
    for (const rawId of ids) {
      let key = rawId
      let item = this.leased.get(key)
      if (!item) {
        // Fallback for callers acknowledging by bare `messageId` on default profile.
        const fallbackKey = `:${rawId}`
        item = this.leased.get(fallbackKey)
        if (item) key = fallbackKey
      }
      if (!item) continue
      this.leased.delete(key)
      if (requeue) {
        if (this.pending.length < MAX_QUEUE) this.pending.unshift(item)
        else this.dropped++
      } else {
        this.acked++
      }
      count++
    }
    return count
  }

  stats() {
    return {
      queued: this.pending.length,
      leased: this.leased.size,
      received: this.received,
      filtered: this.filtered,
      dropped: this.dropped,
      acked: this.acked,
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
  scope: ChatScope
  state: WorkerState
  /** In-memory only: bot's own open_id for exact @mention matching and echo suppression. */
  botOpenId?: string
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
      const item = raw as { profile?: unknown; scope?: unknown }
      const profile = validProfile(item.profile)
      const scope = normalizeScope(item.scope ?? fallbackScope)
      const key = profileKey(profile)
      const existing = byKey.get(key)
      if (existing) {
        existing.scope = widerScope(existing.scope, scope)
      } else if (byKey.size < MAX_PROFILES) {
        byKey.set(key, { ...(profile ? { profile } : {}), scope })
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

    let ready = false
    try {
      ready = Boolean(await checkBotReady(worker.profile))
    } catch {
      ready = false
    }
    if (closing || !enabled || worker.generation !== gen || workers.get(worker.key) !== worker) return
    if (!ready) {
      worker.state = 'login-required'
      scheduleWorkerStart(worker, LOGIN_RETRY_MS)
      return
    }

    if (!worker.botOpenId) {
      try {
        worker.botOpenId = await resolveBotOpenId(worker.profile)
      } catch {
        worker.botOpenId = undefined
      }
      if (closing || !enabled || worker.generation !== gen || workers.get(worker.key) !== worker) return
    }

    const args = [...profileArgs(worker.profile), 'event', 'consume', EVENT_KEY, '--as', 'bot']
    // Keep stdin open (`pipe`): unbounded `lark-cli event consume` treats stdin EOF as a shutdown request.
    const child = spawn(command, args, { env, stdio: ['pipe', 'pipe', 'pipe'], shell: false, windowsHide: true })
    worker.child = child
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
          const outcome = queue.push(event, worker.scope, worker.profile, worker.botOpenId)
          if (outcome !== 'duplicate') {
            worker.received++
            if (outcome === 'filtered') worker.filtered++
            else worker.lastEventAt = new Date().toISOString()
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
        if (existing.state === 'login-required') void launchWorker(existing)
      } else {
        const worker: ProfileWorker = {
          key,
          ...(target.profile ? { profile: target.profile } : {}),
          scope: target.scope,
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
        .then(body => {
          const limit =
            body && typeof body === 'object' && typeof (body as { limit?: unknown }).limit === 'number'
              ? (body as { limit: number }).limit
              : 8
          sendJson(response, 200, { events: queue.pull(limit) })
        })
        .catch(() => sendJson(response, 400, { error: 'invalid-request' }))
      return
    }
    if (request.method === 'POST' && url.pathname === '/events/ack') {
      void readJsonBody(request)
        .then(body => {
          const record =
            body && typeof body === 'object' ? (body as { ids?: unknown; messageIds?: unknown; requeue?: unknown }) : {}
          const rawList = Array.isArray(record.ids) ? record.ids : Array.isArray(record.messageIds) ? record.messageIds : []
          const ids = rawList.filter((item): item is string => typeof item === 'string')
          const count = queue.ack(ids, record.requeue === true)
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
