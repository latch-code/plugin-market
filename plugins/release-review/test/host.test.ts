import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { PluginContext, ToolDefinition, UiPanelDefinition } from '@latch/plugin-sdk'
import plugin from '../src/host.ts'

function activate(config: Record<string, unknown>) {
  const tools: ToolDefinition[] = [],
    panels: UiPanelDefinition[] = []
  const context = { registerTool: (tool: ToolDefinition) => tools.push(tool), registerUiPanel: (panel: UiPanelDefinition) => panels.push(panel) }
  void plugin.activate(context as unknown as PluginContext, config)
  return { tools, panels }
}

test('registers the unlisted criteria data panel and a tool that needs approval', async () => {
  const { tools, panels } = activate({ checks: [' 测试通过 '] })
  assert.deepEqual(
    panels.map(panel => [panel.id, panel.listed, panel.harnessIds]),
    [['criteria', false, ['standard']]],
  )
  assert.deepEqual(await panels[0]!.render({} as never), { blocks: [{ type: 'list', items: ['测试通过'] }] })
  assert.deepEqual(
    tools.map(tool => [tool.name, tool.requiresApproval, tool.kind]),
    [['summarize_release_checklist', true, 'think']],
  )
  const context = { signal: new AbortController().signal } as Parameters<ToolDefinition['execute']>[1]
  const result = await tools[0]!.execute({ checks: [{ label: 'a', done: true }] }, context)
  assert.match(result.text, /^The user marked 1 of 1 criteria as done\./u)
  await assert.rejects(tools[0]!.execute({ checks: [] }, context), /Expected 1–30 checks/u)
})

test('stops before reading the arguments when the call is cancelled', async () => {
  const { tools } = activate({ checks: ['a'] })
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(tools[0]!.execute({}, { signal: controller.signal } as Parameters<ToolDefinition['execute']>[1]), { name: 'AbortError' })
})

test('refuses to activate without valid criteria', () => {
  assert.throws(() => activate({ checks: ['a\nb'] }), /Expected 1–30 release criteria/u)
})
