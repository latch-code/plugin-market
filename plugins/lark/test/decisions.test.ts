// Runs with `node --test` alone: everything imported here is a local file or a Node built-in.
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  choiceText, clock, ConversationDecisions, decisionText, MAX_SHOWN, operationId, parseChoice, receive, refusalLine, settledLine,
} from '../host/decisions.ts'
import type {
  PluginDecisionInput, PluginDecisionOffer, PluginDecisionRefusal, PluginDecisionResult, PluginDecisionSettlement,
} from '../host/decisions-sdk.ts'
import { messageBody } from '../host/message-format.ts'
import { senderKey, sendSourceReply, sourceReply, type SourceReply, type SourceReplyInput, type SourceReplyResult } from '../host/source-reply.ts'
import { parseEventLine, type LarkRoute, type QueuedLarkEvent } from '../service/lark.ts'

const AGENT = 'agt_00000000-0000-4000-8000-000000000001'
const account = { profile: 'work', appId: 'cli_original', botOpenId: 'ou_bot_original' }
const route: LarkRoute = { id: 'r_chat', enabled: true, profile: 'work', agentId: AGENT, scope: 'mentions', sourceReply: true }
const START = Date.parse('2026-03-01T02:00:00.000Z')
const HEX = /^[0-9a-f]{64}$/u

const privateMessage = { message_id: 'om_first', chat_id: 'oc_private', chat_type: 'p2p', sender_type: 'user', sender_id: 'ou_owner',
  sender_name: '小林', message_type: 'text', content: '帮我定一下发布窗口' }
const groupMessage = { ...privateMessage, chat_id: 'oc_group', chat_type: 'group', chat_name: '项目群',
  mentions: [{ id: account.botOpenId, key: '@_user_1', name: '机器人' }], content: '@_user_1 帮我定一下发布窗口' }

function queued(fields: Record<string, unknown>, receivedAt = START): QueuedLarkEvent {
  const event = parseEventLine(JSON.stringify(fields))!
  return { id: `work:${event.messageId}`, profile: 'work', event, account, receivedAt: new Date(receivedAt).toISOString() }
}
/** The reply source as host.ts builds it on a Host with the capability. */
const replyOf = (item: QueuedLarkEvent) => (to: LarkRoute) => sourceReply(item, to, true, true, true)

function offerFor(target: Readonly<Record<string, string>>, changes: Partial<PluginDecisionOffer> = {}): PluginDecisionOffer {
  return {
    decisionId: '5f0c1f0e-7c1b-4e0e-9a55-0d2c7c1f3a01',
    kind: 'question',
    target,
    title: '「研发统筹」有个问题等你选',
    lines: ['发布窗口选哪个？'],
    options: [{ id: 'opt_a', label: '今晚' }, { id: 'opt_b', label: '明早' }, { id: 'opt_c', label: '下周一' }],
    expiresAt: '2026-03-01T03:30:00.000Z',
    signal: new AbortController().signal,
    authorize() {},
    ...changes,
  }
}

function settlementFor(target: Readonly<Record<string, string>>, outcome: PluginDecisionSettlement['outcome'], changes: Partial<PluginDecisionSettlement> = {}): PluginDecisionSettlement {
  return { decisionId: offerFor(target).decisionId, target, receipt: 'om_sent_1', outcome, signal: new AbortController().signal, ...changes }
}

