import assert from 'node:assert/strict'
import { test } from 'node:test'
import { configuredChecks, label, MAX_CHECKS, summary, suppliedChecks } from '../src/checks.ts'

test('a label is one trimmed-nonempty line of at most 240 characters without control or direction characters', () => {
  assert.equal(label('测试通过'), true)
  assert.equal(label('x'.repeat(240)), true)
  for (const value of ['', '   ', 'x'.repeat(241), 'a\nb', 'tab\there', 'rtl‮override', 3, null, undefined])
    assert.equal(label(value), false, JSON.stringify(value))
})

test('the configured criteria are 1–30 labels, returned trimmed', () => {
  assert.deepEqual(configuredChecks({ checks: [' 测试通过 ', '已准备回退步骤'] }), ['测试通过', '已准备回退步骤'])
  for (const config of [undefined, null, [], {}, { checks: [] }, { checks: ['ok', ''] }, { checks: Array(MAX_CHECKS + 1).fill('a') }])
    assert.throws(() => configuredChecks(config), /Expected 1–30 release criteria/u)
})

test('the tool accepts only { checks: [{ label, done }] } with 1–30 valid items', () => {
  const checks = [{ label: 'a', done: true }]
  assert.deepEqual(suppliedChecks({ checks }), checks)
  for (const args of [
    null,
    [],
    { checks: [] },
    { checks, extra: true },
    { checks: [{ label: 'a', done: 'yes' }] },
    { checks: [{ label: 'a', done: true, note: '' }] },
    { checks: [{ label: 'line\nforged', done: true }] },
    { checks: Array(MAX_CHECKS + 1).fill({ label: 'a', done: false }) },
  ])
    assert.throws(() => suppliedChecks(args), /Expected 1–30 checks/u, JSON.stringify(args))
})

test('the summary counts what the user marked, says it verifies nothing, and lists each check trimmed', () => {
  assert.equal(
    summary([
      { label: ' tests pass ', done: true },
      { label: 'rollback ready', done: false },
    ]),
    'The user marked 1 of 2 criteria as done. This summary does not verify them; check the evidence for each.\n'
      + '[x] tests pass\n[ ] rollback ready',
  )
})
