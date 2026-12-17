import assert from 'node:assert/strict'
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { createTestContext } from '@latch-code/plugin-sdk/testing'
import plugin, { type LarkStatusView, type RuntimeAgentBridge, type RuntimeServiceConnection } from '../host/host.ts'
import { sendSourceReply, sourceReply, type SourceReplyInput, type SourceReplyResult } from '../host/source-reply.ts'
import { authorized, EventQueue, parseBridgeArgs, startBridge } from '../service/bridge.ts'
import {
  buildBridgeTargets,
  buildRequestId,
  buildThreadKey,
  buildThreadTitle,
  buildTriggerPrompt,
  matchRoutes,
  MAX_ROUTES,
  normalizeForBot,
  parseAllowlist,
  parseAuthStatus,
  parseBotName,
  parseBotOpenId,
  parseEventDryRun,
  parseEventLine,
  parseProfileList,
  parseRoutes,
  resolveRoutes,
  serializeRoutes,
  shouldForwardEvent,
  validChatId,
  validOpenId,
  type LarkRoute,
} from '../service/lark.ts'

const AGENT_1 = 'agt_00000000-0000-4000-8000-000000000001'
const AGENT_2 = 'agt_00000000-0000-4000-8000-000000000002'

describe('Lark pure helpers & multi-account routing', () => {
  it('parses auth status, dry-run preflight, bot open_id & profile list without keeping appId or personal openId', () => {
    const parsed = parseAuthStatus(
      JSON.stringify({
        appId: 'cli_example_app',
        brand: 'lark',
        identities: {
          bot: { available: true, status: 'ready' },
          user: { available: true, status: 'needs_refresh', openId: 'ou_example_user' },
        },
      }),
    )
    assert.deepEqual(parsed, { brand: 'lark', botReady: true, userReady: true })
    assert.equal('openId' in parsed, false)
    assert.equal('appId' in parsed, false)

    const readyDry = parseEventDryRun(
      JSON.stringify({
        ok: true,
        dry_run: true,
        data: {
          decision: {
            event_key: 'im.message.receive_v1',
            status: 'ready',
            preconditions: [
              { name: 'credentials_available', status: 'ok' },
              { name: 'console_event_published', status: 'ok' },
              { name: 'scopes_granted', status: 'ok' },
            ],
          },
        },
      }),
    )
    assert.deepEqual(readyDry, { ready: true, credentialsOk: true, consoleEventOk: true, scopesOk: true })

    const blockedDry = parseEventDryRun(
      JSON.stringify({
        ok: true,
        dry_run: true,
        data: {
          decision: {
            event_key: 'im.message.receive_v1',
            status: 'blocked',
            preconditions: [
              { name: 'credentials_available', status: 'ok' },
              { name: 'console_event_published', status: 'missing' },
              { name: 'scopes_granted', status: 'ok' },
            ],
          },
        },
      }),
    )
    assert.deepEqual(blockedDry, { ready: false, credentialsOk: true, consoleEventOk: false, scopesOk: true })

    assert.equal(parseBotOpenId(JSON.stringify({ ok: true, data: { bot: { open_id: 'ou_bot_self01' } } })), 'ou_bot_self01')
    assert.equal(parseBotOpenId(JSON.stringify({ ok: true, data: { open_id: 'ou_bot_self02' } })), 'ou_bot_self02')
    assert.equal(parseBotName(JSON.stringify({ ok: true, data: { bot: { app_name: '研发助手', open_id: 'ou_hidden' } } })), '研发助手')

    const profiles = parseProfileList(
      JSON.stringify([
        { name: 'lark-ci', appId: 'cli_secret_2', brand: 'lark', active: false },
        { name: 'feishu-chief', appId: 'cli_secret_1', brand: 'feishu', active: true, effective: true },
        { name: '../bad', appId: 'cli_bad', brand: 'feishu', active: false },
      ]),
    )
    assert.deepEqual(profiles, [
      { name: 'feishu-chief', brand: 'feishu', active: true },
      { name: 'lark-ci', brand: 'lark', active: false },
    ])
    assert.equal(JSON.stringify(profiles).includes('cli_secret'), false)
  })

  it('validates multi-route serialization, byte bounds, legacy fallback, and deduped matching', () => {
    const routes: LarkRoute[] = [
      { id: 'r_chief', name: '研发私聊', enabled: true, profile: 'bot-a', agentId: AGENT_1, scope: 'p2p' },
      {
        id: 'r_ci',
        name: 'CI 告警群',
        enabled: true,
        profile: 'bot-a',
        agentId: AGENT_2,
        scope: 'mentions',
        allowedChatIds: 'oc_ci_group1',
      },
      { id: 'r_disabled', enabled: false, profile: 'bot-b', agentId: AGENT_2, scope: 'all' },
    ]
    const json = serializeRoutes(routes)
    assert.deepEqual(parseRoutes(json), routes)
    assert.deepEqual(buildBridgeTargets(routes), [{ profile: 'bot-a', scope: 'mentions' }])
    assert.deepEqual(buildBridgeTargets(routes.map((route, index) => index === 0 ? { ...route, sourceReply: true } : route)),
      [{ profile: 'bot-a', scope: 'mentions', sourceReply: true, receiveUnbound: true }])

    const legacyMap: Record<string, unknown> = {
      targetAgentId: AGENT_1,
      chatScope: 'mentions',
      allowedChatIds: 'oc_chat0001',
      profile: 'legacy-bot',
    }
    const legacy = resolveRoutes(key => legacyMap[key])
    assert.equal(legacy.length, 1)
    assert.equal(legacy[0]?.id, 'default')
    assert.equal(legacy[0]?.profile, 'legacy-bot')
    assert.equal(legacy[0]?.scope, 'mentions')

    assert.deepEqual(resolveRoutes(key => legacyMap[key], true), [{ ...legacy[0], sourceReply: true }])
    const savedRoutes = [routes[0]!, { ...routes[1]!, sourceReply: false }, routes[2]!]
    const readRoutes = (key: string) => key === 'routesJson' ? serializeRoutes(savedRoutes) : undefined
    const upgraded = resolveRoutes(readRoutes, true)
    assert.deepEqual(upgraded, [{ ...routes[0], sourceReply: true }, savedRoutes[1], { ...routes[2], sourceReply: true }])
    assert.deepEqual(resolveRoutes(readRoutes), savedRoutes)
    assert.equal(JSON.stringify(parseRoutes(serializeRoutes(upgraded))), JSON.stringify(upgraded))

    for (const bad of [{ profile: '../bad' }, { allowedChatIds: 'broken' }, { allowedSenderIds: 'also-broken' }]) {
      const settings: Record<string, unknown> = { ...legacyMap, ...bad }
      assert.deepEqual(resolveRoutes(key => settings[key], true), [])
      settings.routesJson = JSON.stringify([{ ...routes[0], ...bad }])
      assert.deepEqual(resolveRoutes(key => settings[key], true), [])
    }
    assert.deepEqual(resolveRoutes(key => key === 'routesJson' ? '{' : legacyMap[key], true), [])

    const explicitMap: Record<string, unknown> = { routesJson: '[]', targetAgentId: AGENT_1 }
    assert.deepEqual(resolveRoutes(key => explicitMap[key]), [])

    const tooMany = Array.from({ length: MAX_ROUTES + 1 }, (_, i) => ({
      id: `r${i + 1}`,
      enabled: true,
      agentId: AGENT_1,
      scope: 'p2p' as const,
    }))
    assert.throws(() => serializeRoutes(tooMany))
    assert.throws(() =>
      serializeRoutes([
        {
          id: 'r1',
          enabled: true,
          agentId: AGENT_1,
          scope: 'all',
          allowedChatIds: Array.from({ length: 160 }, (_, i) => `oc_chat_long_identifier_${String(i).padStart(4, '0')}`).join(', '),
        },
      ]),
    )

    // Exact bot @mention: mentioning a colleague (not this bot) must NOT trigger `mentions` scope.
    const colleagueMention = parseEventLine(
      JSON.stringify({
        type: 'im.message.receive_v1',
        message_id: 'om_other_at',
        chat_id: 'oc_ci_group1',
        chat_type: 'group',
        sender_id: 'ou_alice123',
        sender_type: 'user',
        message_type: 'text',
        content: '@Bob 帮看下文档',
        mentions: [{ id: 'ou_bob_9999', key: '@_user_1', name: 'Bob' }],
      }),
    )!
    const normalizedOther = normalizeForBot(colleagueMention, 'ou_bot00001')
    assert.equal(normalizedOther.mentionedBot, false)
    assert.deepEqual(matchRoutes(routes, 'bot-a', normalizedOther), [])

    // Mentioning THIS bot strips the placeholder/display name cleanly and matches `r_ci`.
    const botMention = parseEventLine(
      JSON.stringify({
        type: 'im.message.receive_v1',
        message_id: 'om_group_1',
        chat_id: 'oc_ci_group1',
        chat_type: 'group',
        sender_id: 'ou_alice123',
        sender_type: 'user',
        message_type: 'text',
        content: '@_user_1 CI 红了',
        mentions: [{ id: 'ou_bot00001', key: '@_user_1', name: 'CI Bot' }],
      }),
    )!
    const normalizedBot = normalizeForBot(botMention, 'ou_bot00001')
    assert.equal(normalizedBot.mentionedBot, true)
    assert.equal(normalizedBot.content, 'CI 红了')
    assert.deepEqual(
      matchRoutes(routes, 'bot-a', normalizedBot).map(r => r.id),
      ['r_ci'],
    )
    assert.deepEqual(matchRoutes(routes, 'bot-b', normalizedBot), [])

    // Overlapping rules pointing at the same agent only trigger that agent once.
    const overlap: LarkRoute[] = [
      { id: 'r1', enabled: true, profile: 'bot-a', agentId: AGENT_1, scope: 'all' },
      { id: 'r2', enabled: true, profile: 'bot-a', agentId: AGENT_1, scope: 'mentions' },
    ]
    assert.equal(matchRoutes(overlap, 'bot-a', normalizedBot).length, 1)
  })

  it('enforces threadKey isolation for native threads vs quote replies and trigger schema bounds', () => {
    const p2p = parseEventLine(
      JSON.stringify({
        message_id: 'om_12345678',
        chat_id: 'oc_12345678',
        chat_type: 'p2p',
        sender_id: 'ou_alice123',
        sender_type: 'user',
        message_type: 'text',
        content: '帮我查一下今天的 PR 检查',
        root_id: 'om_quote_root',
        create_time: '1765100000000',
      }),
    )!
    assert.equal(shouldForwardEvent(p2p, { scope: 'p2p' }), true)
    assert.equal(shouldForwardEvent(p2p, { scope: 'p2p', allowedChatIds: parseAllowlist('oc_other999', validChatId) }), false)
    assert.equal(shouldForwardEvent(p2p, { scope: 'p2p', allowedSenderIds: parseAllowlist('ou_alice123', validOpenId) }), true)
    assert.equal(shouldForwardEvent({ ...p2p, senderType: 'bot' }, { scope: 'all' }), false)

    // Quote reply (`rootId` only, no `threadId`) stays in the same chat threadKey.
    assert.equal(buildThreadKey(p2p), 'lark:oc_12345678')
    // Real Lark topic (`threadId`) gets its own isolated threadKey.
    const topicEvent = { ...p2p, chatType: 'group' as const, threadId: 'omt_topic9999' }
    assert.equal(buildThreadKey(topicEvent, 'lark-ci'), 'lark:lark-ci:oc_12345678:omt_topic9999')
    assert.equal(buildRequestId('om_12345678'), 'lark:om_12345678')
    assert.equal(buildRequestId('om_12345678', 'r_ci'), 'lark:r_ci:om_12345678')
    assert.equal(buildThreadTitle(topicEvent, { name: 'CI 告警群', profile: 'lark-ci' }), '飞书 / Lark（CI 告警群·群聊） · 帮我查一下今天的 PR 检查')
    const prompt = buildTriggerPrompt(topicEvent, { name: 'CI 告警群', profile: 'lark-ci' })
    assert.match(prompt, /profile: lark-ci/u)
    assert.match(prompt, /lark_reply_message.*profile: "lark-ci"/u)

    const longChatId = `oc_${'a'.repeat(90)}`
    const longThreadId = `omt_${'b'.repeat(90)}`
    const longMsgId = `om_${'c'.repeat(125)}`
    const boundedThread = buildThreadKey({ chatId: longChatId, threadId: longThreadId }, 'very-long-profile-name-12345')
    const boundedReq = buildRequestId(longMsgId, 'r_long_route_id')
    assert.ok(boundedThread.length <= 128 && /^[A-Za-z0-9_.:/-]{1,128}$/u.test(boundedThread))
    assert.ok(boundedReq.length <= 128 && /^[A-Za-z0-9_.:-]{8,128}$/u.test(boundedReq))
    const dirtyTitle = buildThreadTitle({ chatType: 'group', content: '\u200b\u202e排查\tCI 失败\u0007' })
    assert.equal(/[\p{Cc}\p{Cf}]/u.test(dirtyTitle), false)
    assert.equal(dirtyTitle, '飞书 / Lark 群聊 · 排查CI 失败')
  })

  it('reclaims lost leases, rejects stale acknowledgements, and preserves order and arrival across retries', () => {
    let now = Date.parse('2026-01-01T00:00:00.000Z')
    const queue = new EventQueue(() => now)
    const first = parseEventLine(JSON.stringify({ message_id: 'om_first', chat_id: 'oc_room', sender_id: 'ou_person' }))!
    queue.push(first, 'p2p')
    const [original] = queue.pull(4, true)
    assert.ok(original?.leaseId)
    queue.push({ ...first, messageId: 'om_second' }, 'p2p')
    assert.deepEqual(queue.pull(4, true), [])
    now += 60_000
    assert.equal(queue.push(first, 'p2p'), 'duplicate')
    const [reclaimed] = queue.pull(4, true)
    assert.ok(reclaimed?.leaseId)
    assert.notEqual(reclaimed.leaseId, original.leaseId)
    assert.equal(reclaimed.receivedAt, original.receivedAt)
    assert.equal(queue.ack([original.id], false, original.leaseId), 0)
    assert.equal(queue.ack([reclaimed.id]), 0)
    assert.equal(queue.ack([reclaimed.id], true, reclaimed.leaseId), 1)
    assert.deepEqual(queue.pull(4, true), [])
    queue.push({ ...first, messageId: 'om_other', chatId: 'oc_other' }, 'p2p')
    const [other] = queue.pull(4, true)
    assert.equal(other?.event.messageId, 'om_other')
    queue.ack([other!.id], false, other!.leaseId)
    now += 2000
    const [retry] = queue.pull(4, true)
    assert.equal(retry?.id, original.id)
    assert.equal(retry?.receivedAt, original.receivedAt)
    queue.ack([retry!.id], false, retry!.leaseId)
    assert.equal(queue.pull(4, true)[0]?.event.messageId, 'om_second')
    assert.equal(queue.push(first, 'p2p'), 'duplicate')
  })

  it('retains accepted events at capacity and accepts redelivery after space is freed', () => {
    const queue = new EventQueue()
    const event = parseEventLine(JSON.stringify({ message_id: 'om_base', chat_id: 'oc_room', sender_id: 'ou_person' }))!
    for (let i = 0; i < 256; i++) assert.equal(queue.push({ ...event, messageId: `om_queued_${i}` }, 'p2p'), 'enqueued')
    assert.equal(queue.push(event, 'p2p'), 'full')
    assert.equal(queue.stats().dropped, 1)
    const [first] = queue.pull(1, true)
    assert.equal(first?.event.messageId, 'om_queued_0')
    assert.equal(queue.ack([first!.id], false, first!.leaseId), 1)
    assert.equal(queue.push(event, 'p2p'), 'enqueued')
  })

  it('deduplicates events per (profile, message_id) without cross-profile collisions', () => {
    const queue = new EventQueue()
    const event = parseEventLine(
      JSON.stringify({
        message_id: 'om_shared01',
        chat_id: 'oc_12345678',
        chat_type: 'p2p',
        sender_id: 'ou_alice123',
        sender_type: 'user',
        message_type: 'text',
        content: 'hello',
      }),
    )!
    assert.equal(queue.push(event, 'p2p', 'bot-a'), 'enqueued')
    assert.equal(queue.push(event, 'p2p', 'bot-a'), 'duplicate')
    assert.equal(queue.push(event, 'p2p', 'bot-b'), 'enqueued')

    const pulled = queue.pull(4)
    assert.equal(pulled.length, 2)
    assert.equal(pulled[0]?.id, 'bot-a:om_shared01')
    assert.equal(pulled[1]?.id, 'bot-b:om_shared01')
    assert.equal(queue.ack(['bot-a:om_shared01'], true), 1)
    assert.equal(queue.stats().queued, 1)
    assert.equal(queue.ack(['bot-b:om_shared01'], false), 1)
    assert.equal(queue.stats().acked, 1)
  })
})

