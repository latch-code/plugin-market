export const MAX_CHECKS = 30
export const MAX_LABEL = 240
// A line break or other control character in a label could forge another checklist line in the tool's text.
const CONTROL = /[\p{Cc}\p{Bidi_Control}]/u

export interface Check {
  label: string
  done: boolean
}

/** One release criterion: a trimmed, single-line label of 1–240 characters. */
export function label(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_LABEL && !CONTROL.test(value)
}

export const record = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The manifest's `config.checks`, trimmed; throws when it is not 1–30 valid labels. */
export function configuredChecks(config: unknown): string[] {
  const configured = record(config) ? config.checks : undefined
  if (!Array.isArray(configured) || !configured.length || configured.length > MAX_CHECKS || !configured.every(label)) {
    throw new Error(`Expected 1–${MAX_CHECKS} release criteria, each a single line of up to ${MAX_LABEL} characters`)
  }
  return configured.map((check: string) => check.trim())
}

/** The tool's arguments as checks; throws on anything but `{ checks: [{ label, done }] }` with 1–30 valid items. */
export function suppliedChecks(args: unknown): Check[] {
  const items = record(args) ? args.checks : undefined
  if (
    !record(args)
    || Object.keys(args).some(key => key !== 'checks')
    || !Array.isArray(items)
    || !items.length
    || items.length > MAX_CHECKS
    || !items.every(
      (check: unknown) =>
        record(check)
        && label(check.label)
        && typeof check.done === 'boolean'
        && Object.keys(check).every(key => key === 'label' || key === 'done'),
    )
  ) {
    throw new Error(
      `Expected 1–${MAX_CHECKS} checks, each with only a single-line label of up to ${MAX_LABEL} characters and a boolean done`,
    )
  }
  return items as Check[]
}

/** What the tool returns: a count that says it verifies nothing, then one line per check. */
export function summary(items: readonly Check[]): string {
  const done = items.filter(check => check.done).length
  return (
    `The user marked ${done} of ${items.length} criteria as done. This summary does not verify them; check the evidence for each.\n`
    + items.map(check => `${check.done ? '[x]' : '[ ]'} ${check.label.trim()}`).join('\n')
  )
}
