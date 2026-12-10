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
  sourceReply?: true
  scope: ChatScope
  allowedChatIds?: string
  allowedSenderIds?: string
}

interface ProfileWorkerStatus {
  profile?: string
  scope: ChatScope
  state: 'connecting' | 'listening' | 'restarting' | 'login-required'
  replyReady?: boolean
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
  conversationReplies?: true
  sourceReplySupport?: boolean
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
  sourceReply?: true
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
  'waiting-login': { label: '待登录', tone: 'warn' },
  'waiting-setting': { label: '待配置', tone: 'warn' },
}

const BRIDGE_STATES: Record<string, string> = {
  standby: '待机中，开启总开关后自动建立事件长连接',
  idle: '总开关已开，等待至少一条启用路由',
  connecting: '正在建立飞书 / Lark 长连接…',
  listening: '长连接已就绪，正在实时监听消息',
  partial: '部分账号正在监听，另有账号待登录或重连',
  restarting: '连接中断，正在自动重连…',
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
  sourceReplySupport: true,
  conversationReplies: true,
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
  gap: var(--sp-16);
  width: 100%;
  max-width: 720px;
  margin: 0 auto;
  min-width: 0;
  overflow-x: hidden;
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

/* Top frameless header */
.lk-header {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-10);
  min-width: 0;
}
.lk-header-top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--sp-8) var(--sp-12);
  min-width: 0;
}
.lk-header-lead {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-4);
  flex: 1 1 220px;
  min-width: 0;
}
.lk-title-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-8);
  min-width: 0;
}
.lk-title {
  margin: 0;
  font-size: var(--fs-heading);
  line-height: var(--lh-heading);
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--ink);
}
.lk-subtitle {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
  overflow-wrap: anywhere;
}
.lk-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  flex-shrink: 0;
}
.lk-progress {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--sp-6);
}
.lk-progress-seg {
  height: 3px;
  border-radius: var(--r-full);
  background: var(--line);
}
.lk-progress-seg[data-done='true'] {
  background: var(--ink);
}
.lk-progress-seg[data-active='true'] {
  background: var(--amber);
}
.lk-facts {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-4) var(--sp-10);
  margin: 0;
  padding: 0;
  list-style: none;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
}
.lk-facts li {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-6);
}
.lk-facts li::before {
  content: '';
  width: 3px;
  height: 3px;
  border-radius: var(--r-full);
  background: var(--faint);
}
.lk-facts li:first-child::before {
  display: none;
}

/* Native Latch sunken well & sections */
.lk-section {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  min-width: 0;
}
.lk-section-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
}
.lk-section-title {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption);
  font-weight: 500;
}
.lk-section-desc {
  margin: calc(-1 * var(--sp-4)) 0 0;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
  overflow-wrap: anywhere;
}
.lk-well {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  border-radius: var(--r-12);
  background: var(--sunken);
  box-shadow: var(--sh-well);
  overflow: hidden;
}
.lk-well-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.lk-well > * + *,
.lk-well-list > * + * {
  box-shadow: inset 0 1px 0 var(--line);
}

/* Metrics strip (3-up with hairlines) */
.lk-metrics {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  min-width: 0;
  border-radius: var(--r-12);
  background: var(--sunken);
  box-shadow: var(--sh-well);
  overflow: hidden;
}
.lk-metric {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  min-width: 0;
  padding: var(--sp-12) var(--sp-16);
}
.lk-metric + .lk-metric {
  box-shadow: inset 1px 0 0 var(--line);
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

/* Unified 4-step accordion inside a single well */
.lk-step {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  background: transparent;
}
.lk-step[data-open='true'] {
  background: var(--raised);
}
.lk-step-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-10);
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
  flex: 1;
  min-width: 0;
}
.lk-step-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
  width: 20px;
  height: 20px;
  border-radius: var(--r-full);
  border: 1px solid var(--line-strong);
  background: var(--surface);
  color: var(--muted);
  font-size: 11px;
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
  flex: 1;
  min-width: 0;
}
.lk-step-title {
  margin: 0;
  font-size: var(--fs-ui);
  line-height: var(--lh-ui);
  font-weight: 500;
  color: var(--ink);
}
.lk-step-desc {
  margin: 0;
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
  overflow-wrap: anywhere;
}
.lk-step-end {
  display: inline-flex;
  align-items: center;
  gap: var(--sp-8);
  flex-shrink: 0;
}
.lk-chevron {
  width: 14px;
  height: 14px;
  color: var(--muted);
  flex-shrink: 0;
  transition: transform 140ms ease;
}
.lk-step[data-open='true'] .lk-chevron {
  transform: rotate(90deg);
}
.lk-step-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-12);
  min-width: 0;
  padding: var(--sp-12) var(--sp-16) var(--sp-16);
  box-shadow: inset 0 1px 0 var(--line);
}