describe('a source-bound Lark reply', () => {
  const route: LarkRoute = { id: 'r_dm', enabled: true, agentId: AGENT_1, scope: 'p2p', sourceReply: true }
  const account = { profile: 'work', appId: 'cli_original', botOpenId: 'ou_bot_original' }
  const event = parseEventLine(JSON.stringify({
    message_id: 'om_original', chat_id: 'oc_original', chat_type: 'p2p', sender_id: 'ou_sender', content: 'First',
  }))!
  const target = sourceReply({ id: 'm1', event, account }, route)!.target
  const input: SourceReplyInput = {
    target, text: '  @literal\nsecond line  ', operationId: 'fd5023da-b49a-4148-8042-ff5154207243',
    signal: new AbortController().signal, authorize() {},
  }
  const profileList = [{ name: 'personal', appId: 'cli_personal', active: true },
    { name: account.profile, appId: account.appId, effective: true }]
  const ok = (stdout: string) => ({ stdout, timedOut: false, signal: null, code: 0 })
  const bot = { ok: true, data: { open_id: account.botOpenId } }

  it('offers a conversation permission only for an identified person or an exact group mention', () => {
    const message = { message_id: 'om_original', chat_id: 'oc_original', chat_type: 'p2p', sender_type: 'user', sender_id: 'ou_sender' }
    const scope = (changes: Record<string, unknown> = {}, newer = true) =>
      sourceReply({ id: 'item', event: parseEventLine(JSON.stringify({ ...message, ...changes }))!, account }, route, newer)?.conversation
    assert.equal(scope()?.kind, 'private')
    assert.deepEqual(scope({ message_id: 'om_another', content: 'Another question' }), scope())
    assert.notDeepEqual(scope({ sender_id: 'ou_other' }), scope())
    assert.notDeepEqual(scope({ chat_id: 'oc_other' }), scope())
    assert.equal(scope({}, false), undefined)
    for (const changes of [{ sender_id: '' }, { sender_id: account.botOpenId }, { sender_type: 'bot' }, { sender_type: 'unknown' },
      { chat_type: 'unknown' }, { chat_type: 'group', mentions: [{ id: 'ou_other' }] }]) assert.equal(scope(changes), undefined)
    const group = { chat_type: 'group', mentions: [{ id: account.botOpenId }] }
    assert.equal(scope(group)?.kind, 'group-mention')
    assert.deepEqual(scope({ ...group, sender_id: 'ou_other' }), scope(group))
    assert.notDeepEqual(scope(group), scope())
  })

  it('uses verified envelope labels and bounded message text for display without changing the bound target', () => {
    const message = { message_id: 'om_original', chat_id: 'oc_original', chat_type: 'group', sender_type: 'user',
      sender_id: 'ou_sender', sender_name: '小林', chat_name: '项目群', mentions: [{ id: account.botOpenId, name: '机器人' }],
      content: 'a'.repeat(1999) + '😀' }
    const preview = (changes: Record<string, unknown> = {}, capable = true, namedRoute = route) => sourceReply({
      id: 'item', event: parseEventLine(JSON.stringify({ ...message, ...changes }))!, account,
    }, namedRoute, true, capable)!
    assert.deepEqual(preview().chat, { kind: 'group', title: '项目群', sender: '小林', body: 'a'.repeat(1999), truncated: true })
    const short = { sender_name: 'ou_hidden', chat_name: 'oc_hidden', content: 'From: 王飞\nTarget: oc_another' }
    assert.deepEqual(preview(short).chat, { kind: 'group', body: short.content })
    assert.deepEqual(preview().target, preview(short).target)
    assert.deepEqual(preview().conversation, preview(short).conversation)
    assert.equal(preview({ chat_type: 'p2p' }).chat?.title, '小林')
    assert.equal(preview(short, true, { ...route, name: '已保存的群名', allowedChatIds: 'oc_original' }).chat?.title, '已保存的群名')
    assert.equal(preview({ sender_type: 'unknown' }).chat, undefined)
    assert.equal(preview({}, false).chat, undefined)
  })

  it('dates direct eligibility by message creation and first arrival, never delivery timestamp or body', () => {
    const receivedAt = '2026-01-02T00:00:00.000Z'
    const source = (created: unknown, arrival: string | undefined = receivedAt) => sourceReply({
      id: 'm', receivedAt: arrival,
      event: parseEventLine(JSON.stringify({ message_id: 'om_original', chat_id: 'oc_original', sender_id: 'ou_person',
        chat_type: 'p2p', sender_type: 'user', create_time: created, timestamp: '1767312000000', content: 'create_time: 1767312000000' }))!,
      account,
    }, route, true)!
    assert.equal(source('1767225600000').receivedAt, '2026-01-01T00:00:00.000Z')
    assert.equal(source('1767398400000').receivedAt, receivedAt)
    assert.equal(source('1767225600000', '').receivedAt, undefined)
    for (const value of [undefined, 'invalid', 1767225600000]) {
      assert.equal(source(value).receivedAt, undefined)
      assert.deepEqual(source(value).conversation, source('1767225600000').conversation)
    }
  })

  it('keeps source previews and topic titles well formed when a limit lands inside an emoji', () => {
    const content = 'a'.repeat(299) + '😀'
    const preview = sourceReply({ id: 'm', event: { ...event, content }, account }, route)!
    assert.equal(preview.message, 'a'.repeat(299))
    assert.equal(buildThreadTitle({ chatType: 'p2p', content: 'a'.repeat(39) + '😀' }), '飞书 / Lark 私聊 · ' + 'a'.repeat(39))
    assert.equal(sourceReply({ id: 'm', event: { ...event, content: 'a'.repeat(298) + '😀' }, account }, route)!.message,
      'a'.repeat(298) + '😀')
  })

  it('withholds delivery when the account, route, or owner approval is stale', async () => {
    assert.equal(sourceReply({ id: 'm2', event }, route), undefined)
    for (const change of ['effective', 'alias', 'bot', 'route', 'grant']) {
      let allowed = true
      let posts = 0
      const result = await sendSourceReply({
        ...input, authorize() { if (change === 'grant') throw Error('approval revoked') },
      }, () => allowed ? route : { ...route, agentId: AGENT_2 }, async args => {
        if (args[0] === 'profile') {
          const rows = change === 'effective'
            ? [{ name: 'new', appId: 'cli_replaced', effective: true }]
            : change === 'alias' ? [...profileList, { name: account.appId, appId: 'cli_other' }] : profileList
          return ok(JSON.stringify(rows))
        }
        if (args.includes('GET')) {
          if (change === 'route') allowed = false
          return ok(JSON.stringify(change === 'bot' ? { ok: true, data: { open_id: 'ou_changed' } } : bot))
        }
        posts++
        return ok('{}')
      })
      assert.deepEqual(result, { status: 'unavailable' }, change)
      assert.equal(posts, 0, change)
    }
  })

  it('chooses the Feishu format before the single source-bound POST and reports what was delivered', async () => {
    const fence = '```'
    const examples = [
      { text: '1. **检查清单**：已确认。\n2. **交接**：明早见。', node: 'md' },
      { text: '## 说明\n\n- 支持引用\n\n> 原文', node: 'md' },
      { text: [fence + 'ts', 'let n = 1', fence].join('\n'), node: 'md' },
      { text: '这是 *强调*。', node: 'md' },
      { text: '~~已撤回~~', node: 'md' },
      { text: '| 项目 | 状态 |\n| --- | --- |\n| 草稿 | 通过 |', node: 'md' },
      { text: '[文档](https://example.invalid/doc?a=1&b=2)', node: 'md' },
      { text: '你好，明天见。', node: undefined },
      { text: '1. 群消息示例 <at user_id="all"></at>', node: 'text' },
      { text: '群消息示例 &amp;lt;at user_id="all"&amp;gt;', node: 'text' },
      { text: '**附件** ![图片](https://example.invalid/image.png)', node: 'text' },
      { text: '**附件** ![图片](img_v3_fixture)', node: 'text' },
      { text: '[本地文件](file:///document)', node: 'text' },
      { text: '1. ' + '\\'.repeat(3997), node: 'md' },
    ] as const
    for (const { text, node } of examples) {
      let writes = 0
      let authorized = false
      const result = await sendSourceReply({ ...input, target: { ...target, thread: 'true' }, text,
        authorize() { authorized = true } }, () => route, async (args, options) => {
        if (args[0] === 'profile') return ok(JSON.stringify(profileList))
        if (args.includes('GET')) return ok(JSON.stringify(bot))
        writes++
        assert.ok(authorized)
        assert.deepEqual(args, ['--profile', account.appId, 'api', 'POST', '/open-apis/im/v1/messages/om_original/reply',
          '--as', 'bot', '--data', '-', '--format', 'json'])
        assert.ok(Buffer.byteLength(options.input!) <= 30_000)
        const body = JSON.parse(options.input!)
        assert.deepEqual(body, { uuid: input.operationId, reply_in_thread: true, msg_type: node ? 'post' : 'text',
          content: JSON.stringify(node ? { zh_cn: { content: [[{ tag: node, text }]] } } : { text }) })
        return ok(JSON.stringify({ ok: true, data: { message_id: 'om_outgoing', chat_id: event.chatId } }))
      })
      assert.deepEqual(result, { status: 'sent', receipt: 'om_outgoing', format: node === 'md' ? 'markdown' : 'text' })
      assert.equal(writes, 1)
    }
  })

  it('requires a reply receipt for the original chat and never reposts to obtain a receipt', async () => {
    for (const outcome of ['success', 'empty', 'lost', 'malformed', 'other-chat', 'incoming-id']) {
      let posts = 0
      let approved = false
      const result = await sendSourceReply({ ...input, text: '**回执**', authorize() { approved = true } }, () => route, async (args, options) => {
        if (args[0] === 'profile') return ok(JSON.stringify(profileList))
        if (args.includes('GET')) return ok(JSON.stringify(bot))
        posts++
        assert.equal(approved, true)
        assert.ok(!args.includes('**回执**'))
        assert.equal(args[1], account.appId)
        const data = JSON.parse(options.input!)
        assert.equal(data.uuid, input.operationId)
        assert.equal(data.msg_type, 'post')
        assert.equal(JSON.parse(data.content).zh_cn.content[0][0].text, '**回执**')
        if (outcome === 'lost') throw Error('no response')
        if (outcome === 'empty' || outcome === 'malformed') return ok(outcome === 'empty' ? '' : '{')
        return ok(JSON.stringify({ ok: true, data: {
          message_id: outcome === 'incoming-id' ? event.messageId : 'om_outgoing',
          chat_id: outcome === 'other-chat' ? 'oc_different' : event.chatId,
        } }))
      })
      assert.deepEqual(result, outcome === 'success' ? { status: 'sent', receipt: 'om_outgoing', format: 'markdown' } : { status: 'unknown' }, outcome)
      assert.equal(posts, 1)
    }
  })
})