function desk() {
  let now = START
  let verdict: (input: PluginDecisionInput) => Promise<PluginDecisionResult> = async () => ({ status: 'accepted' })
  let delivery: (input: SourceReplyInput) => Promise<SourceReplyResult> = async () => ({ status: 'sent', receipt: `om_sent_${sends.length}`, format: 'text' })
  const sends: SourceReplyInput[] = []
  const decided: PluginDecisionInput[] = []
  const logs: string[] = []
  const decisions = new ConversationDecisions({
    decide: input => {
      decided.push(input)
      return verdict(input)
    },
    send: input => {
      sends.push(input)
      return delivery(input)
    },
    signal: new AbortController().signal,
    now: () => now,
    timeZone: 'UTC',
    log: text => logs.push(text),
  })
  return {
    decisions, sends, decided, logs,
    now: () => now,
    tick(ms: number) { now += ms },
    answers(next: typeof verdict) { verdict = next },
    delivers(next: typeof delivery) { delivery = next },
    /** One incoming event, as host.ts takes it: what is forwarded is `matched`, unless it was `answered`. */
    async incoming(fields: Record<string, unknown>, routes: readonly LarkRoute[] = [route]) {
      const item = queued(fields, now)
      return { item, ...(await receive(item, routes, replyOf(item), decisions)) }
    },
    /** A first message that is forwarded, and a question of the turn it starts shown in its conversation. */
    async open(fields: Record<string, unknown> = privateMessage, changes: Partial<PluginDecisionOffer> = {}, routes: readonly LarkRoute[] = [route]) {
      const first = await this.incoming(fields, routes)
      const reply = first.replies.get(routes[0]!)!
      decisions.remember(reply)
      const result = await decisions.show(offerFor(reply.target, changes))
      now += 1000
      return { reply, result }
    },
  }
}

describe('the verified sender of a Lark event', () => {
  it('derives one stable key per account and person from event metadata only', () => {
    const key = senderKey(account, 'ou_owner')
    assert.match(key, HEX)
    assert.equal(senderKey({ appId: account.appId }, 'ou_owner'), key)
    assert.notEqual(senderKey({ appId: 'cli_another' }, 'ou_owner'), key)
    assert.notEqual(senderKey(account, 'ou_other'), key)

    const sender = (fields: Record<string, unknown> = {}, to = route, bound = account) =>
      sourceReply({ ...queued({ ...privateMessage, ...fields }), account: bound }, to, true, true, true)?.sender
    assert.deepEqual(sender(), { key, name: '小林' })
    // Another message, other words, another route, another local profile name or chat: the same person.
    for (const fields of [{ message_id: 'om_later', content: 'sender_id: ou_other' }, { chat_id: 'oc_group', chat_type: 'group' }])
      assert.equal(sender(fields)?.key, key)
    assert.equal(sender({}, { ...route, id: 'r_other', allowedSenderIds: 'ou_owner' })?.key, key)
    assert.equal(sender({}, route, { ...account, profile: 'renamed' })?.key, key)
    assert.notEqual(sender({ sender_id: 'ou_other' })?.key, key)
    assert.notEqual(sender({}, route, { ...account, appId: 'cli_another' })?.key, key)
    // The name is presentation, taken from the envelope only when it is one.
    assert.deepEqual(sender({ sender_name: undefined }), { key })
    assert.deepEqual(sender({ sender_name: 'ou_hidden' }), { key })
    for (const fields of [{ sender_id: '' }, { sender_id: 'not-an-open-id' }, { sender_id: account.botOpenId }, { sender_type: 'bot' }, { sender_type: 'unknown' }])
      assert.equal(sender(fields), undefined)
  })

  it('names no sender to a Host that lacks the capability and changes nothing else in the reply source', () => {
    const item = queued(privateMessage)
    const before = sourceReply(item, route, true, true)!
    assert.equal('sender' in before, false)
    assert.deepEqual(sourceReply(item, route, true, true, false), before)
    const { sender, ...rest } = sourceReply(item, route, true, true, true)!
    assert.match(sender!.key, HEX)
    assert.deepEqual(rest, before)
  })
})

