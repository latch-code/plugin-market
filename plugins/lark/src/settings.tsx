/// <reference types="@latch-code/plugin-sdk/page" />
import { useEffect, useRef, useState } from 'react'
import { AppBridgeError, defineApp, type AppPluginSettings, type AppPluginStatus, type PageProps } from '@latch-code/app-sdk'

const SERVICE = 'bridge'
const INSTALL_CMD = 'npm install -g @larksuite/cli'
const QUICK_CREATE_CMD = 'lark-cli config init --new --name latch-bot --brand feishu'
const ADD_PROFILE_CMD = 'lark-cli config init --new --name bot-ci --brand feishu'
const LOGIN_CMD = 'lark-cli auth login'
const EVENT_KEY = 'im.message.receive_v1'
const MAX_ROUTES = 16
const MAX_ROUTES_BYTES = 4000
const PROFILE_RE = /^[A-Za-z0-9._-]{1,64}$/u
const CHAT_ID_RE = /^oc_[A-Za-z0-9_-]{4,128}$/u
const OPEN_ID_RE = /^ou_[A-Za-z0-9_-]{4,128}$/u

type ChatScope = 'p2p' | 'mentions' | 'all'
type ServiceState = AppPluginStatus['services'][number]['state']
type Tone = 'neutral' | 'warn' | 'err' | 'ok'

interface AgentTarget {
  id: string
  name: string
  description: string
  harnessId: string
  available: boolean
  canTrigger: boolean
}

