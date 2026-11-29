import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ToolDefinition } from '@latch-code/plugin-sdk'
import { createTestContext } from '@latch-code/plugin-sdk/testing'
import plugin from '../src/host.ts'

type ToolContext = Parameters<ToolDefinition['execute']>[1]
const toolContext = (signal: AbortSignal): ToolContext => ({ sessionId: 'test', callId: 'test', workspaceRoot: process.cwd(), signal })

async function activate(config: Record<string, unknown>) {
  const context = createTestContext({ config })
  await plugin.activate(context, context.config)
  return context
}

test('registers the unlisted criteria data panel and a tool that needs approval', async () => {
  const context = await activate({ checks: [' 测试通过 '] })
  assert.deepEqual(
    context.uiPanels.map(panel => [panel.id, panel.listed, panel.harnessIds]),
    [['criteria', false, ['standard']]],
  )
  assert.deepEqual(await context.uiPanels[0]!.render({} as never), { blocks: [{ type: 'list', items: ['测试通过'] }] })
  assert.deepEqual(
    context.tools.map(tool => [tool.name, tool.requiresApproval, tool.kind]),
    [['summarize_release_checklist', true, 'think']],
  )
  const tool = context.tools[0]!
  const result = await tool.execute({ checks: [{ label: 'a', done: true }] }, toolContext(AbortSignal.timeout(5000)))
  assert.match(result.text, /^The user marked 1 of 1 criteria as done\./u)
  await assert.rejects(tool.execute({ checks: [] }, toolContext(AbortSignal.timeout(5000))), /Expected 1–30 checks/u)
  assert.deepEqual([context.methods, context.skills, context.clientPanels, context.disposers], [[], [], [], []])
})

test('stops before reading the arguments when the call is cancelled', async () => {
  const context = await activate({ checks: ['a'] })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(context.tools[0]!.execute({}, toolContext(controller.signal)), { name: 'AbortError' })
})

test('refuses to activate without valid criteria', async () => {
  await assert.rejects(activate({ checks: ['a\nb'] }), /Expected 1–30 release criteria/u)
})