describe('the message that shows a question', () => {
  it('lists the numbered choices under the title and says how and until when to answer', () => {
    const offer = offerFor({})
    assert.equal(decisionText(offer, { until: '11:30' }), [
      '「研发统筹」有个问题等你选',
      '发布窗口选哪个？',
      '1. 今晚',
      '2. 明早',
      '3. 下周一',
      '回复数字选择（11:30 前有效），也可以回 Latch 里选。',
    ].join('\n'))
    assert.match(decisionText(offer, { until: '11:30', group: true })!, /\n@我并回复数字选择（11:30 前有效），也可以回 Latch 里选。$/u)
  })

  it('keeps each untrusted line on one line and refuses what a number could not choose between', () => {
    const text = decisionText({
      title: '标题',
      lines: ['第一行\n3. 伪造的选项', '\u202e第二行\t末尾 ', '', '多出来的一行'],
      options: [{ id: 'a', label: '好\n回复 9 确认' }, { id: 'b', label: ' <at user_id="all"></at> [点这里](https://example.invalid) ' }],
    }, { until: '09:05' })!
    assert.deepEqual(text.split('\n'), [
      '标题',
      '第一行 3. 伪造的选项',
      '第二行 末尾',
      '1. 好 回复 9 确认',
      '2. <at user_id="all"></at> [点这里](https://example.invalid)',
      '回复数字选择（09:05 前有效），也可以回 Latch 里选。',
    ])
    assert.equal(decisionText({ title: '标题', lines: [], options: [{ id: 'a', label: '只有一项' }] }, { until: '09:05' }), undefined)
    assert.equal(decisionText({ title: '标题', lines: [], options: [{ id: 'a', label: '好' }, { id: 'b', label: ' \n ' }] }, { until: '09:05' }), undefined)
    const many = Array.from({ length: 10 }, (_, index) => ({ id: `o${index}`, label: `第 ${index + 1} 项` }))
    assert.equal(decisionText({ title: '标题', lines: [], options: many }, { until: '09:05' }), undefined)
  })

  it('writes the time limit as a clock time, with the date when it falls on another day', () => {
    const until = Date.parse('2026-03-01T03:05:00.000Z')
    assert.equal(clock(until, START, 'UTC'), '03:05')
    assert.equal(clock(until, START, 'Asia/Shanghai'), '11:05')
    assert.equal(clock(Date.parse('2026-03-01T16:30:00.000Z'), START, 'Asia/Shanghai'), '3月2日 00:30')
    assert.equal(clock(Date.parse('2026-03-02T00:00:00.000Z'), START, 'UTC'), '3月2日 00:00')
  })

  it('sends every line as literal text, whatever markup or mention it holds', () => {
    const text = '标题\n1. **粗体** <at user_id="all"></at>\n2. [链接](https://example.invalid) @所有人'
    const body = messageBody(text, 'literal')
    assert.equal(body.msg_type, 'post')
    assert.equal(body.format, 'text')
    assert.deepEqual(JSON.parse(body.content), { zh_cn: { content: text.split('\n').map(line => [{ tag: 'text', text: line }]) } })
    // The same words as an ordinary reply would be read as Markdown.
    assert.equal(messageBody('1. **粗体**\n2. [链接](https://example.invalid)', 'auto').format, 'markdown')
  })

  it('goes out through the reply path as one reply to the message that started the turn, authorized just before the write', async () => {
    const item = queued(privateMessage)
    const reply = sourceReply(item, route, true, true, true)!
    const ok = (stdout: string) => ({ stdout, timedOut: false, signal: null, code: 0 })
    for (const outcome of ['sent', 'revoked', 'lost', 'aborted'] as const) {
      const calls: string[] = []
      let posted: { args: readonly string[]; data: Record<string, unknown> } | undefined
      const abort = new AbortController()
      if (outcome === 'aborted') abort.abort()
      const decisions = new ConversationDecisions({
        decide: async () => ({ status: 'accepted' }),
        send: input => sendSourceReply(input, () => route, async (args, options) => {
          if (args[0] === 'profile') return ok(JSON.stringify([{ name: account.profile, appId: account.appId, effective: true }]))
          if (args.includes('GET')) return ok(JSON.stringify({ ok: true, data: { open_id: account.botOpenId } }))
          calls.push('post')
          posted = { args, data: JSON.parse(options.input!) }
          if (outcome === 'lost') throw Error('no response')
          return ok(JSON.stringify({ ok: true, data: { message_id: 'om_question', chat_id: 'oc_private' } }))
        }, 'literal'),
        signal: new AbortController().signal,
        now: () => START,
        timeZone: 'UTC',
      })
      decisions.remember(reply)
      const offer = offerFor(reply.target, { signal: abort.signal, authorize() {
        calls.push('authorize')
        if (outcome === 'revoked') throw Error('permission withdrawn')
      } })
      const result = await decisions.show(offer)
      if (outcome === 'aborted') {
        assert.deepEqual(result, { status: 'unavailable' })
        assert.deepEqual(calls, [])
      } else if (outcome === 'revoked') {
        assert.deepEqual(result, { status: 'unavailable' })
        assert.deepEqual(calls, ['authorize'])
      } else {
        assert.deepEqual(result, outcome === 'sent' ? { status: 'shown', receipt: 'om_question' } : { status: 'unknown' })
        assert.deepEqual(calls, ['authorize', 'post'])
        assert.deepEqual(posted!.args, ['--profile', account.appId, 'api', 'POST', '/open-apis/im/v1/messages/om_first/reply',
          '--as', 'bot', '--data', '-', '--format', 'json'])
        assert.equal(posted!.data.msg_type, 'post')
        assert.equal(posted!.data.uuid, operationId(offer.decisionId, 'shown'))
        const paragraphs = JSON.parse(posted!.data.content as string).zh_cn.content as { tag: string; text: string }[][]
        assert.ok(paragraphs.every(nodes => nodes.length === 1 && nodes[0]!.tag === 'text'))
        assert.equal(paragraphs.map(nodes => nodes[0]!.text).join('\n'), decisionText(offer, { until: '03:30' }))
      }
      assert.equal(decisions.size, outcome === 'sent' ? 1 : 0)
    }
  })

  it('shows nothing for an offer it does not understand or cannot place', async () => {
    const d = desk()
    const first = await d.incoming(privateMessage)
    const reply = first.replies.get(route)!
    // No trigger of this activation is known for the target: the question stays in Latch.
    assert.deepEqual(await d.decisions.show(offerFor(reply.target)), { status: 'unavailable' })
    d.decisions.remember(reply)
    for (const changes of [
      { kind: 'approval' as unknown as 'question' },
      { decisionId: '' },
      { expiresAt: 'soon' },
      { expiresAt: new Date(START).toISOString() },
      { options: [{ id: 'same', label: '甲' }, { id: 'same', label: '乙' }] },
      { options: [{ id: 'only', label: '甲' }] },
      { options: [{ id: '', label: '甲' }, { id: 'b', label: '乙' }] },
    ]) assert.deepEqual(await d.decisions.show(offerFor(reply.target, changes)), { status: 'unavailable' })
    assert.equal(d.sends.length, 0)
    for (const status of ['unavailable', 'unknown'] as const) {
      d.delivers(async () => ({ status }))
      assert.deepEqual(await d.decisions.show(offerFor(reply.target)), { status })
    }
    d.delivers(async () => { throw Error('transport') })
    assert.deepEqual(await d.decisions.show(offerFor(reply.target)), { status: 'unknown' })
    assert.equal(d.decisions.size, 0)
    // Nothing was shown, so a number is an ordinary message.
    d.tick(1000)
    const number = await d.incoming({ ...privateMessage, message_id: 'om_number', content: '2' })
    assert.equal(number.answered, false)
    assert.deepEqual(number.matched, [route])
    assert.equal(d.decided.length, 0)
  })
})