interface ProfileInfo {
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

interface LarkRoute {
  id: string
  name?: string
  enabled: boolean
  profile?: string
  agentId: string
  scope: ChatScope
  allowedChatIds?: string
  allowedSenderIds?: string
}

interface ProfileWorkerStatus {
  profile?: string
  scope: ChatScope
  state: 'connecting' | 'listening' | 'restarting' | 'login-required'
  received: number
  filtered: number
  lastEventAt?: string
}

interface LarkStatus {
  cli: {
    installed: boolean
    version?: string
    brand?: string
    botReady?: boolean
    userReady?: boolean
    eventReady?: boolean
    consoleEventOk?: boolean
    scopesOk?: boolean
  }
  profiles: ProfileInfo[]
  routes: LarkRoute[]
  bridge?: {
    enabled: boolean
    state: 'standby' | 'idle' | 'connecting' | 'listening' | 'partial' | 'restarting' | 'login-required'
    profiles: ProfileWorkerStatus[]
    queued: number
    leased: number
    received: number
    filtered: number
    dropped: number
    acked: number
    lastEventAt?: string
  }
  triggerSupport: boolean
  agents: AgentTarget[]
  lastTrigger?: {
    at: string
    ok: boolean
    routeId?: string
    agentId?: string
    profile?: string
    sessionId?: string
    message: string
  }
}

interface RouteDraft {
  id?: string
  name: string
  profile: string
  customProfile: string
  agentId: string
  scope: ChatScope
  allowedChatIds: string
  allowedSenderIds: string
  enabled: boolean
}

const SERVICE_STATES: Record<ServiceState, { label: string; tone: Tone }> = {
  starting: { label: '启动中', tone: 'neutral' },
  running: { label: '运行中', tone: 'ok' },
  stopped: { label: '已停止', tone: 'neutral' },
  'port-in-use': { label: '端口被占用', tone: 'warn' },
  failed: { label: '失败', tone: 'err' },
  'waiting-login': { label: '等登录', tone: 'warn' },
  'waiting-setting': { label: '等填写', tone: 'warn' },
}

const BRIDGE_STATES: Record<string, string> = {
  standby: '待机（开启总开关后自动为启用中的账号建立长连接）',
  idle: '已开启总开关，等待至少一条启用路由',
  connecting: '正在为各账号建立事件长连接…',
  listening: '所有启用账号均已连上事件长连接，实时监听中',
  partial: '部分账号正在监听，另有账号待登录或重连中',
  restarting: '连接已断开，正在自动重连…',
  'login-required': '启用的账号尚未完成机器人登录',
}

const WORKER_BADGES: Record<ProfileWorkerStatus['state'], { label: string; tone: Tone }> = {
  connecting: { label: '连接中', tone: 'neutral' },
  listening: { label: '监听中', tone: 'ok' },
  restarting: { label: '重连中', tone: 'warn' },
  'login-required': { label: '待登录', tone: 'warn' },
}

const SCOPE_LABELS: Record<ChatScope, string> = {
  p2p: '仅私聊',
  mentions: '私聊与 @',
  all: '全部消息',
}

const BRAND_LABELS: Record<string, string> = {
  feishu: '飞书',
  lark: 'Lark',
}

const PREVIEW_STATUS: LarkStatus = {
  cli: { installed: true, version: '1.0.x', brand: 'feishu', botReady: true, userReady: true, eventReady: true, consoleEventOk: true, scopesOk: true },
  profiles: [
    { name: 'feishu-chief', botName: '研发统筹机器人', brand: 'feishu', active: true, botReady: true, userReady: true, eventReady: true, consoleEventOk: true, scopesOk: true },
    { name: 'lark-ci', botName: 'CI 值班助手', brand: 'lark', active: false, botReady: true, userReady: false, eventReady: true, consoleEventOk: true, scopesOk: true },
  ],
  routes: [
    {
      id: 'r_chief',
      name: '研发私聊与值班',
      enabled: true,
      profile: 'feishu-chief',
      agentId: 'agt_preview_chief',
      scope: 'p2p',
    },
    {
      id: 'r_ci',
      name: 'CI 告警群',
      enabled: true,
      profile: 'lark-ci',
      agentId: 'agt_preview_ci',
      scope: 'mentions',
      allowedChatIds: 'oc_demo_ci_alerts',
    },
  ],
  bridge: {
    enabled: false,
    state: 'standby',
    profiles: [],
    queued: 0,
    leased: 0,
    received: 0,
    filtered: 0,
    dropped: 0,
    acked: 0,
  },
  triggerSupport: true,
  agents: [
    {
      id: 'agt_preview_chief',
      name: '研发统筹',
      description: '统筹项目进展、派发独立工作树代码任务并整理交付草稿',
      harnessId: 'standard',
      available: true,
      canTrigger: true,
    },
    {
      id: 'agt_preview_ci',
      name: 'CI 值班',
      description: '定位失败检查、区分抖动与回归并起草修复方案',
      harnessId: 'standard',
      available: true,
      canTrigger: true,
    },
  ],
}

const PREVIEW_PLUGIN_STATUS: AppPluginStatus = {
  services: [{ id: SERVICE, title: '飞书 / Lark 事件桥接', state: 'stopped', restarts: 0 }],
  modelOffers: [],
  harnessOffers: [],
}

const STYLES = `
.lk-root {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-12);
  width: 100%;
  min-width: 0;
  color: var(--ink);
  font-size: var(--fs-ui);
  line-height: var(--lh-ui);
  box-sizing: border-box;
}
.lk-root *,
.lk-root *::before,
.lk-root *::after {
  box-sizing: border-box;
}
.lk-hero {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-10);
  min-width: 0;
  padding: var(--sp-16);
  border: 1px solid var(--line);
  border-radius: var(--r-12);
  background: var(--raised);
}
.lk-hero-head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-10);
  min-width: 0;
}
.lk-hero-title-wrap {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-4);
  flex: 1;
  min-width: 0;
}
.lk-hero-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-8);
}
.lk-hero-title {
  margin: 0;
  font-size: var(--fs-heading);
  line-height: var(--lh-heading);
  font-weight: 600;
  color: var(--ink);
}
.lk-hero-sub {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
  overflow-wrap: anywhere;
}
.lk-hero-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  flex-shrink: 0;
}
.lk-progress-track {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--sp-6);
}
.lk-progress-seg {
  height: 4px;
  border-radius: var(--r-full);
  background: var(--line);
}
.lk-progress-seg[data-done='true'] {
  background: var(--ink);
}
.lk-progress-seg[data-active='true'] {
  background: var(--amber);
}
.lk-boundaries {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-6);
  margin: 0;
  padding: 0;
  list-style: none;
}
.lk-pill {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-4);
  padding: var(--sp-2) var(--sp-8);
  border-radius: var(--r-4);
  background: var(--tag);
  color: var(--ink-2);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
}
.lk-steps {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  margin: 0;
  padding: 0;
  list-style: none;
}
.lk-step {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-12);
  background: var(--card);
  overflow: hidden;
}
.lk-step[data-state='active'] {
  border-color: var(--line-strong);
  background: var(--raised);
}
.lk-step-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  width: 100%;
  min-width: 0;
  padding: var(--sp-12) var(--sp-16);
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.lk-step-head:hover {
  background: var(--hover);
}
.lk-step-lead {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  min-width: 0;
  flex: 1;
}
.lk-step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 22px;
  height: 22px;
  border-radius: var(--r-full);
  border: 1px solid var(--line-strong);
  background: var(--surface);
  color: var(--ink-2);
  font-size: var(--fs-caption);
  line-height: 1;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.lk-step[data-state='done'] .lk-step-num {
  border-color: transparent;
  background: var(--ink);
  color: var(--on-accent);
}
.lk-step[data-state='active'] .lk-step-num {
  border-color: var(--ink);
  color: var(--ink);
}
.lk-step-text {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.lk-step-title {
  margin: 0;
  font-size: var(--fs-ui);
  line-height: var(--lh-ui);
  font-weight: 600;
  color: var(--ink);
}
.lk-step-desc {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
  overflow-wrap: anywhere;
}
.lk-step-status {
  display: flex;
  align-items: center;
  gap: var(--sp-6);
  flex-shrink: 0;
}
.lk-step-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-10);
  min-width: 0;
  padding: var(--sp-12) var(--sp-16) var(--sp-14);
  border-top: 1px solid var(--line);
}
.lk-cmd {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
  padding: var(--sp-8) var(--sp-10);
  border: 1px solid var(--line);
  border-radius: var(--r-8);
  background: var(--surface);
}
.lk-cmd code {
  min-width: 0;
  font-family: var(--mono);
  font-size: var(--fs-code);
  line-height: var(--lh-caption);
  color: var(--ink);
  user-select: all;
  overflow-wrap: anywhere;
}
.lk-checklist {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-6);
  margin: 0;
  padding-inline-start: 18px;
  color: var(--ink-2);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
}
.lk-checklist code {
  padding: 1px var(--sp-4);
  border-radius: var(--r-4);
  background: var(--tag);
  font-family: var(--mono);
  font-size: var(--fs-code);
  color: var(--ink);
  overflow-wrap: anywhere;
}
.lk-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  min-width: 0;
}
.lk-padded-list {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  min-width: 0;
  padding: var(--sp-12) var(--sp-16);
}
.lk-account-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
  padding: var(--sp-8) var(--sp-12);
  border: 1px solid var(--line);
  border-radius: var(--r-8);
  background: var(--surface);
}
.lk-account-lead {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  min-width: 0;
  flex: 1;
}
.lk-mono {
  font-family: var(--mono);
  font-size: var(--fs-code);
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.lk-route-card {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  min-width: 0;
  padding: var(--sp-10) var(--sp-12);
  border: 1px solid var(--line);
  border-radius: var(--r-8);
  background: var(--surface);
}
.lk-route-card[data-disabled='true'] {
  opacity: 0.68;
}
.lk-route-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
}
.lk-route-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  min-width: 0;
  flex: 1;
}
.lk-arrow {
  color: var(--muted);
  font-size: var(--fs-caption);
  flex-shrink: 0;
}
.lk-route-agent {
  font-weight: 600;
  color: var(--ink);
  font-size: var(--fs-ui);
  overflow-wrap: anywhere;
}
.lk-route-bottom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
}
.lk-route-meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  min-width: 0;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
}
.lk-route-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  flex-shrink: 0;
}
.lk-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-10);
  min-width: 0;
  padding: var(--sp-12) var(--sp-14);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-12);
  background: var(--raised);
}
.lk-editor-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
}
.lk-editor-title {
  margin: 0;
  font-size: var(--fs-ui);
  font-weight: 600;
  color: var(--ink);
}
.lk-field-group {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-6);
  min-width: 0;
}
.lk-field-label {
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
  font-weight: 600;
  color: var(--ink-2);
}
.lk-chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--sp-6);
  min-width: 0;
}
.lk-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-4);
  max-width: 100%;
  padding: var(--sp-6) var(--sp-10);
  border: 1px solid var(--line);
  border-radius: var(--r-8);
  background: var(--surface);
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
  cursor: pointer;
  overflow-wrap: anywhere;
  text-align: start;
}
.lk-chip:hover {
  background: var(--hover);
}
.lk-chip[data-selected='true'] {
  border-color: var(--ink);
  background: var(--selected);
  font-weight: 600;
}
.lk-chip:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.lk-agent-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
  padding: var(--sp-10) var(--sp-12);
  border: 1px solid var(--line);
  border-radius: var(--r-8);
  background: var(--surface);
}
.lk-agent-info {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  flex: 1;
  min-width: 0;
}
.lk-agent-name {
  font-weight: 600;
  color: var(--ink);
  font-size: var(--fs-ui);
  line-height: var(--lh-ui);
}
.lk-agent-desc {
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
  overflow-wrap: anywhere;
}
.lk-inline-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
}
.lk-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--sp-8);
  padding: var(--sp-12) var(--sp-16) 0;
}
.lk-metric {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  min-width: 0;
  padding: var(--sp-8) var(--sp-10);
  border: 1px solid var(--line);
  border-radius: var(--r-8);
  background: var(--surface);
}
.lk-metric-label {
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
}
.lk-metric-val {
  color: var(--ink);
  font-size: var(--fs-ui);
  line-height: var(--lh-ui);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lk-subfold {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  min-width: 0;
  padding: var(--sp-10) var(--sp-12);
  border: 1px dashed var(--line-strong);
  border-radius: var(--r-8);
  background: var(--surface);
}
.lk-fold-btn {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  width: 100%;
  min-width: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--ink);
  font: inherit;
  font-size: var(--fs-caption);
  font-weight: 600;
  text-align: start;
  cursor: pointer;
}
.lk-fold-meta {
  color: var(--muted);
  font-weight: 400;
  flex-shrink: 0;
}
@media (max-width: 520px) {
  .lk-hero,
  .lk-step-head,
  .lk-step-body,
  .lk-padded-list {
    padding-inline: var(--sp-12);
  }
  .lk-hero-head {
    flex-direction: column;
    align-items: stretch;
  }
  .lk-metrics {
    grid-template-columns: minmax(0, 1fr);
    padding-inline: var(--sp-12);
  }
}
`

function failure(cause: unknown): string {
  if (!(cause instanceof AppBridgeError)) return cause instanceof Error ? cause.message : '出错了'
  if (cause.code === 'preview') return '预览模式不连接本机服务，应用插件后即可使用。'
  if (cause.code === 'failed') return cause.message
  if (cause.code === 'timeout') return '超时'
  if (cause.code === 'offline') return '离线'
  if (cause.code === 'rate-limited') return '太频繁'
  if (cause.code === 'forbidden') return '仅限这台电脑操作'
  return '出错了'
}

const boolSetting = (settings: AppPluginSettings | undefined, key: string): boolean => {
  const value = settings?.values[key] ?? settings?.fields.find(field => field.key === key)?.default
  return value === true
}

function splitTokens(raw: string): string[] {
  return raw
    .split(/[\s,，;；]+/u)
    .map(item => item.trim())
    .filter(Boolean)
}

function formatBrand(brand: string | undefined): string {
  if (!brand) return ''
  return BRAND_LABELS[brand.toLowerCase()] ?? brand
}

function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).length
}

