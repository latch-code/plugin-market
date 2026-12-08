import assert from 'node:assert/strict'
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { createTestContext } from '@latch-code/plugin-sdk/testing'
import plugin, { type LarkStatusView, type RuntimeAgentBridge, type RuntimeServiceConnection } from '../host/host.ts'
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
    console.log(JSON.stringify({ type: 'im.message.receive_v1', message_id: 'om_ci_01', chat_id: 'oc_ci_group', chat_type: 'group', sender_id: 'ou_alice02', sender_type: 'user', message_type: 'text', content: '@_user_1 主干单测红了', mentions: [{ id: 'ou_bot_b_self', key: '@_user_1', name: 'CI Bot' }] }));
  }
  setTimeout(() => {}, 60000);
}
if (args[0] === 'im' && args[1] === '+messages-reply') {
  const idempIdx = args.indexOf('--idempotency-key');
  const textIdx = args.indexOf('--text');
  const mdIdx = args.indexOf('--markdown');
  const flagVal = textIdx >= 0 ? args[textIdx + 1] : mdIdx >= 0 ? args[mdIdx + 1] : '';
  const body = flagVal === '-' ? fs.readFileSync(0, 'utf8') : flagVal;
  console.log(JSON.stringify({
    ok: true,
    profile,
    hasIdempotencyKey: idempIdx >= 0 && Boolean(args[idempIdx + 1]),
    viaStdin: flagVal === '-',
    replied: args[args.indexOf('--message-id') + 1],
    text: body,
  }));
  process.exit(0);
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

    const triggers: Array<{ requestId: string; agentId: string; threadKey?: string; title?: string; prompt: string }> = []
    const agentsBridge: RuntimeAgentBridge = {
      async list() {
        return [
          { id: AGENT_1, name: '研发统筹', description: '统筹研发', harnessId: 'standard', available: true, canTrigger: true },
          { id: AGENT_2, name: 'CI 值班', description: '排查 CI', harnessId: 'standard', available: true, canTrigger: true },
        ]
      },
      async trigger(input) {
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
      { id: 'r_chief', name: '研发私聊', enabled: true, profile: 'bot-a', agentId: AGENT_1, scope: 'p2p' },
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

      const deadline = Date.now() + 6000
      while (triggers.length < 2 && Date.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100))
      }
      assert.equal(triggers.length, 2)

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
      assert.equal(ciTrigger.prompt.includes('@_user_1'), false)

      const status = (await ctx.call('status')) as LarkStatusView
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

      // Reply passes `--idempotency-key`, pipes text via stdin (`--text -`), and preserves leading `@` literally (no @file read!).
      const replyTool = ctx.tools.find(t => t.name === 'lark_reply_message')!
      const preview = await replyTool.preview?.(
        { message_id: 'om_ci_01', text: '@team 正在定位回归提交', profile: 'bot-b' },
        { sessionId: 'ses_test', workspaceRoot: scratch, signal: new AbortController().signal },
      )
      assert.match(preview?.title ?? '', /档案 bot-b/u)
      const replyResult = await replyTool.execute(
        { message_id: 'om_ci_01', text: '@team 正在定位回归提交', profile: 'bot-b', as: 'bot' },
        { sessionId: 'ses_test', callId: 'call_1', workspaceRoot: scratch, signal: new AbortController().signal },
      )
      const parsedReply = JSON.parse(replyResult.text) as { profile: string; hasIdempotencyKey: boolean; viaStdin: boolean; text: string }
      assert.equal(parsedReply.profile, 'bot-b')
      assert.equal(parsedReply.hasIdempotencyKey, true)
      assert.equal(parsedReply.viaStdin, true)
      assert.equal(parsedReply.text, '@team 正在定位回归提交')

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