/* Recessed inner row container (hairline list, no nested card stack) */
.lk-rows {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  border: 1px solid var(--line);
  border-radius: var(--r-8);
  background: var(--surface);
  overflow: hidden;
}
.lk-rows > * + * {
  box-shadow: inset 0 1px 0 var(--line);
}
.lk-row-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8) var(--sp-12);
  min-width: 0;
  padding: var(--sp-10) var(--sp-12);
}
.lk-row-pad {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  min-width: 0;
  padding: var(--sp-12) var(--sp-16);
}
.lk-row-main {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 2px;
  flex: 1 1 180px;
  min-width: 0;
}
.lk-row-title-line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  min-width: 0;
}
.lk-row-title {
  font-size: var(--fs-ui);
  line-height: var(--lh-ui);
  font-weight: 500;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.lk-row-sub {
  color: var(--muted);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
  overflow-wrap: anywhere;
}
.lk-row-warn {
  color: var(--amber);
  font-size: var(--fs-caption);
  line-height: var(--lh-caption-para);
  overflow-wrap: anywhere;
}

/* Route row (clean 2-line layout, zero horizontal clipping) */
.lk-route {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-6);
  min-width: 0;
  padding: var(--sp-12) var(--sp-16);
}
.lk-rows .lk-route {
  padding: var(--sp-10) var(--sp-12);
}
.lk-route[data-disabled='true'] {
  opacity: 0.62;
}
.lk-route-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-10);
  min-width: 0;
}
.lk-route-flow {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--sp-6);
  flex: 1;
  min-width: 0;
}
.lk-account-name {
  max-width: 180px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: var(--fs-ui);
  font-weight: 500;
  color: var(--ink);
}
.lk-account-id {
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--muted);
}
.lk-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px var(--sp-6);
  border-radius: var(--r-4);
  background: var(--tag);
  color: var(--ink-2);
  font-size: 11px;
  line-height: 16px;
  flex-shrink: 0;
}
.lk-arrow {
  color: var(--faint);
  font-size: var(--fs-caption);
  flex-shrink: 0;
}
.lk-route-agent {
  font-size: var(--fs-ui);
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}
.lk-route-bottom {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-6) var(--sp-10);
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
  gap: var(--sp-4);
  flex-shrink: 0;
}

/* Inline subheader */
.lk-subhead {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
}
.lk-inline-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  min-width: 0;
}

/* CLI command box */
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
  flex: 1 1 200px;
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

/* Route editor */
.lk-editor {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-12);
  min-width: 0;
  padding: var(--sp-14) var(--sp-16);
  border: 1px solid var(--line-strong);
  border-radius: var(--r-12);
  background: var(--raised);
  box-shadow: var(--sh-lift);
}
.lk-editor-head {
  display: flex;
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
  font-weight: 500;
  color: var(--muted);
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
  gap: var(--sp-6);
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
  text-align: start;
}
.lk-chip:hover {
  background: var(--hover);
}
.lk-chip[data-selected='true'] {
  border-color: var(--ink);
  background: var(--selected);
  font-weight: 500;
}
.lk-chip:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.lk-chip-name {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.lk-dot {
  width: 6px;
  height: 6px;
  border-radius: var(--r-full);
  background: var(--muted);
  flex-shrink: 0;
}
.lk-dot[data-tone='ok'] {
  background: var(--ink);
}
.lk-dot[data-tone='warn'] {
  background: var(--amber);
}

/* Collapsible disclosure */
.lk-fold {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-8);
  min-width: 0;
}
.lk-fold-btn {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-8);
  width: 100%;
  min-width: 0;
  padding: var(--sp-4) 0;
  border: 0;
  background: transparent;
  color: var(--muted);
  font: inherit;
  font-size: var(--fs-caption);
  font-weight: 500;
  text-align: start;
  cursor: pointer;
}
.lk-fold-btn:hover {
  color: var(--ink);
}
.lk-fold-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--sp-10);
  min-width: 0;
}
.lk-well-fold {
  padding: var(--sp-10) var(--sp-16);
}

/* Calm Latch-native skeleton */
.lk-skel-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--sp-12);
  padding: var(--sp-14) var(--sp-16);
}
.lk-skel-lead {
  display: flex;
  align-items: center;
  gap: var(--sp-10);
  flex: 1;
  min-width: 0;
}
.lk-skel-lines {
  display: grid;
  gap: var(--sp-6);
  flex: 1;
  min-width: 0;
}
.lk-skel {
  display: block;
  border-radius: var(--r-4);
  background: var(--hover);
}
.lk-skel-circle {
  width: 20px;
  height: 20px;
  border-radius: var(--r-full);
  flex-shrink: 0;
}
.lk-skel-line-lg {
  width: min(180px, 55%);
  height: 13px;
}
.lk-skel-line-sm {
  width: min(300px, 85%);
  height: 10px;
}
.lk-skel-pill {
  width: 56px;
  height: 20px;
  border-radius: var(--r-full);
  flex-shrink: 0;
}
@media (prefers-reduced-motion: no-preference) {
  .lk-skel {
    animation: lk-breathe 2.4s steps(4) infinite alternate;
  }
}
@keyframes lk-breathe {
  from { opacity: 1; }
  to { opacity: 0.52; }
}