function nextRouteId(existing: readonly LarkRoute[]): string {
  const used = new Set(existing.map(route => route.id))
  for (let i = 1; i <= 99; i++) {
    const candidate = `r${i}`
    if (!used.has(candidate)) return candidate
  }
  return `r_${Date.now().toString(36).slice(-8)}`
}

function accountReadiness(item: Pick<ProfileInfo, 'botReady' | 'eventReady' | 'consoleEventOk' | 'scopesOk'>): { label: string; tone: Tone } {
  if (!item.botReady) return { label: '待登录', tone: 'warn' }
  if (item.consoleEventOk === false) return { label: '未发布事件订阅', tone: 'warn' }
  if (item.scopesOk === false) return { label: '缺消息权限', tone: 'warn' }
  if (item.eventReady === false) return { label: '订阅未就绪', tone: 'warn' }
  return { label: '已就绪', tone: 'ok' }
}

function CommandBox({ command, ui }: { command: string; ui: PageProps['ui'] }) {
  const codeRef = useRef<HTMLElement>(null)
  const [copied, setCopied] = useState<'idle' | 'copied' | 'selected'>('idle')

  function copy() {
    const fallbackSelect = () => {
      const node = codeRef.current
      if (!node) return
      const range = document.createRange()
      range.selectNodeContents(node)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      let ok = false
      try {
        ok = document.execCommand('copy')
      } catch {
        ok = false
      }
      setCopied(ok ? 'copied' : 'selected')
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(command).then(
        () => setCopied('copied'),
        () => fallbackSelect(),
      )
    } else {
      fallbackSelect()
    }
    setTimeout(() => setCopied('idle'), 2200)
  }

  return (
    <div className="lk-cmd">
      <code ref={codeRef}>{command}</code>
      <ui.Button size="xs" variant="outline" onClick={copy}>
        {copied === 'copied' ? '已复制' : copied === 'selected' ? '已选中（⌘C）' : '复制命令'}
      </ui.Button>
    </div>
  )
}

function MultiAccountGuide({ ui, defaultOpen = false }: { ui: PageProps['ui']; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className="lk-subfold">
      <button type="button" className="lk-fold-btn" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span>+ 一键扫码新建第二个 / 更多飞书或 Lark 机器人（支持国内版与国际版混用）</span>
        <span className="lk-fold-meta">{open ? '收起' : '查看命令'}</span>
      </button>
      {open ? (
        <div className="lk-list">
          <ol className="lk-checklist">
            <li>
              在终端运行下方官方命令，用飞书扫码即可<strong>自动建好新机器人并配好长连接事件订阅</strong>，且追加为独立档案不覆盖原有配置（国际版把 <code>--brand feishu</code> 改为 <code>--brand lark</code>）：
            </li>
          </ol>
          <CommandBox command={ADD_PROFILE_CMD} ui={ui} />
          <span className="lk-step-desc">
            扫码确认后点上方「刷新检测」，新机器人名称与档案会自动出现在列表中，可直接绑定给任意个人 Agent。已有旧应用也可用 <code>lark-cli profile add</code> 导入。
          </span>
        </div>
      ) : null}
    </div>
  )
}