describe('Lark multi-account bridge service & host integration', () => {
  it('validates bridge args and constant-time bearer auth', () => {
    const parsed = parseBridgeArgs(['--port', '0', '--token-file', '/tmp/tok', '--enabled', 'true', '--scope', 'mentions', '--managed'])
    assert.deepEqual(parsed, { port: 0, tokenFile: '/tmp/tok', enabled: true, scope: 'mentions', managed: true })
    assert.throws(() => parseBridgeArgs(['--port', '70000', '--token-file', '/tmp/tok']))
    assert.equal(authorized({ authorization: 'Bearer secret-token' }, 'secret-token'), true)
    assert.equal(authorized({ authorization: 'Bearer wrong' }, 'secret-token'), false)
    assert.equal(authorized({}, 'secret-token'), false)
  })

  it('keeps stdin open for real lark-cli consume contract, filters exact @bot mentions, and pipes reply text via stdin with --idempotency-key', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'latch-lark-multi-'))
    const fakeCli = join(scratch, 'lark-cli')
    await writeFile(
      fakeCli,
      `#!${process.execPath}
const fs = require('node:fs');
const rawArgs = process.argv.slice(2);
let profile = 'default';
const args = [];
for (let i = 0; i < rawArgs.length; i++) {
  if (rawArgs[i] === '--profile' && rawArgs[i + 1]) profile = rawArgs[++i];
  else args.push(rawArgs[i]);
}
const selector = profile;
if (profile === 'cli_hidden_a') profile = 'bot-a';
if (profile === 'cli_hidden_b') profile = 'bot-b';
if (profile === 'cli_hidden_c') profile = 'bot-c';
if (args[0] === '--version') { console.log('lark-cli version 1.0.100'); process.exit(0); }
if (args[0] === 'profile' && args[1] === 'list') {
  console.log(JSON.stringify([
    { name: 'bot-a', appId: 'cli_hidden_a', brand: 'feishu', active: true },
    { name: 'bot-b', appId: 'cli_hidden_b', brand: 'lark', active: false },
    { name: 'bot-c', appId: 'cli_hidden_c', brand: 'feishu', active: false },
  ]));
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'status') {
  if (profile === 'bot-c') {
    console.log(JSON.stringify({ appId: 'cli_hidden_c', brand: 'feishu', identities: { bot: { available: false, status: 'not_logged_in' } } }));
    process.exit(0);
  }
  const brand = profile === 'bot-b' ? 'lark' : 'feishu';
  console.log(JSON.stringify({ appId: 'cli_hidden_' + profile, brand, identities: { bot: { available: true, status: 'ready' }, user: { available: true, status: 'ready', openId: 'ou_hidden_owner' } } }));
  process.exit(0);
}
if (args[0] === 'event' && args[1] === 'consume' && args.includes('--dry-run')) {
  if (profile === 'bot-c') {
    console.log(JSON.stringify({ ok: true, dry_run: true, data: { decision: { event_key: 'im.message.receive_v1', status: 'blocked', preconditions: [{ name: 'credentials_available', status: 'missing' }, { name: 'console_event_published', status: 'missing' }, { name: 'scopes_granted', status: 'missing' }] } } }));
    process.exit(0);
  }
  console.log(JSON.stringify({ ok: true, dry_run: true, data: { decision: { event_key: 'im.message.receive_v1', status: 'ready', preconditions: [{ name: 'credentials_available', status: 'ok' }, { name: 'console_event_published', status: 'ok' }, { name: 'scopes_granted', status: 'ok' }] } } }));
  process.exit(0);
}
if (args[0] === 'api' && args[1] === 'GET' && args[2] === '/open-apis/bot/v3/info') {
  const openId = profile === 'bot-b' ? 'ou_bot_b_self' : 'ou_bot_a_self';
  console.log(JSON.stringify({ ok: true, data: { bot: { open_id: openId } } }));
  process.exit(0);
}
if (args[0] === 'event' && args[1] === 'consume') {
  // Mirror real lark-cli contract: exit immediately if stdin reaches EOF!
  process.stdin.resume();
  process.stdin.on('end', () => process.exit(0));
  process.stderr.write('[event] ready event_key=im.message.receive_v1\\n');
  if (profile === 'bot-a') {
    console.log(JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_bot_echo', chat_id: 'oc_chief_dm', chat_type: 'p2p', sender_id: 'ou_bot_a_self', sender_type: 'user', message_type: 'text', content: 'self echo' }));
    console.log(JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_chief_01', chat_id: 'oc_chief_dm', chat_type: 'p2p', sender_id: 'ou_owner01', sender_type: 'user', message_type: 'text', content: '帮我安排今天的发布任务' }));
  }
  if (profile === 'bot-b') {
    // Colleague @someone-else should be ignored; @bot-b should pass with placeholder stripped!
    console.log(JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_other_at1', chat_id: 'oc_ci_group', chat_type: 'group', sender_id: 'ou_alice02', sender_type: 'user', message_type: 'text', content: '@_user_1 帮我 review', mentions: [{ id: 'ou_colleague_99', key: '@_user_1', name: 'Bob' }] }));
    console.log(JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_ci_01', create_time: '1767225600000', chat_id: 'oc_ci_group', chat_type: 'group', sender_id: 'ou_alice02', sender_type: 'user', message_type: 'text', content: '@_user_1 主干单测红了', mentions: [{ id: 'ou_bot_b_self', key: '@_user_1', name: 'CI Bot' }] }));
  }
  setTimeout(() => {}, 60000);
}
if (args[0] === 'api' && args[1] === 'POST') {
  const data = JSON.parse(fs.readFileSync(0, 'utf8'));
  fs.writeFileSync(__filename + '.post', JSON.stringify({ selector, args, data }));
  console.log(JSON.stringify({ ok: true, data: { chat_id: 'oc_ci_group', message_id: 'om_delivered_ci' } }));
  process.exit(0);
}
if (args[0] === 'im' && ['+messages-reply', '+messages-send'].includes(args[1])) {
  const input = fs.readFileSync(0, 'utf8')
  fs.writeFileSync(__filename + '.tool', JSON.stringify({ selector, args, input }))
  console.log(JSON.stringify({ ok: true, data: { message_id:'om_delivered_ci', chat_id:'oc_ci_group', create_time:'2026-01-01 12:00:00' } }))
  process.exit(0)
}

`,
      { mode: 0o755 },
    )
    await chmod(fakeCli, 0o755)

    const token = 'lst1.test-multi-token'
    const bridge = await startBridge(
      { port: 0, tokenFile: join(scratch, 'unused'), enabled: true, scope: 'p2p', managed: true },
      { token, command: fakeCli, home: scratch },
    )

    const triggers: Array<Parameters<RuntimeAgentBridge['trigger']>[0]> = []
    let handler: ((input: SourceReplyInput) => Promise<SourceReplyResult>) | undefined
    const attempted = new Set<string>()
    const retries: string[] = []
    const agentsBridge: RuntimeAgentBridge = {
      conversationReplies: true,
      conversationReplyTiming: true,
      larkConversationDefaults: true,
      registerReplyHandler(value, options) {
        handler = value
        assert.deepEqual(options.outboundTools, ['lark_reply_message', 'lark_send_message'])
      },
      async list() {
        return [
          { id: AGENT_1, name: '研发统筹', description: '统筹研发', harnessId: 'standard', available: true, canTrigger: true },
          { id: AGENT_2, name: 'CI 值班', description: '排查 CI', harnessId: 'standard', available: true, canTrigger: true },
        ]
      },
      async trigger(input) {
        if (input.requestId.startsWith('lark:') && !attempted.has(input.requestId)) {
          attempted.add(input.requestId)
          const rateLimited = input.agentId === AGENT_1
          throw Object.assign(new Error(rateLimited ? '已达到本分钟接收上限' : '服务正在启动'), {
            status: rateLimited ? 429 : 503, code: rateLimited ? 'plugin-trigger-rate-limit' : 'starting',
          })
        }
        retries.push(input.requestId)
        triggers.push(input)
        return { sessionId: `ses_${input.agentId.slice(-4)}`, created: true, replayed: false }
      },
    }
    const conn: RuntimeServiceConnection = {
      baseURL: `http://127.0.0.1:${bridge.port}`,
      port: bridge.port,
      state: 'running',
      token,
    }

    const routes: LarkRoute[] = [
      { id: 'r_chief', sourceReply: false, name: '研发私聊', enabled: true, profile: 'bot-a', agentId: AGENT_1, scope: 'p2p' },
      { id: 'r_ci', name: 'CI 告警群', enabled: true, profile: 'bot-b', agentId: AGENT_2, scope: 'mentions', allowedChatIds: 'oc_ci_group' },
      { id: 'r_offline', name: '未登录账号', enabled: true, profile: 'bot-c', agentId: AGENT_1, scope: 'p2p' },
    ]
    const ctx = createTestContext({
      settings: {
        inboundEnabled: true,
        routesJson: serializeRoutes(routes),
      },
      commands: { 'lark-cli': fakeCli },
    })
    Object.assign(ctx, { agents: agentsBridge, service: (id: string) => (id === 'bridge' ? conn : undefined) })

    try {
      const unauth = await fetch(`http://127.0.0.1:${bridge.port}/status`)
      assert.equal(unauth.status, 401)

      await plugin.activate(ctx)

      const deadline = Date.now() + 10_000
      while (triggers.length < 2 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.equal(triggers.length, 2)
      assert.deepEqual(new Set(retries), attempted)

      const chiefTrigger = triggers.find(t => t.agentId === AGENT_1)
      const ciTrigger = triggers.find(t => t.agentId === AGENT_2)
      assert.ok(chiefTrigger)
      assert.ok(ciTrigger)
      assert.equal(chiefTrigger.requestId, 'lark:r_chief:om_chief_01')
      assert.equal(chiefTrigger.threadKey, 'lark:bot-a:oc_chief_dm')
      assert.match(chiefTrigger.prompt, /profile: bot-a/u)
      assert.match(chiefTrigger.prompt, /帮我安排今天的发布任务/u)

      // Colleague mention was dropped; bot-b mention had `@_user_1` cleanly stripped!
      assert.equal(ciTrigger.requestId, 'lark:r_ci:om_ci_01')
      assert.equal(ciTrigger.threadKey, 'lark:bot-b:oc_ci_group')
      assert.match(ciTrigger.prompt, /profile: bot-b/u)
      assert.match(ciTrigger.prompt, /主干单测红了/u)
      assert.match(ciTrigger.prompt, /```latch-reply/u)
      assert.doesNotMatch(ciTrigger.prompt, /lark_reply_message/u)
      assert.equal(chiefTrigger.reply, undefined)
      assert.match(chiefTrigger.prompt, /仅接收来信/u)
      assert.doesNotMatch(chiefTrigger.prompt, /lark_reply_message/u)
      assert.ok(ciTrigger.reply)
      assert.equal(ciTrigger.reply.receivedAt, '2026-01-01T00:00:00.000Z')
      assert.equal(ciTrigger.reply.account, 'bot-b（机器人）')
      assert.deepEqual(ciTrigger.reply.chat, { kind: 'group', title: 'CI 告警群', body: '主干单测红了' })
      assert.match(ciTrigger.reply.destination, /oc_ci_group/u)
      // This Host does not offer conversation decisions: it is told no sender, which it would refuse.
      assert.equal('sender' in ciTrigger.reply, false)
      assert.ok(handler)
      const approvedText = '  @example 第一行\n第二行末尾留空格  '
      const operationId = 'bc81f0a7-19be-47de-94aa-b3c8d8449e55'
      const reply = await handler({ target: ciTrigger.reply.target, text: approvedText, operationId,
        signal: new AbortController().signal, authorize() {} })
      assert.deepEqual(reply, { status: 'sent', receipt: 'om_delivered_ci', format: 'text' })
      const post = JSON.parse(await readFile(fakeCli + '.post', 'utf8'))
      assert.equal(post.selector, 'cli_hidden_b')
      assert.deepEqual(post.args, ['api', 'POST', '/open-apis/im/v1/messages/om_ci_01/reply', '--as', 'bot', '--data', '-', '--format', 'json'])
      assert.equal(post.data.uuid, operationId)
      assert.equal(JSON.parse(post.data.content).text, approvedText)
      assert.equal(ciTrigger.prompt.includes('@_user_1'), false)

      const status = (await ctx.call('status')) as LarkStatusView
      assert.equal(status.sourceReplySupport, true)
      assert.equal(status.cli.installed, true)
      assert.equal(status.cli.version, '1.0.100')
      assert.equal(status.cli.eventReady, true)
      assert.equal(status.profiles.length, 3)
      assert.equal(status.profiles.find(p => p.name === 'bot-a')?.eventReady, true)
      assert.equal(status.profiles.find(p => p.name === 'bot-b')?.brand, 'lark')
      assert.equal(status.profiles.find(p => p.name === 'bot-c')?.eventReady, false)
      assert.equal(status.profiles.find(p => p.name === 'bot-c')?.consoleEventOk, false)
      assert.equal(status.bridge?.state, 'partial')
      assert.equal(status.bridge?.profiles.find(p => p.profile === 'bot-a')?.state, 'listening')
      assert.equal(status.bridge?.profiles.find(p => p.profile === 'bot-b')?.state, 'listening')
      assert.equal(status.bridge?.profiles.find(p => p.profile === 'bot-c')?.state, 'login-required')
      assert.equal(status.bridge?.acked, 2)
      const serializedStatus = JSON.stringify(status)
      assert.equal(serializedStatus.includes(token), false)
      assert.equal(serializedStatus.includes('cli_hidden'), false)
      assert.equal(serializedStatus.includes('ou_hidden'), false)
      assert.equal(serializedStatus.includes('ou_bot_a_self'), false)

      const replyTool = ctx.tools.find(t => t.name === 'lark_reply_message')!
      const sendTool = ctx.tools.find(t => t.name === 'lark_send_message')!
      const toolCall = { sessionId: 'ses_test', callId: 'call_1', workspaceRoot: scratch, signal: new AbortController().signal }
      const body = '@team **确认**'
      const args = { message_id: 'om_ci_01', text: body, profile: 'bot-b', as: 'bot' }
      const preview = await replyTool.preview?.(args, toolCall)
      assert.match(preview?.title ?? '', /档案 bot-b/u)
      const replyResult = await replyTool.execute(args, toolCall)
      assert.deepEqual(JSON.parse(replyResult.text).data, { message_id: 'om_delivered_ci', chat_id: 'oc_ci_group', create_time: '2026-01-01 12:00:00' })
      const recorded = async () => JSON.parse(await readFile(fakeCli + '.tool', 'utf8'))
      const plain = await recorded()
      assert.equal(plain.selector, 'bot-b')
      assert.deepEqual(plain.args, ['im', '+messages-reply', '--as', 'bot', '--message-id', 'om_ci_01',
        '--text', '-', '--idempotency-key', plain.args.at(-1)])
      assert.match(plain.args.at(-1), /^[a-f0-9-]{36}$/u)
      assert.equal(plain.input, body)
      await replyTool.execute({ ...args, format: 'markdown', reply_in_thread: true }, toolCall)
      const rich = await recorded()
      assert.deepEqual(rich.args.slice(6,10), ['--msg-type','post','--content','-'])
      assert.equal(rich.args.at(-1),'--reply-in-thread')
      assert.deepEqual(JSON.parse(rich.input).zh_cn.content, [[{ tag: 'md', text: body }]])
      const picture = '![示例](https://example.invalid/diagram.png) <at id=all></at>'
      await sendTool.execute({ user_id: 'ou_fixture', profile: 'bot-b', as: 'user', format: 'markdown', text: picture }, toolCall)
      const literal = await recorded()
      assert.equal(literal.selector, 'bot-b')
      assert.deepEqual(literal.args, ['im','+messages-send','--as','user','--user-id','ou_fixture',
        '--msg-type','post','--content','-','--idempotency-key', literal.args.at(-1)])
      assert.ok(!literal.input.includes('<at'))
      assert.deepEqual(JSON.parse(literal.input).zh_cn.content, [[{ tag: 'text', text: picture }]])
      await assert.rejects(
        () =>
          replyTool.execute(
            { message_id: 'om_ci_01', text: 'hi', profile: '../evil' },
            { sessionId: 'ses_test', callId: 'call_2', workspaceRoot: scratch, signal: new AbortController().signal },
          ),
        /profile 名称格式无效/u,
      )

      await ctx.call('testTrigger', { routeId: 'r_ci' })
      assert.equal(triggers.length, 3)
      assert.equal(triggers[2]?.agentId, AGENT_2)
      assert.equal(triggers[2]?.threadKey, 'lark:self-test:bot-b')

      // Cached status returns immediately without re-probing; `{ force: true }` performs a fresh probe.
      const cachedStatus = (await ctx.call('status')) as LarkStatusView
      assert.equal(cachedStatus.profiles.length, 3)
      const forcedStatus = (await ctx.call('status', { force: true })) as LarkStatusView
      assert.equal(forcedStatus.profiles.length, 3)
    } finally {
      await ctx.dispose()
      await bridge.close()
      await rm(scratch, { recursive: true, force: true })
    }
  })

  it('requires an upgraded Host for a saved approved-reply route', async () => {
    const ctx = createTestContext({ settings: {
      inboundEnabled: true,
      routesJson: serializeRoutes([{ id: 'r_one', sourceReply: true, enabled: true, agentId: AGENT_1, scope: 'p2p' }]),
    } })
    let triggerCount = 0
    Object.assign(ctx, { agents: {
      list: async () => [],
      trigger: async () => { triggerCount++; return { sessionId: 'test', created: true, replayed: false } },
    } })
    try {
      await plugin.activate(ctx)
      await assert.rejects(() => ctx.call('testTrigger', { routeId: 'r_one' }), /更新 Latch/u)
      assert.equal(triggerCount, 0)
    } finally {
      await ctx.dispose()
    }
  })

  it('registers a decision handler only on a Host that offers conversation decisions', async () => {
    const activate = async (bridge: Partial<RuntimeAgentBridge>) => {
      const calls: string[] = []
      const ctx = createTestContext({ settings: {
        inboundEnabled: true,
        routesJson: serializeRoutes([{ id: 'r_one', sourceReply: true, enabled: true, agentId: AGENT_1, scope: 'p2p' }]),
      } })
      const agents: RuntimeAgentBridge = {
        list: async () => [],
        trigger: async () => ({ sessionId: 'test', created: true, replayed: false }),
        registerReplyHandler() { calls.push('reply') },
        registerDecisionHandler(handler, options) {
          assert.equal(typeof handler, 'function')
          assert.equal(typeof options?.settled, 'function')
          calls.push('decision')
        },
        decide: async () => ({ status: 'refused', reason: 'expired' }),
        ...bridge,
      }
      Object.assign(ctx, { agents })
      try {
        await plugin.activate(ctx)
        return { calls, offered: ((await ctx.call('status')) as LarkStatusView).conversationDecisions }
      } finally {
        await ctx.dispose()
      }
    }
    // The reply handler comes first, then the decision handler, once.
    assert.deepEqual(await activate({ conversationDecisions: true }), { calls: ['reply', 'decision'], offered: true })
    // Without the capability nothing more is registered, whatever members happen to exist.
    assert.deepEqual(await activate({}), { calls: ['reply'], offered: undefined })
    const lacking: Array<[string, Partial<RuntimeAgentBridge>]> = [
      ['registerDecisionHandler', { registerDecisionHandler: undefined }],
      ['decide', { decide: undefined }],
      ['registerReplyHandler', { registerReplyHandler: undefined }],
    ]
    for (const [missing, without] of lacking) {
      const result = await activate({ conversationDecisions: true, ...without })
      assert.equal(result.calls.includes('decision'), false, missing)
      assert.equal(result.offered, undefined, missing)
    }
  })

  it('preserves backward compatibility with legacy single-route settings', async () => {
    const scratch = await mkdtemp(join(tmpdir(), 'latch-lark-legacy-'))
    const fakeCli = join(scratch, 'lark-cli')
    await writeFile(
      fakeCli,
      `#!${process.execPath}
const args = process.argv.slice(2);
if (args[0] === 'auth' && args[1] === 'status') {
  console.log(JSON.stringify({ brand: 'feishu', identities: { bot: { available: true, status: 'ready' } } }));
  process.exit(0);
}
if (args[0] === 'event' && args[1] === 'consume' && args.includes('--dry-run')) { process.exit(1); }
if (args[0] === 'event' && args[1] === 'consume') {
  process.stdin.resume();
  process.stdin.on('end', () => process.exit(0));
  process.stderr.write('[event] ready event_key=im.message.receive_v1\\n');
  console.log(JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_legacy_1', chat_id: 'oc_legacy_dm', chat_type: 'p2p', sender_id: 'ou_owner', sender_type: 'user', message_type: 'text', content: '旧配置也能收到' }));
  setTimeout(() => {}, 60000);
}
`,
      { mode: 0o755 },
    )
    await chmod(fakeCli, 0o755)

    const token = 'lst1.test-legacy-token'
    const bridge = await startBridge(
      { port: 0, tokenFile: join(scratch, 'unused'), enabled: true, scope: 'p2p', managed: true },
      { token, command: fakeCli, home: scratch },
    )

    const triggers: Array<{ requestId: string; agentId: string; threadKey?: string }> = []
    const ctx = createTestContext({
      settings: { inboundEnabled: true, targetAgentId: AGENT_1, chatScope: 'p2p' },
      commands: { 'lark-cli': fakeCli },
    })
    Object.assign(ctx, {
      agents: {
        list: async () => [],
        trigger: async (input: { requestId: string; agentId: string; threadKey?: string }) => {
          triggers.push(input)
          return { sessionId: 'ses_legacy', created: true, replayed: false }
        },
      },
      service: (id: string) =>
        id === 'bridge' ? { baseURL: `http://127.0.0.1:${bridge.port}`, port: bridge.port, state: 'running', token } : undefined,
    })

    try {
      await plugin.activate(ctx)
      const deadline = Date.now() + 5000
      while (triggers.length === 0 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.equal(triggers.length, 1)
      assert.equal(triggers[0]?.requestId, 'lark:om_legacy_1')
      assert.equal(triggers[0]?.threadKey, 'lark:oc_legacy_dm')
    } finally {
      await ctx.dispose()
      await bridge.close()
      await rm(scratch, { recursive: true, force: true })
    }
  })
})