@media (max-width: 520px) {
  .lk-step-head,
  .lk-step-body,
  .lk-route,
  .lk-row-pad,
  .lk-well-fold,
  .lk-skel-row {
    padding-inline: var(--sp-12);
  }
  .lk-metrics {
    grid-template-columns: minmax(0, 1fr);
  }
  .lk-metric + .lk-metric {
    box-shadow: inset 0 1px 0 var(--line);
  }
  .lk-metric {
    padding: var(--sp-10) var(--sp-12);
  }
  .lk-account-name {
    max-width: 130px;
  }
}
`

function failure(cause: unknown): string {
  if (!(cause instanceof AppBridgeError)) return cause instanceof Error ? cause.message : '出错了'
  if (cause.code === 'preview') return '预览模式不连接本机服务，应用插件后即可使用。'
  if (cause.code === 'failed') return cause.message
  if (cause.code === 'timeout') return '请求超时，请点刷新重试'
  if (cause.code === 'offline') return '当前处于离线状态'
  if (cause.code === 'rate-limited') return '操作过于频繁，请稍后再试'
  if (cause.code === 'forbidden') return '此操作仅限这台 Mac 执行'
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

/** Formats a bot/profile cleanly so raw `cli_...` App IDs do not bloat pills or overflow narrow panes. */
function formatAccountParts(prof: ProfileInfo | undefined, rawProfile: string | undefined, multiProfile: boolean): { title: string; sub?: string } {
  const bot = prof?.botName?.trim()
  const name = rawProfile?.trim() || prof?.name?.trim()
  if (bot) {
    const showSub = Boolean(name && name !== bot && (multiProfile || !/^cli_/u.test(name)))
    return showSub ? { title: bot, sub: name } : { title: bot }
  }
  return { title: name || '默认档案' }
}

function agentBlockHint(agent: AgentTarget | undefined): string | undefined {
  if (!agent) return '目标个人 Agent 已被移除，请编辑路由改选其他 Agent。'
  if (!agent.available) return '该 Agent 当前不可用，请先在「我的 Agent」检查它的模型或配置。'
  if (!agent.canTrigger) return '本机安全策略已收紧为仅内置后台运行，可在「我的 Agent › 定时」放开，或改选其他 Agent。'
  return undefined
}

function Chevron() {
  return (
    <svg className="lk-chevron" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M6 3.5L10.5 8L6 12.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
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

function MultiAccountGuide({ ui, defaultOpen = false, inWell = false }: { ui: PageProps['ui']; defaultOpen?: boolean; inWell?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <div className={inWell ? 'lk-fold lk-well-fold' : 'lk-fold'}>
      <button type="button" className="lk-fold-btn" aria-expanded={open} onClick={() => setOpen(v => !v)}>
        <span>+ 添加更多飞书 / Lark 机器人（支持国内版与国际版混用）</span>
        <span>{open ? '收起' : '查看命令'}</span>
      </button>
      {open ? (
        <div className="lk-fold-body">
          <ol className="lk-checklist">
            <li>
              在终端运行下方官方命令，扫码即可自动创建新机器人并配置长连接订阅，追加为独立档案（国际版将 <code>--brand feishu</code> 改为 <code>--brand lark</code>）：
            </li>
          </ol>
          <CommandBox command={ADD_PROFILE_CMD} ui={ui} />
          <span className="lk-step-desc">
            扫码完成后点击右上角「刷新」，新机器人会自动出现在账号列表中。已有旧应用可用 <code>lark-cli profile add</code> 导入。
          </span>
        </div>
      ) : null}
    </div>
  )
}

function LoadingSkeleton({ ui }: { ui: PageProps['ui'] }) {
  return (
    <div className="lk-root" aria-busy="true" aria-label="正在检测飞书 / Lark 连接">
      <style>{STYLES}</style>
      <header className="lk-header">
        <div className="lk-header-top">
          <div className="lk-header-lead">
            <div className="lk-title-row">
              <h2 className="lk-title">飞书 / Lark 接入</h2>
              <ui.Status tone="neutral">检测中</ui.Status>
            </div>
            <p className="lk-subtitle">正在读取本机 lark-cli 账号与路由配置…</p>
          </div>
          <div className="lk-actions">
            <ui.Button size="sm" variant="ghost" loading disabled>
              刷新
            </ui.Button>
          </div>
        </div>
      </header>
      <div className="lk-well" aria-hidden="true">
        {[0, 1, 2, 3].map(idx => (
          <div key={idx} className="lk-skel-row">
            <div className="lk-skel-lead">
              <span className="lk-skel lk-skel-circle" />
              <div className="lk-skel-lines">
                <span className="lk-skel lk-skel-line-lg" />
                <span className="lk-skel lk-skel-line-sm" />
              </div>
            </div>
            <span className="lk-skel lk-skel-pill" />
          </div>
        ))}
      </div>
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
  const [draftAdvanced, setDraftAdvanced] = useState(false)
  const [draftError, setDraftError] = useState('')

  async function refresh(force = false) {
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
      const [own, plugin] = await Promise.all([
        latch.plugin.call<LarkStatus>('status', force ? { force: true } : undefined),
        latch.plugin.status(),
      ])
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
    void refresh(false)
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
      await refresh(false)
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
      ...(route.sourceReply ? { sourceReply: true as const } : {}),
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
      () => void refresh(true),
      cause => {
        if (cause instanceof AppBridgeError && cause.code === 'forbidden') setElsewhere(true)
        else setError(failure(cause))
        void refresh(true)
      },
    )
  }

  function openTopic(sessionId: string) {
    void latch.nav.openSession(sessionId).catch(cause => {
      setError(cause instanceof AppBridgeError && (cause.code === 'forbidden' || cause.code === 'not-found')
        ? '请从「我的 Agent」的「外部消息」打开有权查看的话题。' : failure(cause))
    })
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
      const who = route?.profile ? `（${formatAccountParts(profileByName.get(route.profile), route.profile, false).title}）` : ''
      setTestNotice(
        result.created
          ? `已创建测试话题会话${who}，请切到「我的 Agent」对应主页查看。`
          : `已续聊测试话题会话${who}，请切到「我的 Agent」对应主页查看。`,
      )
      setError('')
      await refresh(false)
    } catch (cause) {
      setError(failure(cause))
    } finally {
      setTestingId(null)
    }
  }

  if (!settings || !status || !pluginStatus) {
    if (error) {
      return (
        <div className="lk-root">
          <style>{STYLES}</style>
          <ui.Notice tone="error" title="无法读取飞书 / Lark 状态">
            {error}
          </ui.Notice>
          <div className="lk-actions">
            <ui.Button size="sm" variant="outline" loading={busy} onClick={() => void refresh(true)}>
              重新检测
            </ui.Button>
          </div>
        </div>
      )
    }
    return <LoadingSkeleton ui={ui} />
  }

  const inboundEnabled = boolSetting(settings, 'inboundEnabled')
  const routes = status.routes
  const profiles = status.profiles
  const multiProfile = profiles.length > 1
  const agentsById = new Map(status.agents.map(agent => [agent.id, agent]))
  const workerByKey = new Map((status.bridge?.profiles ?? []).map(item => [item.profile ?? '', item]))
  const profileByName = new Map(profiles.map(item => [item.name, item]))

  const readyAccounts = profiles.length > 0 ? profiles.filter(p => p.botReady === true) : status.cli.botReady ? [{ name: '默认档案', active: true, botReady: true }] : []
  const enabledRoutes = routes.filter(route => route.enabled)
  const validEnabledRoutes = enabledRoutes.filter(route => {
    const agent = agentsById.get(route.agentId)
    return Boolean(agent && agent.available && agent.canTrigger && (!route.sourceReply || status?.sourceReplySupport))
  })
  const uniqueActiveProfiles = new Set(validEnabledRoutes.map(route => route.profile ?? ''))
  const uniqueActiveAgents = new Set(validEnabledRoutes.map(route => route.agentId))

  const step1Done = status.cli.installed
  const recentTopic = status.lastTrigger?.ok ? status.lastTrigger.sessionId : undefined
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
  const bridgeState = status.bridge ? BRIDGE_STATES[status.bridge.state] ?? status.bridge.state : service?.error ?? '等待启动'
  const pendingEvents = status.bridge ? status.bridge.queued + status.bridge.leased : 0
  const dropped = status.bridge?.dropped ?? 0
  const bridgeSummary = [
    bridgeState,
    ...(pendingEvents ? [`有 ${pendingEvents} 条来信等待投递或确认，重启桥接可能丢失这些来信`] : []),
    ...(dropped ? [`本次运行中队列已满导致 ${dropped} 次入队失败，请在飞书原会话核对`] : []),
  ].join(' · ')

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
    setDraftAdvanced(false)
    setDraft({
      name: '',
      profile: chosenProfile && knownNames.has(chosenProfile) ? chosenProfile : '',
      customProfile: '',
      agentId: firstValidAgent,
      scope: 'p2p',
      ...(status?.sourceReplySupport ? { sourceReply: true as const } : {}),
      allowedChatIds: '',
      allowedSenderIds: '',
      enabled: true,
    })
  }

  function openEditRoute(route: LarkRoute) {
    const knownNames = new Set(profiles.map(p => p.name))
    const isKnown = Boolean(route.profile && knownNames.has(route.profile))
    setDraftError('')
    setDraftAdvanced(Boolean(route.name || route.allowedChatIds || route.allowedSenderIds))
    setDraft({
      id: route.id,
      name: route.name ?? '',
      profile: isKnown ? route.profile ?? '' : route.profile ? '__custom__' : '',
      customProfile: !isKnown && route.profile ? route.profile : '',
      agentId: route.agentId,
      scope: route.scope,
      ...(route.sourceReply ? { sourceReply: true as const } : {}),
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
      ...(draft.sourceReply ? { sourceReply: true as const } : {}),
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
    if (!agent.available) return <ui.Badge tone="warn">不可用</ui.Badge>
    if (!agent.canTrigger) return <ui.Badge tone="warn">不可触发</ui.Badge>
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
          <span className="lk-field-label">飞书 / Lark 账号</span>
          <div className="lk-chips">
            <button
              type="button"
              className="lk-chip"
              data-selected={draft.profile === '' ? 'true' : undefined}
              disabled={preview || saving}
              onClick={() => setDraft(cur => (cur ? { ...cur, profile: '', customProfile: '' } : cur))}
            >
              <span>默认档案</span>
              {status?.cli.brand ? <span className="lk-tag">{formatBrand(status.cli.brand)}</span> : null}
            </button>
            {profiles.map(item => {
              const parts = formatAccountParts(item, item.name, multiProfile)
              return (
                <button
                  key={item.name}
                  type="button"
                  className="lk-chip"
                  title={item.name}
                  data-selected={draft.profile === item.name ? 'true' : undefined}
                  disabled={preview || saving}
                  onClick={() => setDraft(cur => (cur ? { ...cur, profile: item.name, customProfile: '' } : cur))}
                >
                  <span className="lk-dot" data-tone={item.botReady ? 'ok' : 'warn'} />
                  <span className="lk-chip-name">{parts.title}</span>
                  {item.brand ? <span className="lk-tag">{formatBrand(item.brand)}</span> : null}
                </button>
              )
            })}
            <button
              type="button"
              className="lk-chip"
              data-selected={draft.profile === '__custom__' ? 'true' : undefined}
              disabled={preview || saving}
              onClick={() => setDraft(cur => (cur ? { ...cur, profile: '__custom__' } : cur))}
            >
              手动填写…
            </button>
          </div>
          {draft.profile === '__custom__' ? (
            <ui.TextField
              label="自定义 lark-cli 档案名"
              value={draft.customProfile}
              placeholder="例如 bot-ci 或 lark-us"
              disabled={preview || saving}
              onChange={value => setDraft(cur => (cur ? { ...cur, customProfile: value } : cur))}
            />
          ) : null}
        </div>

        <div className="lk-field-group">
          <span className="lk-field-label">目标个人 Agent</span>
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
                    <span className="lk-chip-name">{agent.name}</span>
                    {!ok ? <ui.Badge tone="warn">受限</ui.Badge> : null}
                  </button>
                )
              })}
            </div>
          ) : (
            <span className="lk-step-desc">暂无可用的个人 Agent，请先在侧栏「我的 Agent」创建。</span>
          )}
        </div>

        <div className="lk-field-group">
          <span className="lk-field-label">监听范围</span>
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
        </div>

        <div className="lk-field-group">
          <div className="lk-inline-row">
            <span className="lk-field-label">通过 Latch 回复原消息</span>
            <ui.Switch
              label="通过 Latch 回复原消息"
              checked={draft.sourceReply === true}
              disabled={preview || saving || (!draft.sourceReply && !status?.sourceReplySupport)}
              onChange={checked => setDraft(cur => (cur ? { ...cur, sourceReply: checked ? true : undefined } : cur))}
            />
          </div>
          <span className="lk-step-desc">
            {status?.conversationReplies
              ? '默认先审后发。收到私聊或群内 @ 后，可在回复详情里为该对话开启直接回复。'
              : status?.sourceReplySupport
              ? '在话题中审阅完整草稿，用接收消息的机器人回复这条消息。'
              : '更新 Latch Host 后可使用原消息回复。'}
          </span>
        </div>

        <div className="lk-fold">
          <button
            type="button"
            className="lk-fold-btn"
            aria-expanded={draftAdvanced}
            onClick={() => setDraftAdvanced(open => !open)}
          >
            <span>高级选项（备注、群聊与发送者白名单）</span>
            <span>{draftAdvanced ? '收起' : '展开'}</span>
          </button>
          {draftAdvanced ? (
            <div className="lk-fold-body">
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
                placeholder="留空不限；多个以逗号分隔，用于定向特定群聊"
                disabled={preview || saving}
                onChange={value => setDraft(cur => (cur ? { ...cur, allowedChatIds: value } : cur))}
              />
              <ui.TextField
                label="允许的发送者 ID（可选，ou_ 开头）"
                value={draft.allowedSenderIds}
                placeholder="留空不限；多个以逗号分隔，仅放行指定成员"
                disabled={preview || saving}
                onChange={value => setDraft(cur => (cur ? { ...cur, allowedSenderIds: value } : cur))}
              />
            </div>
          ) : null}
        </div>

        {draftError ? <ui.Notice tone="error">{draftError}</ui.Notice> : null}

        <div className="lk-inline-row">

          <div className="lk-actions">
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

  function renderRouteItems() {
    return routes.map(route => {
      const agent = agentsById.get(route.agentId)
      const prof = route.profile ? profileByName.get(route.profile) : undefined
      const parts = formatAccountParts(prof, route.profile, multiProfile)
      const chatCount = route.allowedChatIds ? splitTokens(route.allowedChatIds).length : 0
      const senderCount = route.allowedSenderIds ? splitTokens(route.allowedSenderIds).length : 0
      const brandLabel = formatBrand(prof?.brand ?? (!route.profile ? status?.cli.brand : undefined))
      const blockReason = route.enabled ? agentBlockHint(agent) : undefined
      const worker = workerByKey.get(route.profile ?? '')
      const workerState = worker?.state
      let replyStatus = '已选接收，原消息回复未启用'
      if (route.sourceReply) {
        if (!status?.sourceReplySupport) replyStatus = '需更新 Host 才能投递'
        else if (workerState === 'login-required' || (workerState === 'listening' && worker?.replyReady === false)) replyStatus = '需核实机器人身份'
        else if (workerState === 'listening' && worker?.replyReady && route.enabled && !blockReason) replyStatus = status.conversationReplies ? '按会话设置回复原消息' : '可审批后回复原消息'
        else replyStatus = '已选原消息回复，待就绪'
      } else if (agent?.harnessId === 'standard') {
        replyStatus = '按内置 Harness 的工具设置回复'
      }
      return (
        <div key={route.id} className="lk-route" data-disabled={!route.enabled ? 'true' : undefined}>
          <div className="lk-route-top">
            <div className="lk-route-flow">
              <span className="lk-account-name" title={route.profile ?? parts.title}>
                {parts.title}
              </span>
              {parts.sub ? (
                <span className="lk-account-id" title={parts.sub}>
                  {parts.sub}
                </span>
              ) : null}
              {brandLabel ? <span className="lk-tag">{brandLabel}</span> : null}
              <span className="lk-arrow" aria-hidden="true">
                →
              </span>
              <span className="lk-route-agent">{agent?.name ?? route.agentId}</span>
              {route.name ? <span className="lk-tag">{route.name}</span> : null}
              {renderRouteBadge(route)}
            </div>
            <ui.Switch
              label={`启用路由 ${route.name || parts.title}`}
              checked={route.enabled}
              disabled={preview || saving}
              onChange={checked =>
                void persistRoutes(routes.map(item => (item.id === route.id ? { ...item, enabled: checked } : item)))
              }
            />
          </div>

          {blockReason ? <div className="lk-row-warn">{blockReason}</div> : null}

          <div className="lk-route-bottom">
            <div className="lk-route-meta">
              <span>{SCOPE_LABELS[route.scope]}</span>
              <span>{replyStatus}</span>
              {chatCount > 0 ? <span className="lk-tag">限定 {chatCount} 个会话</span> : null}
              {senderCount > 0 ? <span className="lk-tag">限定 {senderCount} 位成员</span> : null}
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
    })
  }

  function renderAccountItems() {
    if (profiles.length === 0) {
      return (
        <div className="lk-row-item">
          <div className="lk-row-main">
            <div className="lk-row-title-line">
              <span className="lk-row-title">默认档案</span>
              {status?.cli.brand ? <span className="lk-tag">{formatBrand(status.cli.brand)}</span> : null}
            </div>
          </div>
          <ui.Status tone={status?.cli.botReady ? 'ok' : 'warn'}>{status?.cli.botReady ? '已就绪' : '待登录'}</ui.Status>
        </div>
      )
    }
    return profiles.map(item => {
      const worker = workerByKey.get(item.name)
      const parts = formatAccountParts(item, item.name, multiProfile)
      const routeCount = routes.filter(r => r.enabled && (r.profile === item.name || (!r.profile && item.active))).length
      const badge = worker ? WORKER_BADGES[worker.state] : accountReadiness(item)
      return (
        <div key={item.name} className="lk-row-item">
          <div className="lk-row-main">
            <div className="lk-row-title-line">
              <span className="lk-account-name" title={item.name}>
                {parts.title}
              </span>
              {parts.sub ? (
                <span className="lk-account-id" title={parts.sub}>
                  {parts.sub}
                </span>
              ) : null}
              {item.brand ? <span className="lk-tag">{formatBrand(item.brand)}</span> : null}
              {item.active && multiProfile ? <span className="lk-tag">默认</span> : null}
            </div>
            {routeCount > 0 ? <span className="lk-row-sub">已绑定 {routeCount} 条启用路由</span> : null}
          </div>
          <ui.Status tone={badge.tone}>{badge.label}</ui.Status>
        </div>
      )
    })
  }

  return (
    <div className="lk-root">
      <style>{STYLES}</style>

      {preview ? (
        <ui.Notice tone="neutral" title="插件预览模式">
          当前展示多账号 × 多 Agent 路由示意，不会读取或连接本机 lark-cli。应用插件后即可接入真实机器人。
        </ui.Notice>
      ) : null}

      <header className="lk-header" aria-label="飞书 / Lark 接入概览">
        <div className="lk-header-top">
          <div className="lk-header-lead">
            <div className="lk-title-row">
              <h2 className="lk-title">飞书 / Lark 接入</h2>
              <ui.Status tone={partialWarning ? 'warn' : allReady ? 'ok' : completedCount >= 2 ? 'warn' : 'neutral'}>
                {partialWarning
                  ? `部分待登录 · ${listeningWorkers}/${totalWorkers}`
                  : allReady
                    ? `已就绪 · ${validEnabledRoutes.length} 条监听中`
                    : `配置进度 ${completedCount} / 4`}
              </ui.Status>
            </div>
            <p className="lk-subtitle">
              {allReady
                ? `已接通 ${uniqueActiveProfiles.size} 个账号 → ${uniqueActiveAgents.size} 位个人 Agent，外部消息落入独立话题。`
                : '经官方开源 lark-cli 直连长连接，支持多机器人同时接入多位个人 Agent，无需公网 Webhook。'}
            </p>
          </div>
          <div className="lk-actions">
            {allReady ? (
              <ui.Button size="sm" variant="outline" onClick={() => setShowSetup(open => !(open ?? false))}>
                {wizardOpen ? '收起向导' : '查看向导'}
              </ui.Button>
            ) : null}
            <ui.Button size="sm" variant="ghost" loading={busy} onClick={() => void refresh(true)}>
              刷新
            </ui.Button>
          </div>
        </div>

        {wizardOpen ? (
          <>
            <div className="lk-progress" aria-hidden="true">
              {[step1Done, step2Done, step3Done, step4Done].map((done, index) => (
                <span
                  key={index}
                  className="lk-progress-seg"
                  data-done={done ? 'true' : undefined}
                  data-active={!done && activeStep === index + 1 ? 'true' : undefined}
                />
              ))}
            </div>
            <ul className="lk-facts" aria-label="安全与工作方式">
              <li>官方 @larksuite/cli</li>
              <li>多账号 × 多 Agent</li>
              <li>消息仅入独立话题</li>
              <li>外发默认逐次审批</li>
            </ul>
          </>
        ) : null}
      </header>

      {allReady && !wizardOpen ? (
        <>
          <div className="lk-metrics" aria-label="运行状态统计">
            <div className="lk-metric">
              <span className="lk-metric-label">监听账号</span>
              <span className="lk-metric-val">
                {totalWorkers > 0 ? `${listeningWorkers} / ${totalWorkers} 在线` : `${uniqueActiveProfiles.size} 个账号`}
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

          <section className="lk-section" aria-label="路由规则">
            <div className="lk-section-head">
              <h3 className="lk-section-title">路由规则</h3>
              <div className="lk-actions">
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
            </div>
            <p className="lk-section-desc">{bridgeSummary}</p>
            {draft ? renderRouteEditor() : null}
            <div className="lk-well">
              {renderRouteItems()}
              <div className="lk-row-item">
                <div className="lk-row-main">
                  <span className="lk-row-title">接收消息总开关</span>
                  <span className="lk-row-sub">
                    {status.lastTrigger ? `最近触发：${status.lastTrigger.message}` : '关闭后将暂停所有账号的事件长连接'}
                  </span>
                </div>
                {recentTopic && !preview && (
                  <ui.Button size="sm" variant="ghost" onClick={() => openTopic(recentTopic)}>查看话题</ui.Button>
                )}
                <ui.Switch
                  label="接收消息总开关"
                  checked={inboundEnabled}
                  disabled={preview || saving}
                  onChange={checked => void savePatch({ inboundEnabled: checked })}
                />
              </div>
            </div>
          </section>

          <section className="lk-section" aria-label="已连接账号">
            <div className="lk-section-head">
              <h3 className="lk-section-title">已检测到的账号（{profiles.length || 1}）</h3>
            </div>
            <div className="lk-well">
              {renderAccountItems()}
              <MultiAccountGuide ui={ui} inWell />
            </div>
          </section>
        </>
      ) : null}

      {wizardOpen ? (
        <div className="lk-well">
          <ol className="lk-well-list" aria-label="接入引导步骤">
            {/* Step 1: Install official lark-cli */}
            <li className="lk-step" data-state={stepState(1, step1Done)} data-open={expandedStep === 1 ? 'true' : undefined}>
              <button type="button" className="lk-step-head" aria-expanded={expandedStep === 1} onClick={() => toggleStep(1)}>
                <div className="lk-step-lead">
                  <span className="lk-step-num">{step1Done ? '✓' : '1'}</span>
                  <div className="lk-step-text">
                    <h3 className="lk-step-title">安装官方 lark-cli</h3>
                    <p className="lk-step-desc">
                      {step1Done
                        ? `已就绪${status.cli.version ? `（${status.cli.version}）` : ''}，支持飞书与 Lark 多账号并发。`
                        : '在终端安装官方开源命令行 @larksuite/cli。'}
                    </p>
                  </div>
                </div>
                <span className="lk-step-end">
                  <ui.Status tone={step1Done ? 'ok' : 'warn'}>{step1Done ? '已安装' : '未安装'}</ui.Status>
                  <Chevron />
                </span>
              </button>
              {expandedStep === 1 ? (
                <div className="lk-step-body">
                  <CommandBox command={INSTALL_CMD} ui={ui} />
                  <div className="lk-inline-row">
                    <span className="lk-step-desc">
                      {step1Done ? '已在本机检测到命令，可继续下一步。' : '安装完成后点击右侧「重新检测」。'}
                    </span>
                    <ui.Button size="sm" variant={step1Done ? 'outline' : 'primary'} loading={busy} onClick={() => void refresh(true)}>
                      重新检测
                    </ui.Button>
                  </div>
                </div>
              ) : null}
            </li>

            {/* Step 2: Accounts / profiles & event subscription */}
            <li className="lk-step" data-state={stepState(2, step2Done)} data-open={expandedStep === 2 ? 'true' : undefined}>
              <button type="button" className="lk-step-head" aria-expanded={expandedStep === 2} onClick={() => toggleStep(2)}>
                <div className="lk-step-lead">
                  <span className="lk-step-num">{step2Done ? '✓' : '2'}</span>
                  <div className="lk-step-text">
                    <h3 className="lk-step-title">登录机器人账号</h3>
                    <p className="lk-step-desc">
                      {step2Done
                        ? `已有 ${readyAccounts.length} 个机器人账号就绪${multiProfile ? `（共 ${profiles.length} 个档案）` : ''}。`
                        : '扫码新建专属机器人，或登录现有飞书 / Lark 应用并开启长连接。'}
                    </p>
                  </div>
                </div>
                <span className="lk-step-end">
                  <ui.Status tone={step2Done ? 'ok' : step1Done ? 'warn' : 'neutral'}>
                    {step2Done ? `${readyAccounts.length} 个就绪` : step1Done ? '待登录' : '待前一步'}
                  </ui.Status>
                  <Chevron />
                </span>
              </button>
              {expandedStep === 2 ? (
                <div className="lk-step-body">
                  {step1Done ? <div className="lk-rows">{renderAccountItems()}</div> : null}
                  <ol className="lk-checklist">
                    <li>
                      <strong>一步建号（推荐）：</strong>运行下方 <code>config init --new</code>，扫码即可创建机器人并自动配好 <code>{EVENT_KEY}</code> 长连接。
                    </li>
                    <li>
                      如已有机器人，可点下方「打开登录」或运行 <code>{LOGIN_CMD}</code> 完成授权。
                    </li>
                  </ol>
                  <CommandBox command={QUICK_CREATE_CMD} ui={ui} />
                  <div className="lk-inline-row">
                    <span className="lk-step-desc">
                      {elsewhere ? '请在运行 Latch 的 Mac 终端完成登录，再点刷新。' : '授权完成后点刷新即可识别全部档案。'}
                    </span>
                    <div className="lk-actions">
                      <ui.Button
                        size="sm"
                        variant={step2Done ? 'outline' : 'primary'}
                        disabled={preview || !step1Done || elsewhere || !hostInfo.canRun}
                        onClick={() => runGestureAction(latch.plugin.login({ service: SERVICE }))}
                      >
                        {step2Done ? '重新登录' : '打开登录'}
                      </ui.Button>
                      <ui.Button size="sm" variant="ghost" loading={busy} onClick={() => void refresh(true)}>
                        刷新状态
                      </ui.Button>
                    </div>
                  </div>
                  <MultiAccountGuide ui={ui} defaultOpen={multiProfile} />
                </div>
              ) : null}
            </li>

            {/* Step 3: Multi-account × Multi-agent routing rules */}
            <li className="lk-step" data-state={stepState(3, step3Done)} data-open={expandedStep === 3 ? 'true' : undefined}>
              <button type="button" className="lk-step-head" aria-expanded={expandedStep === 3} onClick={() => toggleStep(3)}>
                <div className="lk-step-lead">
                  <span className="lk-step-num">{step3Done ? '✓' : '3'}</span>
                  <div className="lk-step-text">
                    <h3 className="lk-step-title">绑定个人 Agent 路由</h3>
                    <p className="lk-step-desc">
                      {step3Done
                        ? `已配置 ${routes.length} 条路由（${validEnabledRoutes.length} 条生效），消息落入独立话题。`
                        : '把飞书机器人或指定群聊绑定给对应个人 Agent，不打扰主对话。'}
                    </p>
                  </div>
                </div>
                <span className="lk-step-end">
                  <ui.Status tone={step3Done ? 'ok' : 'warn'}>{step3Done ? `${validEnabledRoutes.length} 条已就绪` : '未配置'}</ui.Status>
                  <Chevron />
                </span>
              </button>
              {expandedStep === 3 ? (
                <div className="lk-step-body">
                  {status.agents.length === 0 ? (
                    <ui.Empty
                      title="还没有个人 Agent"
                      description="请先到侧栏「我的 Agent」用模板创建一个（如「研发统筹」），再点右侧刷新。"
                      action={
                        <ui.Button size="sm" variant="outline" loading={busy} onClick={() => void refresh(false)}>
                          刷新列表
                        </ui.Button>
                      }
                    />
                  ) : routes.length === 0 && !draft ? (
                    <>
                      <div className="lk-subhead">
                        <span className="lk-step-desc">选一位个人 Agent 快速建联，或自定义群聊与多账号规则</span>
                        <ui.Button size="xs" variant="outline" disabled={preview || saving} onClick={() => openNewRoute()}>
                          + 自定义路由
                        </ui.Button>
                      </div>
                      <div className="lk-rows">
                        {status.agents.map(agent => {
                          const ok = agent.available && agent.canTrigger
                          const hint = agentBlockHint(agent)
                          return (
                            <div key={agent.id} className="lk-row-item">
                              <div className="lk-row-main">
                                <div className="lk-row-title-line">
                                  <span className="lk-row-title">{agent.name}</span>
                                  {!ok ? <ui.Badge tone="warn">受限</ui.Badge> : null}
                                </div>
                                <span className={hint ? 'lk-row-warn' : 'lk-row-sub'}>
                                  {hint ?? (agent.description || '可直接接收外部消息')}
                                </span>
                              </div>
                              <ui.Button
                                size="sm"
                                variant={ok ? 'primary' : 'outline'}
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
                                绑定
                              </ui.Button>
                            </div>
                          )
                        })}
                      </div>
                    </>
                  ) : (
                    <>
                      {renderRouteEditor()}
                      {routes.length > 0 ? <div className="lk-rows">{renderRouteItems()}</div> : null}
                      {!draft ? (
                        <div className="lk-subhead">
                          <span className="lk-step-desc">
                            支持多账号一对一，或按群聊白名单分流给不同 Agent（最多 {MAX_ROUTES} 条）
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
                    </>
                  )}
                </div>
              ) : null}
            </li>

            {/* Step 4: Master toggle + live verification */}
            <li className="lk-step" data-state={stepState(4, step4Done)} data-open={expandedStep === 4 ? 'true' : undefined}>
              <button type="button" className="lk-step-head" aria-expanded={expandedStep === 4} onClick={() => toggleStep(4)}>
                <div className="lk-step-lead">
                  <span className="lk-step-num">{step4Done ? '✓' : '4'}</span>
                  <div className="lk-step-text">
                    <h3 className="lk-step-title">开启消息接收并自测</h3>
                    <p className="lk-step-desc">
                      {step4Done ? bridgeSummary : '打开总开关建立事件长连接，再发一条本地测试消息验证链路。'}
                    </p>
                  </div>
                </div>
                <span className="lk-step-end">
                  {partialWarning ? (
                    <ui.Status tone="warn">部分待登录</ui.Status>
                  ) : step4Done ? (
                    <ui.Status tone="ok">监听中</ui.Status>
                  ) : !inboundEnabled ? (
                    <ui.Status tone="neutral">未开启</ui.Status>
                  ) : serviceBadge ? (
                    <ui.Status tone={serviceBadge.tone}>{serviceBadge.label}</ui.Status>
                  ) : null}
                  <Chevron />
                </span>
              </button>
              {expandedStep === 4 ? (
                <div className="lk-step-body">
                  <div className="lk-rows">
                    <div className="lk-row-item">
                      <div className="lk-row-main">
                        <span className="lk-row-title">开启消息接收总开关</span>
                        <span className="lk-row-sub">{bridgeSummary}</span>
                      </div>
                      <ui.Switch
                        label="开启消息接收总开关"
                        checked={inboundEnabled}
                        disabled={preview || saving}
                        onChange={checked => void savePatch({ inboundEnabled: checked })}
                      />
                    </div>
                    <div className="lk-row-item">
                      <div className="lk-row-main">
                        <span className="lk-row-title">本地连通自测</span>
                        <span className="lk-row-sub">
                          {status.lastTrigger
                            ? `最近一次：${status.lastTrigger.message}`
                            : '不向真实飞书发信，直接向首条生效路由的目标 Agent 发一条测试话题'}
                        </span>
                      </div>
                      <div className="lk-actions">
                        <ui.Button
                          size="sm"
                          variant="outline"
                          disabled={preview || testingId !== null || !status.triggerSupport || validEnabledRoutes.length === 0}
                          loading={testingId !== null}
                          onClick={() => void sendTest(validEnabledRoutes[0])}
                        >
                          发送测试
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
                    </div>
                  </div>
                </div>
              ) : null}
            </li>
          </ol>
        </div>
      ) : null}

      {testNotice ? <ui.Notice tone="neutral">{testNotice}</ui.Notice> : null}
      {error ? <ui.Notice tone="error">{error}</ui.Notice> : null}
    </div>
  )
}

export default defineApp({ page: Settings })