function Settings({ latch, ui }: PageProps) {
  const hostInfo = latch.host.info()
  const preview = hostInfo.preview === true
  const [settings, setSettings] = useState<AppPluginSettings>()
  const [pluginStatus, setPluginStatus] = useState<AppPluginStatus>()
  const [status, setStatus] = useState<LarkStatus>()
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [testNotice, setTestNotice] = useState('')
  const [elsewhere, setElsewhere] = useState(() => !preview && hostInfo.local === false)
  const [showSetup, setShowSetup] = useState<boolean>()
  const [manualStep, setManualStep] = useState<number | null>(null)
  const [draft, setDraft] = useState<RouteDraft | null>(null)
  const [draftError, setDraftError] = useState('')

  async function refresh() {
    setBusy(true)
    try {
      const saved = await latch.plugin.settings.get()
      setSettings(saved)
      if (preview) {
        setStatus(PREVIEW_STATUS)
        setPluginStatus(PREVIEW_PLUGIN_STATUS)
        setError('')
        return
      }
      const [own, plugin] = await Promise.all([latch.plugin.call<LarkStatus>('status'), latch.plugin.status()])
      setStatus(own)
      setPluginStatus(plugin)
      setError('')
    } catch (cause) {
      setError(failure(cause))
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [])

  const service = pluginStatus?.services.find(item => item.id === SERVICE)
  const starting = !preview && service?.state === 'starting'
  useEffect(() => {
    if (!starting) return
    let left = 30
    const timer = setInterval(() => {
      if (--left < 0) return clearInterval(timer)
      latch.plugin.status().then(setPluginStatus, () => {})
    }, 1500)
    return () => clearInterval(timer)
  }, [starting])

  async function savePatch(values: Record<string, string | number | boolean | null>) {
    if (!settings || preview) return
    setSaving(true)
    try {
      const next = await latch.plugin.settings.set(values, settings.revision)
      setSettings(next)
      setError('')
      await refresh()
    } catch (cause) {
      setError(failure(cause))
    } finally {
      setSaving(false)
    }
  }

  async function persistRoutes(nextRoutes: LarkRoute[]) {
    if (nextRoutes.length > MAX_ROUTES) {
      setDraftError(`最多支持 ${MAX_ROUTES} 条路由规则。`)
      return false
    }
    const compact = nextRoutes.map(route => ({
      id: route.id,
      ...(route.name ? { name: route.name } : {}),
      enabled: route.enabled,
      ...(route.profile ? { profile: route.profile } : {}),
      agentId: route.agentId,
      scope: route.scope,
      ...(route.allowedChatIds ? { allowedChatIds: route.allowedChatIds } : {}),
      ...(route.allowedSenderIds ? { allowedSenderIds: route.allowedSenderIds } : {}),
    }))
    const json = JSON.stringify(compact)
    if (utf8Bytes(json) > MAX_ROUTES_BYTES) {
      setDraftError('路由配置体积超出上限（4 KB），请精简规则数量或白名单。')
      return false
    }
    await savePatch({
      routesJson: json,
      targetAgentId: null,
      allowedChatIds: null,
      allowedSenderIds: null,
      profile: null,
    })
    return true
  }

  function runGestureAction(action: Promise<unknown>) {
    if (preview) return
    action.then(
      () => void refresh(),
      cause => {
        if (cause instanceof AppBridgeError && cause.code === 'forbidden') setElsewhere(true)
        else setError(failure(cause))
        void refresh()
      },
    )
  }

  async function sendTest(route?: LarkRoute) {
    if (preview) return
    const key = route?.id ?? 'default'
    setTestingId(key)
    setTestNotice('')
    try {
      const payload = route
        ? { routeId: route.id, agentId: route.agentId, ...(route.profile ? { profile: route.profile } : {}) }
        : {}
      const result = await latch.plugin.call<{ sessionId: string; created: boolean }>('testTrigger', payload)
      const who = route?.profile ? `（档案 ${route.profile}）` : ''
      setTestNotice(
        result.created
          ? `已创建测试话题会话${who}，请切到「我的 Agent」对应主页查看。`
          : `已续聊测试话题会话${who}，请切到「我的 Agent」对应主页查看。`,
      )
      setError('')
      await refresh()
    } catch (cause) {
      setError(failure(cause))
    } finally {
      setTestingId(null)
    }
  }

  if (!settings || !status || !pluginStatus) {
    return error ? <ui.Notice tone="error">{error}</ui.Notice> : <ui.Loading label="正在检查飞书 / Lark 连接…" />
  }

  const inboundEnabled = boolSetting(settings, 'inboundEnabled')
  const routes = status.routes
  const profiles = status.profiles
  const agentsById = new Map(status.agents.map(agent => [agent.id, agent]))
  const workerByKey = new Map((status.bridge?.profiles ?? []).map(item => [item.profile ?? '', item]))
  const profileByName = new Map(profiles.map(item => [item.name, item]))

  const readyAccounts = profiles.length > 0 ? profiles.filter(p => p.botReady === true) : status.cli.botReady ? [{ name: '默认档案', active: true, botReady: true }] : []
  const enabledRoutes = routes.filter(route => route.enabled)
  const validEnabledRoutes = enabledRoutes.filter(route => {
    const agent = agentsById.get(route.agentId)
    return Boolean(agent && agent.available && agent.canTrigger)
  })
  const uniqueActiveProfiles = new Set(validEnabledRoutes.map(route => route.profile ?? ''))
  const uniqueActiveAgents = new Set(validEnabledRoutes.map(route => route.agentId))

  const step1Done = status.cli.installed
  const step2Done = step1Done && (status.cli.botReady === true || profiles.some(p => p.botReady === true))
  const step3Done = validEnabledRoutes.length > 0
  const bridgeListening = status.bridge?.state === 'listening' || status.bridge?.state === 'partial'
  const step4Done = step2Done && step3Done && inboundEnabled && (bridgeListening || service?.state === 'running')
  const completedCount = [step1Done, step2Done, step3Done, step4Done].filter(Boolean).length
  const allReady = completedCount === 4
  const partialWarning = allReady && status.bridge?.state === 'partial'
  const activeStep = !step1Done ? 1 : !step2Done ? 2 : !step3Done ? 3 : !step4Done ? 4 : 0
  const expandedStep = manualStep ?? (activeStep || 4)
  const wizardOpen = showSetup ?? !allReady

  const toggleStep = (n: number) => setManualStep(current => ((current ?? activeStep) === n ? 0 : n))
  const stepState = (n: number, done: boolean): 'done' | 'active' | 'pending' => (done ? 'done' : activeStep === n ? 'active' : 'pending')

  const serviceBadge = service ? SERVICE_STATES[service.state] : undefined
  const bridgeSummary = status.bridge
    ? BRIDGE_STATES[status.bridge.state] ?? status.bridge.state
    : service?.error ?? '等待启动'

  const listeningWorkers = (status.bridge?.profiles ?? []).filter(w => w.state === 'listening').length
  const totalWorkers = status.bridge?.profiles.length ?? 0

  function openNewRoute(defaultAgentId?: string) {
    const knownNames = new Set(profiles.map(p => p.name))
    const unusedProfile = profiles.find(p => p.botReady && !routes.some(r => r.profile === p.name))?.name
    const chosenProfile = unusedProfile ?? profiles[0]?.name ?? ''
    const firstValidAgent =
      defaultAgentId
      ?? status?.agents.find(a => a.available && a.canTrigger && !routes.some(r => r.agentId === a.id))?.id
      ?? status?.agents.find(a => a.available && a.canTrigger)?.id
      ?? status?.agents[0]?.id
      ?? ''
    setDraftError('')
    setDraft({
      name: '',
      profile: chosenProfile && knownNames.has(chosenProfile) ? chosenProfile : '',
      customProfile: '',
      agentId: firstValidAgent,
      scope: 'p2p',
      allowedChatIds: '',
      allowedSenderIds: '',
      enabled: true,
    })
  }

  function openEditRoute(route: LarkRoute) {
    const knownNames = new Set(profiles.map(p => p.name))
    const isKnown = Boolean(route.profile && knownNames.has(route.profile))
    setDraftError('')
    setDraft({
      id: route.id,
      name: route.name ?? '',
      profile: isKnown ? route.profile ?? '' : route.profile ? '__custom__' : '',
      customProfile: !isKnown && route.profile ? route.profile : '',
      agentId: route.agentId,
      scope: route.scope,
      allowedChatIds: route.allowedChatIds ?? '',
      allowedSenderIds: route.allowedSenderIds ?? '',
      enabled: route.enabled,
    })
  }

  async function saveDraft() {
    if (!draft) return
    setDraftError('')
    if (!draft.agentId) {
      setDraftError('请选择一个目标个人 Agent。')
      return
    }
    const chosenProfile = draft.profile === '__custom__' ? draft.customProfile.trim() : draft.profile.trim()
    if (chosenProfile && !PROFILE_RE.test(chosenProfile)) {
      setDraftError('档案名称只允许字母、数字、点、下划线与连字符（最多 64 字符）。')
      return
    }
    const chatTokens = splitTokens(draft.allowedChatIds)
    const badChat = chatTokens.find(item => !CHAT_ID_RE.test(item))
    if (badChat) {
      setDraftError(`会话 ID 格式不正确：${badChat}（应为 oc_ 开头）。`)
      return
    }
    const senderTokens = splitTokens(draft.allowedSenderIds)
    const badSender = senderTokens.find(item => !OPEN_ID_RE.test(item))
    if (badSender) {
      setDraftError(`发送者 ID 格式不正确：${badSender}（应为 ou_ 开头）。`)
      return
    }
    const nextRoute: LarkRoute = {
      id: draft.id ?? nextRouteId(routes),
      ...(draft.name.trim() ? { name: draft.name.trim().slice(0, 40) } : {}),
      enabled: draft.enabled,
      ...(chosenProfile ? { profile: chosenProfile } : {}),
      agentId: draft.agentId,
      scope: draft.scope,
      ...(chatTokens.length > 0 ? { allowedChatIds: [...new Set(chatTokens)].join(', ') } : {}),
      ...(senderTokens.length > 0 ? { allowedSenderIds: [...new Set(senderTokens)].join(', ') } : {}),
    }
    const nextRoutes = draft.id
      ? routes.map(item => (item.id === draft.id ? nextRoute : item))
      : [...routes, nextRoute]
    const ok = await persistRoutes(nextRoutes)
    if (ok) setDraft(null)
  }

  function renderRouteBadge(route: LarkRoute) {
    if (!route.enabled) return <ui.Badge tone="neutral">已暂停</ui.Badge>
    const agent = agentsById.get(route.agentId)
    if (!agent) return <ui.Badge tone="warn">Agent 不存在</ui.Badge>
    if (!agent.available || !agent.canTrigger) return <ui.Badge tone="warn">不可触发</ui.Badge>
    if (!inboundEnabled) return <ui.Badge tone="neutral">待开启总开关</ui.Badge>
    const worker = workerByKey.get(route.profile ?? '')
    if (worker) {
      const badge = WORKER_BADGES[worker.state]
      return <ui.Status tone={badge.tone}>{badge.label}</ui.Status>
    }
    const profileInfo = route.profile ? profileByName.get(route.profile) : undefined
    if (profileInfo && profileInfo.botReady === false) return <ui.Status tone="warn">待登录</ui.Status>
    return <ui.Badge tone="neutral">等待同步</ui.Badge>
  }

  function renderRouteEditor() {
    if (!draft) return null
    return (
      <div className="lk-editor" aria-label={draft.id ? '编辑路由规则' : '新建路由规则'}>
        <div className="lk-editor-head">
          <h4 className="lk-editor-title">{draft.id ? '编辑路由规则' : '添加账号 → Agent 路由'}</h4>
          <ui.Button size="xs" variant="ghost" onClick={() => setDraft(null)}>
            取消
          </ui.Button>
        </div>

        <div className="lk-field-group">
          <span className="lk-field-label">1. 选择飞书 / Lark 账号（lark-cli profile）</span>
          <div className="lk-chips">
            <button
              type="button"
              className="lk-chip"
              data-selected={draft.profile === '' ? 'true' : undefined}
              disabled={preview || saving}
              onClick={() => setDraft(cur => (cur ? { ...cur, profile: '', customProfile: '' } : cur))}
            >
              <span>默认档案</span>
              {status?.cli.brand ? <ui.Badge tone="neutral">{formatBrand(status.cli.brand)}</ui.Badge> : null}
            </button>
            {profiles.map(item => (
              <button
                key={item.name}
                type="button"
                className="lk-chip"
                data-selected={draft.profile === item.name ? 'true' : undefined}
                disabled={preview || saving}
                onClick={() => setDraft(cur => (cur ? { ...cur, profile: item.name, customProfile: '' } : cur))}
              >
                <span className="lk-mono">{item.botName ? `${item.botName} (${item.name})` : item.name}</span>
                {item.brand ? <ui.Badge tone="neutral">{formatBrand(item.brand)}</ui.Badge> : null}
                <ui.Badge tone={item.botReady ? 'ok' : 'warn'}>{item.botReady ? '就绪' : '待登录'}</ui.Badge>
              </button>
            ))}
            <button
              type="button"
              className="lk-chip"
              data-selected={draft.profile === '__custom__' ? 'true' : undefined}
              disabled={preview || saving}
              onClick={() => setDraft(cur => (cur ? { ...cur, profile: '__custom__' } : cur))}
            >
              手动填档案名…
            </button>
          </div>
          {draft.profile === '__custom__' ? (
            <ui.TextField
              label="自定义 lark-cli profile 名称"
              value={draft.customProfile}
              placeholder="例如 bot-ci 或 lark-us"
              disabled={preview || saving}
              onChange={value => setDraft(cur => (cur ? { ...cur, customProfile: value } : cur))}
            />
          ) : null}
        </div>

        <div className="lk-field-group">
          <span className="lk-field-label">2. 选择接收消息的个人 Agent</span>
          {status && status.agents.length > 0 ? (
            <div className="lk-chips">
              {status.agents.map(agent => {
                const ok = agent.available && agent.canTrigger
                return (
                  <button
                    key={agent.id}
                    type="button"
                    className="lk-chip"
                    data-selected={draft.agentId === agent.id ? 'true' : undefined}
                    disabled={preview || saving}
                    onClick={() => setDraft(cur => (cur ? { ...cur, agentId: agent.id } : cur))}
                  >
                    <span>{agent.name}</span>
                    {!ok ? <ui.Badge tone="warn">受限</ui.Badge> : null}
                  </button>
                )
              })}
            </div>
          ) : (
            <span className="lk-step-desc">暂无可用的个人 Agent，请先在侧栏「我的 Agent」创建。</span>
          )}
        </div>

        <ui.Row title="3. 监听消息范围" description="同一账号也可建多条规则，靠下方会话/发送者白名单分流给不同 Agent">
          <ui.Segmented
            label="消息范围"
            value={draft.scope}
            disabled={preview || saving}
            options={[
              { value: 'p2p', label: '仅私聊' },
              { value: 'mentions', label: '私聊与 @' },
              { value: 'all', label: '全部消息' },
            ]}
            onChange={value => setDraft(cur => (cur ? { ...cur, scope: value as ChatScope } : cur))}
          />
        </ui.Row>

        <ui.TextField
          label="规则备注（可选）"
          value={draft.name}
          placeholder="例如：研发私聊、CI 告警群"
          maxLength={40}
          disabled={preview || saving}
          onChange={value => setDraft(cur => (cur ? { ...cur, name: value } : cur))}
        />

        <ui.TextField
          label="允许的会话 ID（可选，oc_ 开头）"
          value={draft.allowedChatIds}
          placeholder="留空不限；多个以逗号分隔，用于把特定群聊定向给该 Agent"
          disabled={preview || saving}
          onChange={value => setDraft(cur => (cur ? { ...cur, allowedChatIds: value } : cur))}
        />

        <ui.TextField
          label="允许的发送者 ID（可选，ou_ 开头）"
          value={draft.allowedSenderIds}
          placeholder="留空不限；多个以逗号分隔，仅放行指定成员的消息"
          disabled={preview || saving}
          onChange={value => setDraft(cur => (cur ? { ...cur, allowedSenderIds: value } : cur))}
        />

        {draftError ? <ui.Notice tone="error">{draftError}</ui.Notice> : null}

        <div className="lk-inline-row">
          <span className="lk-step-desc">回复时会自动带上对应账号档案，且每次外发仍需你在 Latch 确认。</span>
          <div className="lk-hero-actions">
            <ui.Button size="sm" variant="ghost" disabled={saving} onClick={() => setDraft(null)}>
              取消
            </ui.Button>
            <ui.Button size="sm" variant="primary" disabled={preview || saving} loading={saving} onClick={() => void saveDraft()}>
              保存路由
            </ui.Button>
          </div>
        </div>
      </div>
    )
  }

  function renderRouteList() {
    if (routes.length === 0) return null
    return (
      <div className="lk-list">
        {routes.map(route => {
          const agent = agentsById.get(route.agentId)
          const prof = route.profile ? profileByName.get(route.profile) : undefined
          const chatCount = route.allowedChatIds ? splitTokens(route.allowedChatIds).length : 0
          const senderCount = route.allowedSenderIds ? splitTokens(route.allowedSenderIds).length : 0
          const brandLabel = formatBrand(prof?.brand ?? (!route.profile ? status?.cli.brand : undefined))
          return (
            <div key={route.id} className="lk-route-card" data-disabled={!route.enabled ? 'true' : undefined}>
              <div className="lk-route-top">
                <div className="lk-route-flow">
                  <ui.Badge tone="neutral">
                    {prof?.botName ? `${prof.botName} (${route.profile})` : route.profile ? route.profile : '默认档案'}
                    {brandLabel ? ` · ${brandLabel}` : ''}
                  </ui.Badge>
                  <span className="lk-arrow" aria-hidden="true">
                    →
                  </span>
                  <span className="lk-route-agent">{agent?.name ?? route.agentId}</span>
                  {route.name ? <span className="lk-pill">{route.name}</span> : null}
                  {renderRouteBadge(route)}
                </div>
                <ui.Switch
                  label={`启用路由 ${route.name || route.profile || '默认'}`}
                  checked={route.enabled}
                  disabled={preview || saving}
                  onChange={checked =>
                    void persistRoutes(routes.map(item => (item.id === route.id ? { ...item, enabled: checked } : item)))
                  }
                />
              </div>

              <div className="lk-route-bottom">
                <div className="lk-route-meta">
                  <span>{SCOPE_LABELS[route.scope]}</span>
                  {chatCount > 0 ? <ui.Badge tone="neutral">限定 {chatCount} 个会话</ui.Badge> : null}
                  {senderCount > 0 ? <ui.Badge tone="neutral">限定 {senderCount} 位发送者</ui.Badge> : null}
                  {route.scope !== 'p2p' && chatCount === 0 && senderCount === 0 ? (
                    <ui.Badge tone="warn">群聊建议设白名单</ui.Badge>
                  ) : null}
                </div>
                <div className="lk-route-actions">
                  <ui.Button
                    size="xs"
                    variant="outline"
                    disabled={preview || saving || !status?.triggerSupport || !agent?.canTrigger}
                    loading={testingId === route.id}
                    onClick={() => void sendTest(route)}
                  >
                    测试
                  </ui.Button>
                  <ui.Button size="xs" variant="ghost" disabled={preview || saving} onClick={() => openEditRoute(route)}>
                    编辑
                  </ui.Button>
                  <ui.Button
                    size="xs"
                    variant="ghost"
                    disabled={preview || saving}
                    onClick={() => void persistRoutes(routes.filter(item => item.id !== route.id))}
                  >
                    删除
                  </ui.Button>
                </div>
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  function renderAccountRows() {
    if (profiles.length === 0) {
      return (
        <div className="lk-account-row">
          <div className="lk-account-lead">
            <span className="lk-mono">默认档案</span>
            {status?.cli.brand ? <ui.Badge tone="neutral">{formatBrand(status.cli.brand)}</ui.Badge> : null}
          </div>
          <ui.Status tone={status?.cli.botReady ? 'ok' : 'warn'}>{status?.cli.botReady ? '机器人已就绪' : '待登录'}</ui.Status>
        </div>
      )
    }
    return (
      <div className="lk-list">
        {profiles.map(item => {
          const worker = workerByKey.get(item.name)
          const routeCount = routes.filter(r => r.enabled && (r.profile === item.name || (!r.profile && item.active))).length
          return (
            <div key={item.name} className="lk-account-row">
              <div className="lk-account-lead">
                <span className="lk-mono">{item.botName ? `${item.botName} (${item.name})` : item.name}</span>
                {item.brand ? <ui.Badge tone="neutral">{formatBrand(item.brand)}</ui.Badge> : null}
                {item.active ? <ui.Badge tone="neutral">默认</ui.Badge> : null}
                {routeCount > 0 ? <span className="lk-step-desc">已绑定 {routeCount} 条路由</span> : null}
              </div>
              <div className="lk-hero-actions">
                {worker ? (
                  <ui.Status tone={WORKER_BADGES[worker.state].tone}>{WORKER_BADGES[worker.state].label}</ui.Status>
                ) : (
                  (() => {
                    const badge = accountReadiness(item)
                    return <ui.Status tone={badge.tone}>{badge.label}</ui.Status>
                  })()
                )}
              </div>
            </div>
          )
        })}
      </div>
    )
  }

  return (
    <div className="lk-root">
      <style>{STYLES}</style>

      {preview ? (
        <ui.Notice tone="neutral" title="插件预览模式">
          当前展示多账号 × 多 Agent 路由示意，不会读取或连接本机 lark-cli。点击「应用」并在本机确认后即可接入你的飞书或 Lark 机器人。
        </ui.Notice>
      ) : null}

      <section className="lk-hero" aria-label="飞书 / Lark 接入概览">
        <div className="lk-hero-head">
          <div className="lk-hero-title-wrap">
            <div className="lk-hero-title-row">
              <h2 className="lk-hero-title">飞书 / Lark 接入</h2>
              <ui.Status tone={partialWarning ? 'warn' : allReady ? 'ok' : completedCount >= 2 ? 'warn' : 'neutral'}>
                {partialWarning
                  ? `部分账号待登录 · ${listeningWorkers}/${totalWorkers}`
                  : allReady
                    ? `已就绪 · ${validEnabledRoutes.length} 条路由监听中`
                    : `配置进度 ${completedCount} / 4`}
              </ui.Status>
            </div>
            <p className="lk-hero-sub">
              {allReady
                ? `已接通 ${uniqueActiveProfiles.size} 个账号 → ${uniqueActiveAgents.size} 位个人 Agent（${validEnabledRoutes.length} 条启用规则），外发回复逐次由你审批。`
                : '支持多账号 / 多机器人同时接入多位个人 Agent：无需公网 Webhook，按下方 4 步即可接通官方开源 lark-cli。'}
            </p>
          </div>
          <div className="lk-hero-actions">
            {allReady ? (
              <ui.Button size="sm" variant="outline" onClick={() => setShowSetup(open => !(open ?? false))}>
                {wizardOpen ? '收起向导' : '查看向导'}
              </ui.Button>
            ) : null}
            <ui.Button size="sm" variant="ghost" loading={busy} onClick={() => void refresh()}>
              刷新检测
            </ui.Button>
          </div>
        </div>

        <div className="lk-progress-track" aria-hidden="true">
          {[step1Done, step2Done, step3Done, step4Done].map((done, index) => (
            <span
              key={index}
              className="lk-progress-seg"
              data-done={done ? 'true' : undefined}
              data-active={!done && activeStep === index + 1 ? 'true' : undefined}
            />
          ))}
        </div>

        <ul className="lk-boundaries" aria-label="安全与工作方式">
          <li className="lk-pill">官方开源 @larksuite/cli</li>
          <li className="lk-pill">多账号 × 多 Agent 路由</li>
          <li className="lk-pill">外部消息仅入独立话题</li>
          <li className="lk-pill">外发回复逐次审批</li>
        </ul>
      </section>

      {allReady && !wizardOpen ? (
        <>
          <ui.Group
            title="路由规则与运行状态"
            description={bridgeSummary}
            action={
              <div className="lk-hero-actions">
                <ui.Button
                  size="sm"
                  variant="primary"
                  disabled={preview || saving || routes.length >= MAX_ROUTES}
                  onClick={() => openNewRoute()}
                >
                  + 添加路由
                </ui.Button>
                <ui.Button
                  size="sm"
                  variant="outline"
                  disabled={!service || elsewhere || preview}
                  onClick={() => runGestureAction(latch.plugin.services.restart(SERVICE))}
                >
                  重启桥接
                </ui.Button>
              </div>
            }
          >
            <div className="lk-metrics">
              <div className="lk-metric">
                <span className="lk-metric-label">监听账号</span>
                <span className="lk-metric-val">
                  {totalWorkers > 0 ? `${listeningWorkers} / ${totalWorkers} 已连上` : `${uniqueActiveProfiles.size} 个档案`}
                </span>
              </div>
              <div className="lk-metric">
                <span className="lk-metric-label">启用路由</span>
                <span className="lk-metric-val">
                  {validEnabledRoutes.length} / {routes.length} 条
                </span>
              </div>
              <div className="lk-metric">
                <span className="lk-metric-label">收到 / 已转交</span>
                <span className="lk-metric-val">
                  {status.bridge ? `${status.bridge.received} / ${status.bridge.acked}` : '0 / 0'}
                </span>
              </div>
            </div>

            <div className="lk-padded-list">
              {renderRouteEditor()}
              {renderRouteList()}
            </div>

            <ui.Row
              title="接收消息总开关"
              description={status.lastTrigger ? `最近触发：${status.lastTrigger.message}` : '关闭后将暂停所有账号的事件长连接'}
            >
              <ui.Switch
                label="接收消息总开关"
                checked={inboundEnabled}
                disabled={preview || saving}
                onChange={checked => void savePatch({ inboundEnabled: checked })}
              />
            </ui.Row>
          </ui.Group>

          <ui.Group
            title={`已检测到的账号（${profiles.length || 1}）`}
            description="每个 lark-cli profile 对应一个独立的飞书或 Lark 机器人，可同时在线并路由给不同 Agent。"
          >
            <div className="lk-padded-list">
              {renderAccountRows()}
              <MultiAccountGuide ui={ui} />
            </div>
          </ui.Group>
        </>
      ) : null}

      {wizardOpen ? (
        <ol className="lk-steps" aria-label="接入引导步骤">
          {/* Step 1: Install official lark-cli */}
          <li className="lk-step" data-state={stepState(1, step1Done)}>
            <button type="button" className="lk-step-head" aria-expanded={expandedStep === 1} onClick={() => toggleStep(1)}>
              <div className="lk-step-lead">
                <span className="lk-step-num">{step1Done ? '✓' : '1'}</span>
                <div className="lk-step-text">
                  <h3 className="lk-step-title">安装官方 lark-cli</h3>
                  <p className="lk-step-desc">
                    {step1Done
                      ? `已检测到本机 lark-cli${status.cli.version ? `（${status.cli.version}）` : ''}，支持飞书与 Lark 多档案并发。`
                      : '在终端安装官方开源命令行 @larksuite/cli，同时支持飞书国内版与 Lark 国际版。'}
                  </p>
                </div>
              </div>
              <span className="lk-step-status">
                <ui.Status tone={step1Done ? 'ok' : 'warn'}>{step1Done ? '已安装' : '未安装'}</ui.Status>
              </span>
            </button>
            {expandedStep === 1 ? (
              <div className="lk-step-body">
                <CommandBox command={INSTALL_CMD} ui={ui} />
                <div className="lk-inline-row">
                  <span className="lk-step-desc">
                    {step1Done ? '已在本机就绪，可直接进入第 2 步。' : '安装完成后，点击右侧「重新检测」即可进入下一步。'}
                  </span>
                  <ui.Button size="sm" variant={step1Done ? 'outline' : 'primary'} loading={busy} onClick={() => void refresh()}>
                    重新检测
                  </ui.Button>
                </div>
              </div>
            ) : null}
          </li>

          {/* Step 2: Accounts / profiles & event subscription */}
          <li className="lk-step" data-state={stepState(2, step2Done)}>
            <button type="button" className="lk-step-head" aria-expanded={expandedStep === 2} onClick={() => toggleStep(2)}>
              <div className="lk-step-lead">
                <span className="lk-step-num">{step2Done ? '✓' : '2'}</span>
                <div className="lk-step-text">
                  <h3 className="lk-step-title">登录机器人账号（支持多账号）</h3>
                  <p className="lk-step-desc">
                    {step2Done
                      ? `已有 ${readyAccounts.length} 个机器人账号就绪${profiles.length > 1 ? `（共检测到 ${profiles.length} 个档案）` : ''}，可随时继续添加新账号。`
                      : '先用 lark-cli 登录第一个机器人，并在开放平台应用后台订阅消息事件；需要多账号时再追加档案。'}
                  </p>
                </div>
              </div>
              <span className="lk-step-status">
                <ui.Status tone={step2Done ? 'ok' : step1Done ? 'warn' : 'neutral'}>
                  {step2Done ? `${readyAccounts.length} 个已就绪` : step1Done ? '待登录' : '待前一步'}
                </ui.Status>
              </span>
            </button>
            {expandedStep === 2 ? (
              <div className="lk-step-body">
                {step1Done ? renderAccountRows() : null}
                <ol className="lk-checklist">
                  <li>
                    <strong>推荐（一步到位）：</strong>在终端运行下方 <code>config init --new</code>，扫码即可自动创建专属机器人并配置好 <code>{EVENT_KEY}</code> 长连接，无需手动进开放平台后台。
                  </li>
                  <li>
                    如已配好现有机器人，也可点击下方「打开登录」或运行 <code>{LOGIN_CMD}</code> 完成授权，并确认应用后台已开启长连接与 <code>{EVENT_KEY}</code>。
                  </li>
                </ol>
                <CommandBox command={QUICK_CREATE_CMD} ui={ui} />
                <div className="lk-inline-row">
                  <span className="lk-step-desc">
                    {elsewhere ? '可在运行 Latch 的这台 Mac 终端运行命令，完成后点刷新。' : '授权完成后点击刷新即可自动识别所有档案。'}
                  </span>
                  <div className="lk-hero-actions">
                    <ui.Button
                      size="sm"
                      variant={step2Done ? 'outline' : 'primary'}
                      disabled={preview || !step1Done || elsewhere || !hostInfo.canRun}
                      onClick={() => runGestureAction(latch.plugin.login({ service: SERVICE }))}
                    >
                      {step2Done ? '重新登录默认账号' : '打开登录'}
                    </ui.Button>
                    <ui.Button size="sm" variant="ghost" loading={busy} onClick={() => void refresh()}>
                      刷新状态
                    </ui.Button>
                  </div>
                </div>
                <MultiAccountGuide ui={ui} defaultOpen={profiles.length > 1} />
              </div>
            ) : null}
          </li>

          {/* Step 3: Multi-account × Multi-agent routing rules */}
          <li className="lk-step" data-state={stepState(3, step3Done)}>
            <button type="button" className="lk-step-head" aria-expanded={expandedStep === 3} onClick={() => toggleStep(3)}>
              <div className="lk-step-lead">
                <span className="lk-step-num">{step3Done ? '✓' : '3'}</span>
                <div className="lk-step-text">
                  <h3 className="lk-step-title">配置路由规则（账号 → 个人 Agent）</h3>
                  <p className="lk-step-desc">
                    {step3Done
                      ? `已配置 ${routes.length} 条规则（${validEnabledRoutes.length} 条生效），支持把不同账号或不同群聊定向到不同个人 Agent。`
                      : '将飞书 / Lark 账号（或指定群聊）绑定到对应的个人 Agent，消息仅进入外部话题，不打扰主对话。'}
                  </p>
                </div>
              </div>
              <span className="lk-step-status">
                <ui.Status tone={step3Done ? 'ok' : 'warn'}>{step3Done ? `${validEnabledRoutes.length} 条已就绪` : '未配置'}</ui.Status>
              </span>
            </button>
            {expandedStep === 3 ? (
              <div className="lk-step-body">
                {status.agents.length === 0 ? (
                  <ui.Empty
                    title="还没有个人 Agent"
                    description="请先到侧栏「我的 Agent」用模板创建一个（如「研发统筹」或「CI 值班」），再回到这里点「刷新检测」。"
                    action={
                      <ui.Button size="sm" variant="outline" loading={busy} onClick={() => void refresh()}>
                        刷新 Agent 列表
                      </ui.Button>
                    }
                  />
                ) : routes.length === 0 && !draft ? (
                  <div className="lk-list">
                    <div className="lk-inline-row">
                      <span className="lk-step-desc">快速开始：选一位个人 Agent 建第一条默认路由，或点右侧自定义多账号规则。</span>
                      <ui.Button size="xs" variant="outline" disabled={preview || saving} onClick={() => openNewRoute()}>
                        + 自定义多账号路由
                      </ui.Button>
                    </div>
                    {status.agents.map(agent => {
                      const ok = agent.available && agent.canTrigger
                      return (
                        <div key={agent.id} className="lk-agent-row">
                          <div className="lk-agent-info">
                            <span className="lk-agent-name">{agent.name}</span>
                            <span className="lk-agent-desc">
                              {!agent.available
                                ? '当前不可用，请检查它的模型或配置'
                                : !agent.canTrigger
                                  ? '超出本机无人值守等级（建议选内置 Harness 的个人 Agent 或调整安全策略）'
                                  : agent.description || '可用于接收外部消息'}
                            </span>
                          </div>
                          <ui.Button
                            size="sm"
                            variant={ok ? 'secondary' : 'outline'}
                            disabled={preview || saving}
                            onClick={() =>
                              void persistRoutes([
                                {
                                  id: 'r1',
                                  enabled: true,
                                  ...(profiles[0]?.name ? { profile: profiles[0].name } : {}),
                                  agentId: agent.id,
                                  scope: 'p2p',
                                },
                              ])
                            }
                          >
                            添加为路由
                          </ui.Button>
                        </div>
                      )
                    })}
                  </div>
                ) : (
                  <div className="lk-list">
                    {renderRouteEditor()}
                    {renderRouteList()}
                    {!draft ? (
                      <div className="lk-inline-row">
                        <span className="lk-step-desc">
                          可继续添加多条规则：多账号一对一、或同一账号按群聊白名单分流给多位 Agent（最多 {MAX_ROUTES} 条）。
                        </span>
                        <ui.Button
                          size="sm"
                          variant="outline"
                          disabled={preview || saving || routes.length >= MAX_ROUTES}
                          onClick={() => openNewRoute()}
                        >
                          + 添加路由
                        </ui.Button>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            ) : null}
          </li>

          {/* Step 4: Master toggle + live verification */}
          <li className="lk-step" data-state={stepState(4, step4Done)}>
            <button type="button" className="lk-step-head" aria-expanded={expandedStep === 4} onClick={() => toggleStep(4)}>
              <div className="lk-step-lead">
                <span className="lk-step-num">{step4Done ? '✓' : '4'}</span>
                <div className="lk-step-text">
                  <h3 className="lk-step-title">开启消息接收并验证链路</h3>
                  <p className="lk-step-desc">
                    {step4Done ? bridgeSummary : '打开总开关为全部已启用账号建立长连接，再发一条本地自测事件验证路由。'}
                  </p>
                </div>
              </div>
              <span className="lk-step-status">
                {partialWarning ? (
                  <ui.Status tone="warn">部分待登录</ui.Status>
                ) : step4Done ? (
                  <ui.Status tone="ok">监听中</ui.Status>
                ) : !inboundEnabled ? (
                  <ui.Status tone="neutral">未开启</ui.Status>
                ) : serviceBadge ? (
                  <ui.Status tone={serviceBadge.tone}>{serviceBadge.label}</ui.Status>
                ) : null}
              </span>
            </button>
            {expandedStep === 4 ? (
              <div className="lk-step-body">
                <ui.Row title="开启消息接收总开关" description={bridgeSummary}>
                  <ui.Switch
                    label="开启消息接收总开关"
                    checked={inboundEnabled}
                    disabled={preview || saving}
                    onChange={checked => void savePatch({ inboundEnabled: checked })}
                  />
                </ui.Row>
                <ui.Row
                  title="本地连通自测"
                  description={
                    status.lastTrigger
                      ? `最近一次：${status.lastTrigger.message}`
                      : '不向真实飞书 / Lark 发信，向首条生效路由的目标 Agent 发送一条测试话题'
                  }
                >
                  <div className="lk-hero-actions">
                    <ui.Button
                      size="sm"
                      variant="outline"
                      disabled={preview || testingId !== null || !status.triggerSupport || validEnabledRoutes.length === 0}
                      loading={testingId !== null}
                      onClick={() => void sendTest(validEnabledRoutes[0])}
                    >
                      发送测试事件
                    </ui.Button>
                    <ui.Button
                      size="sm"
                      variant="ghost"
                      disabled={preview || !service || elsewhere}
                      onClick={() => runGestureAction(latch.plugin.services.restart(SERVICE))}
                    >
                      重启桥接
                    </ui.Button>
                  </div>
                </ui.Row>
              </div>
            ) : null}
          </li>
        </ol>
      ) : null}

      {testNotice ? <ui.Notice tone="neutral">{testNotice}</ui.Notice> : null}
      {error ? <ui.Notice tone="error">{error}</ui.Notice> : null}
    </div>
  )
}

export default defineApp({ page: Settings })
