// Mirrors the SDK until the next plugin-sdk release: the optional surface with which a connector shows an Agent's
// pending single-choice question in its conversation and reports the choice made there. The published
// `@latch-code/plugin-sdk` this repository builds against does not declare these members yet, so they are declared
// here in the same names and meaning, and looked for at runtime. On a Host without them nothing here is used. Replace
// this file with the SDK's own types once a release carries them.

export interface PluginDecisionOption {
  /** Opaque: hand it back unchanged in `decide()`. */
  id: string
  /** Written by the Agent, at most 80 characters on one line. Untrusted text. */
  label: string
}

/** One pending decision the Host offers to the conversation it belongs to. It can always be answered in Latch too. */
export interface PluginDecisionOffer {
  /** Opaque and valid only on the running Host. */
  decisionId: string
  /** Only `question` is known; an offer of another kind is answered `unavailable`. */
  kind: 'question'
  /** The reply target of the event that started the turn, exactly as this plugin supplied it. */
  target: Readonly<Record<string, string>>
  /** Written by the Host, at most 80 characters. */
  title: string
  /** One or two single lines written by the Agent, each at most 200 characters. Untrusted text. */
  lines: readonly string[]
  /** Two to six choices. */
  options: readonly PluginDecisionOption[]
  /** UTC ISO 8601; the Host refuses a later choice. */
  expiresAt: string
  /** Aborts after 30 seconds. Nothing is posted once it has aborted. */
  signal: AbortSignal
  /** Called immediately before the platform write. */
  authorize(): void
}

/** `receipt` names what was shown: here, the ID of the message. */
export type PluginDecisionOfferResult = { status: 'shown'; receipt: string } | { status: 'unavailable' | 'unknown' }
export type PluginDecisionHandler = (offer: PluginDecisionOffer) => Promise<PluginDecisionOfferResult>

/** Told at most once per shown decision. It may be told before the `decide()` that settled it returns. */
export interface PluginDecisionSettlement {
  decisionId: string
  target: Readonly<Record<string, string>>
  receipt: string
  outcome: 'answered-here' | 'answered-in-latch' | 'closed' | 'expired'
  /** The accepted choice, only for `answered-here`. */
  option?: PluginDecisionOption
  /** Aborts after 30 seconds. */
  signal: AbortSignal
}
export type PluginDecisionSettledHandler = (settlement: PluginDecisionSettlement) => void | Promise<void>

/** A choice made in the conversation. Both keys come from the metadata of the event that carried the choice. */
export interface PluginDecisionInput {
  decisionId: string
  optionId: string
  sender: { key: string }
  conversation: { key: string }
}

export type PluginDecisionRefusal =
  | 'already-answered'
  | 'expired'
  | 'not-allowed'
  | 'confirm-in-latch'
  | 'unknown-option'
  | 'rate-limited'
  | 'unavailable'
export type PluginDecisionResult = { status: 'accepted' } | { status: 'refused'; reason: PluginDecisionRefusal }

/** The members a Host with `conversationDecisions` adds to `context.agents`. */
export interface PluginDecisionBridge {
  readonly conversationDecisions?: true
  /** Registered once, during activation, after `registerReplyHandler`. */
  registerDecisionHandler?(handler: PluginDecisionHandler, options?: { settled?: PluginDecisionSettledHandler }): void
  /** Rejects only for a malformed input or a plugin that is no longer active. */
  decide?(input: PluginDecisionInput): Promise<PluginDecisionResult>
}
