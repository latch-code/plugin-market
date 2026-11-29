import { defineHostModule } from '@latch-code/plugin-sdk'
import { configuredChecks, MAX_CHECKS, MAX_LABEL, summary, suppliedChecks } from './checks.ts'

export default defineHostModule({
  activate(ctx, config) {
    const checks = configuredChecks(config)
    ctx.registerUiPanel({
      id: 'criteria',
      title: '发布条件',
      listed: false,
      harnessIds: ['standard'],
      render: () => ({ blocks: [{ type: 'list', items: checks }] }),
    })
    ctx.registerTool({
      name: 'summarize_release_checklist',
      title: '汇总发布清单',
      kind: 'think',
      description: 'Summarize user-supplied release criteria. Does not independently verify them or deploy anything.',
      requiresApproval: true,
      parameters: {
        type: 'object',
        properties: {
          checks: {
            type: 'array',
            minItems: 1,
            maxItems: MAX_CHECKS,
            items: {
              type: 'object',
              properties: { label: { type: 'string', minLength: 1, maxLength: MAX_LABEL }, done: { type: 'boolean' } },
              required: ['label', 'done'],
              additionalProperties: false,
            },
          },
        },
        required: ['checks'],
        additionalProperties: false,
      },
      async execute(args, { signal }) {
        signal.throwIfAborted()
        return { text: summary(suppliedChecks(args)) }
      },
    })
  },
})