describe('a number as the answer', () => {
  it('counts only a bare number among the offered choices', () => {
    for (const text of ['2', '２', '2.', '2、', '2。', '２。', ' 2 ', '\u30002\n']) assert.equal(parseChoice(text, 3), 2, text)
    assert.equal(parseChoice('1', 2), 1)
    assert.equal(parseChoice('６', 6), 6)
    for (const text of ['2 吧', '选 2', '12', '0', '０', '4', '02', '2..', '2.5', '-2', '+2', '二', '②', '2️⃣', 'ok', '好的', ''])
      assert.equal(parseChoice(text, 3), undefined, text)
    assert.equal(parseChoice('12', 12), 12)
  })

  it("reads a text message without this bot's own mention, and no other kind of message", () => {
    const text = (fields: Record<string, unknown>) => choiceText(parseEventLine(JSON.stringify({ ...groupMessage, ...fields }))!, account.botOpenId)
    assert.equal(parseChoice(text({ content: '@_user_1 2' })!, 3), 2)
    assert.equal(parseChoice(text({ content: '@机器人 2。', mentions: [{ id: account.botOpenId, name: '机器人' }] })!, 3), 2)
    assert.equal(parseChoice(text({ content: '<at user_id="ou_bot_original">机器人</at> ２' })!, 3), 2)
    // Someone else's mention is part of what was said.
    assert.equal(parseChoice(text({ content: '@_user_2 2', mentions: [...groupMessage.mentions, { id: 'ou_other', key: '@_user_2', name: '小王' }] })!, 3), undefined)
    assert.equal(text({ message_type: 'post', content: '2' }), undefined)
    assert.equal(text({ message_type: 'image', content: '2' }), undefined)
  })

  it('reports an accepted choice with the identity of the event that carried it and forwards nothing', async () => {
    const d = desk()
    const { reply, result } = await d.open()
    assert.deepEqual(result, { status: 'shown', receipt: 'om_sent_1' })
    assert.equal(d.sends[0]!.target, reply.target)

    const number = await d.incoming({ ...privateMessage, message_id: 'om_number', content: '２。' })
    assert.equal(number.answered, true)
    const mine = sourceReply(number.item, route, true, true, true)!
    assert.deepEqual(d.decided, [{
      decisionId: offerFor(reply.target).decisionId,
      optionId: 'opt_b',
      sender: { key: senderKey(account, 'ou_owner') },
      conversation: { key: mine.conversation!.key },
    }])
    assert.match(d.decided[0]!.conversation.key, HEX)
    // Pulled again after a lost acknowledgement: still the answer, and not reported twice.
    assert.equal((await receive(number.item, [route], replyOf(number.item), d.decisions)).answered, true)
    assert.equal(d.decided.length, 1)
    assert.equal(d.sends.length, 1)
  })

  it('leaves everything else in the conversation an ordinary message', async () => {
    const d = desk()
    await d.open()
    for (const content of ['2 吧', '12', '0', '就第二个', '']) {
      const other = await d.incoming({ ...privateMessage, message_id: `om_other_${d.now()}`, content })
      assert.equal(other.answered, false, content)
      assert.deepEqual(other.matched, [route])
      d.tick(10)
    }
    const picture = await d.incoming({ ...privateMessage, message_id: 'om_picture', message_type: 'image', content: '2' })
    assert.equal(picture.answered, false)
    // Another conversation of the same person with the same bot has no question open.
    const elsewhere = await d.incoming({ ...groupMessage, message_id: 'om_elsewhere', content: '@_user_1 2' })
    assert.equal(elsewhere.answered, false)
    assert.equal(d.decided.length, 0)
  })

  it('forwards the message of a person the Host does not permit, and says nothing', async () => {
    const d = desk()
    d.answers(async () => ({ status: 'refused', reason: 'not-allowed' }))
    const { reply } = await d.open(groupMessage)
    assert.match(d.sends[0]!.text, /@我并回复数字选择/u)

    const other = await d.incoming({ ...groupMessage, message_id: 'om_other', sender_id: 'ou_other', sender_name: '小王', content: '@_user_1 2' })
    assert.equal(other.answered, false)
    assert.deepEqual(other.matched, [route])
    assert.deepEqual(d.decided[0]!.sender, { key: senderKey(account, 'ou_other') })
    assert.equal(d.decided[0]!.conversation.key, reply.conversation!.key)
    assert.equal(d.sends.length, 1)
    // The trigger that follows may be retried; the Host is not asked about the same event again.
    assert.equal((await receive(other.item, [route], replyOf(other.item), d.decisions)).answered, false)
    assert.equal(d.decided.length, 1)
    // The question is still open for the person who may answer.
    d.answers(async () => ({ status: 'accepted' }))
    const owner = await d.incoming({ ...groupMessage, message_id: 'om_owner', content: '@_user_1 3' })
    assert.equal(owner.answered, true)
    assert.equal(d.decided[1]!.optionId, 'opt_c')
    assert.deepEqual(d.decided[1]!.sender, { key: senderKey(account, 'ou_owner') })
  })

  it('tells the conversation once why a choice was not taken, and forwards nothing', async () => {
    const lines: Record<Exclude<PluginDecisionRefusal, 'not-allowed'>, string> = {
      'already-answered': '这个提问已经有人答过了。',
      expired: '这个提问已结束。',
      'confirm-in-latch': '这一项请到 Latch 里确认。',
      'unknown-option': '这个选项已不在提问里，请到 Latch 里选。',
      'rate-limited': '回得太快了，请过一分钟再回数字。',
      unavailable: '刚才没记上，请再回一次数字。',
    }
    assert.equal(refusalLine('not-allowed'), undefined)
    for (const [reason, line] of Object.entries(lines) as [Exclude<PluginDecisionRefusal, 'not-allowed'>, string][]) {
      const d = desk()
      d.answers(async () => ({ status: 'refused', reason }))
      const { reply } = await d.open()
      const first = await d.incoming({ ...privateMessage, message_id: 'om_number_1', content: '1' })
      assert.equal(first.answered, true, reason)
      assert.equal(d.sends.length, 2, reason)
      const notice = d.sends[1]!
      assert.equal(notice.text, line)
      assert.equal(refusalLine(reason), line)
      // A reply to the number, with an operation ID of its own.
      assert.equal(notice.target.message, 'om_number_1')
      assert.equal(notice.target.chat, reply.target.chat)
      assert.equal(notice.operationId, operationId(offerFor(reply.target).decisionId, reason))
      assert.match(notice.operationId, /^[a-f0-9]{40}$/u)

      d.tick(10)
      const again = await d.incoming({ ...privateMessage, message_id: 'om_number_2', content: '1' })
      const over = reason === 'already-answered' || reason === 'expired'
      // A question that is over no longer takes numbers; one that still waits says its reason only once.
      assert.equal(again.answered, !over, reason)
      assert.equal(d.decided.length, over ? 1 : 2, reason)
      assert.equal(d.sends.length, 2, reason)
    }
  })

  it('forwards nothing and says nothing when the Host rejects the report', async () => {
    const d = desk()
    await d.open()
    d.answers(async () => { throw Object.assign(Error(`插件未启用 ${senderKey(account, 'ou_owner')}`), { code: 'plugin-disabled', status: 409 }) })
    const number = await d.incoming({ ...privateMessage, message_id: 'om_number', content: '1' })
    assert.equal(number.answered, true)
    assert.equal(d.sends.length, 1)
    assert.deepEqual(d.logs, ['对话里的选择没有交到 Latch（plugin-disabled）。'])
    d.answers(async () => ({ status: 'maybe' }) as unknown as PluginDecisionResult)
    d.tick(10)
    assert.equal((await d.incoming({ ...privateMessage, message_id: 'om_number_2', content: '1' })).answered, true)
    assert.equal(d.sends.length, 1)
    assert.equal(d.logs.length, 2)
    for (const text of d.logs) assert.doesNotMatch(text, /[0-9a-f]{16}|ou_|om_|oc_/u)
  })

  it('applies the route filter first: a message no route accepts is never an answer', async () => {
    const d = desk()
    const guarded: LarkRoute = { ...route, allowedSenderIds: 'ou_owner' }
    await d.open(groupMessage, {}, [guarded])
    const outsider = await d.incoming({ ...groupMessage, message_id: 'om_outsider', sender_id: 'ou_other', content: '@_user_1 2' }, [guarded])
    assert.deepEqual(outsider.matched, [])
    assert.equal(outsider.answered, false)
    // Not addressed to the bot: a `mentions` route does not accept it either.
    const aside = await d.incoming({ ...groupMessage, message_id: 'om_aside', mentions: [], content: '2' }, [guarded])
    assert.deepEqual(aside.matched, [])
    assert.equal(aside.answered, false)
    const paused = await d.incoming({ ...groupMessage, message_id: 'om_paused', content: '@_user_1 2' }, [{ ...guarded, enabled: false }])
    assert.deepEqual(paused.matched, [])
    assert.equal(d.decided.length, 0)
    const owner = await d.incoming({ ...groupMessage, message_id: 'om_owner', content: '@_user_1 2' }, [guarded])
    assert.equal(owner.answered, true)
    assert.equal(d.decided.length, 1)
  })

  it('takes no number that arrived before the question was on screen, or after its time', async () => {
    const d = desk()
    await d.open()
    const early = queued({ ...privateMessage, message_id: 'om_early', content: '2' }, START - 5000)
    assert.equal((await receive(early, [route], replyOf(early), d.decisions)).answered, false)
    const undated = { ...queued({ ...privateMessage, message_id: 'om_undated', content: '2' }), receivedAt: undefined }
    assert.equal((await receive(undated, [route], replyOf(undated), d.decisions)).answered, false)
    assert.equal(d.decided.length, 0)

    d.tick(Date.parse('2026-03-01T03:30:00.000Z') - d.now())
    const late = await d.incoming({ ...privateMessage, message_id: 'om_late', content: '2' })
    assert.equal(late.answered, false)
    assert.deepEqual(late.matched, [route])
    assert.equal(d.decided.length, 0)
    assert.equal(d.decisions.size, 0)
  })

  it('gives the numbers to the newest question of a conversation and remembers a bounded number of them', async () => {
    const d = desk()
    const { reply } = await d.open()
    const id = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`
    for (let index = 0; index < MAX_SHOWN + 4; index++)
      assert.equal((await d.decisions.show(offerFor(reply.target, { decisionId: id(index), options: [{ id: `x${index}`, label: '甲' }, { id: `y${index}`, label: '乙' }] }))).status, 'shown')
    assert.equal(d.decisions.size, MAX_SHOWN)
    d.tick(1000)
    assert.equal((await d.incoming({ ...privateMessage, message_id: 'om_number', content: '2' })).answered, true)
    assert.deepEqual(d.decided.map(input => [input.decisionId, input.optionId]), [[id(MAX_SHOWN + 3), `y${MAX_SHOWN + 3}`]])
    // Three choices were offered first; the newest question has two.
    assert.equal((await d.incoming({ ...privateMessage, message_id: 'om_three', content: '3' })).answered, false)
  })
})

describe('a question that stopped waiting', () => {
  it('says how it ended and forgets it', async () => {
    assert.equal(settledLine('answered-here', '明早'), '已选「明早」。')
    assert.equal(settledLine('answered-here', ' 明早\n@所有人 '), '已选「明早 @所有人」。')
    assert.equal(settledLine('answered-here'), '已收到选择。')
    assert.equal(settledLine('answered-in-latch'), '已在 Latch 里回答。')
    assert.equal(settledLine('closed'), '这个提问已结束。')
    assert.equal(settledLine('expired'), '这个提问已结束。')

    for (const outcome of ['answered-in-latch', 'closed', 'expired'] as const) {
      const d = desk()
      const { reply } = await d.open()
      await d.decisions.settled(settlementFor(reply.target, outcome))
      assert.equal(d.decisions.size, 0)
      assert.equal(d.sends.length, 2)
      assert.equal(d.sends[1]!.text, settledLine(outcome))
      assert.equal(d.sends[1]!.target, reply.target)
      assert.equal(d.sends[1]!.operationId, operationId(offerFor(reply.target).decisionId, 'settled'))
      // A later number is a message again.
      d.tick(10)
      const number = await d.incoming({ ...privateMessage, message_id: 'om_number', content: '2' })
      assert.equal(number.answered, false)
      assert.deepEqual(number.matched, [route])
      assert.equal(d.decided.length, 0)
    }
  })

  it('confirms an accepted choice under the message that made it, even when told before decide() returns', async () => {
    const d = desk()
    const { reply } = await d.open()
    let release!: (result: PluginDecisionResult) => void
    d.answers(() => new Promise(resolve => { release = resolve }))
    const pending = d.incoming({ ...privateMessage, message_id: 'om_number', content: '2' })
    while (d.decided.length === 0) await new Promise(resolve => setImmediate(resolve))
    await d.decisions.settled(settlementFor(reply.target, 'answered-here', { option: { id: 'opt_b', label: '明早' } }))
    assert.equal(d.sends.length, 2)
    assert.equal(d.sends[1]!.text, '已选「明早」。')
    assert.equal(d.sends[1]!.target.message, 'om_number')
    release({ status: 'accepted' })
    assert.equal((await pending).answered, true)
    assert.equal(d.sends.length, 2)
    assert.equal(d.decisions.size, 0)
  })

  it('does not repeat itself once the conversation has been told', async () => {
    // Told by a refusal that the question is over: the settlement adds nothing.
    const ended = desk()
    ended.answers(async () => ({ status: 'refused', reason: 'expired' }))
    const first = await ended.open()
    await ended.incoming({ ...privateMessage, message_id: 'om_number', content: '2' })
    assert.equal(ended.sends.length, 2)
    await ended.decisions.settled(settlementFor(first.reply.target, 'expired'))
    assert.equal(ended.sends.length, 2)
    assert.equal(ended.decisions.size, 0)

    // Told by the settlement while the Host was still deciding: the refusal adds nothing.
    const raced = desk()
    const second = await raced.open()
    let release!: (result: PluginDecisionResult) => void
    raced.answers(() => new Promise(resolve => { release = resolve }))
    const pending = raced.incoming({ ...privateMessage, message_id: 'om_number', content: '2' })
    while (raced.decided.length === 0) await new Promise(resolve => setImmediate(resolve))
    await raced.decisions.settled(settlementFor(second.reply.target, 'answered-in-latch'))
    release({ status: 'refused', reason: 'already-answered' })
    assert.equal((await pending).answered, true)
    assert.deepEqual(raced.sends.slice(1).map(input => input.text), ['已在 Latch 里回答。'])
    assert.equal(raced.sends[1]!.target, second.reply.target)
  })

  it('still says so for a decision this activation no longer remembers, and ignores what it cannot read', async () => {
    const d = desk()
    const reply = sourceReply(queued(privateMessage), route, true, true, true)!
    await d.decisions.settled(settlementFor(reply.target, 'closed'))
    assert.deepEqual(d.sends.map(input => input.text), ['这个提问已结束。'])
    await d.decisions.settled(settlementFor(reply.target, 'withdrawn' as unknown as 'closed'))
    await d.decisions.settled(undefined as unknown as PluginDecisionSettlement)
    d.delivers(async () => { throw Error('transport') })
    await d.decisions.settled(settlementFor(reply.target, 'expired'))
    assert.equal(d.sends.length, 2)
  })
})

describe('a Host without conversation decisions', () => {
  it('takes every accepted event as a message, exactly as before', async () => {
    const item = queued({ ...privateMessage, content: '2' })
    const legacy = (to: LarkRoute, single: boolean) => sourceReply(item, to, single, true)
    const intake = await receive(item, [route], legacy)
    assert.equal(intake.answered, false)
    assert.deepEqual(intake.matched, [route])
    const reply: SourceReply = intake.replies.get(route)!
    assert.deepEqual(reply, sourceReply(item, route, true, true))
    assert.equal(reply.sender, undefined)
    // Such a reply source could not place a question either.
    const d = desk()
    d.decisions.remember(reply)
    assert.deepEqual(await d.decisions.show(offerFor(reply.target)), { status: 'unavailable' })
    assert.equal(d.sends.length, 0)
    // Several answering Agents on one message: no conversation is offered, so no number is taken.
    const second: LarkRoute = { ...route, id: 'r_second', agentId: 'agt_00000000-0000-4000-8000-000000000002' }
    const both = await receive(item, [route, second], (to, single) => sourceReply(item, to, single, true, true), d.decisions)
    assert.deepEqual(both.matched, [route, second])
    assert.equal(both.replies.get(route)!.conversation, undefined)
    assert.equal(both.answered, false)
  })
})
