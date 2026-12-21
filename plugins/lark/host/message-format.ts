/** Keep the approved text intact. Only the Feishu message envelope selects its presentation. */
export type ReplyFormat = 'text' | 'markdown'

const blockMarkup = /^ {0,3}(?:#{1,6}(?:[ \t]|$)|>|(?:[-*+]|\d{1,9}[.)])[ \t]+|`{3,}|~{3,}|(?:-\s*){3,}$|(?:\*\s*){3,}$|(?:_\s*){3,}$|\|?\s*:?-{3,}:?\s*\|)/mu
const inlineMarkup = /(`+)[^\n]*?\1|(\*{1,3}|_{1,3}|~~)(?=\S)[^\n]*?\S\2|\[[^\]\n]+\](?:\(|\[)|<https?:\/\//iu

// Both Lark text messages and Markdown can interpret native mention markup. A post's
// typed text node displays it literally, including examples inside code and encoded tags.
const platformMarkup = /!\[|<\s*\/?\s*(?:at|person|img|image|a|button|interactive_container)\b|&(?:lt\b|amp;|#)/iu
const nonWebLink = /\]\((?!\s*<?https?:\/\/)|^ {0,3}\[[^\]\n]+\]:(?!\s*<?https?:\/\/)|<(?!https?:\/\/)[a-z][a-z\d+.-]*:/imu

/** Whether text contains platform mention/embed syntax or non-HTTP links that must be sent literally rather than as Markdown. */
export function hasPlatformMarkup(text: string): boolean {
  return platformMarkup.test(text) || nonWebLink.test(text)
}

/** `literal` is for text someone else wrote: every line is a typed text node, so no markup, link or mention in it is read. */
export function messageBody(text: string, preference: ReplyFormat | 'auto' | 'literal'): { msg_type: 'post' | 'text'; content: string; format: ReplyFormat } {
  if (preference === 'literal') {
    const content = { zh_cn: { content: text.split('\n').map(line => [{ tag: 'text', text: line }]) } }
    return { msg_type: 'post', content: JSON.stringify(content), format: 'text' }
  }
  const literal = hasPlatformMarkup(text)
  const markdown = !literal && (preference === 'markdown' || (preference === 'auto' && (blockMarkup.test(text) || inlineMarkup.test(text))))
  const post = markdown || literal
  const content = post ? { zh_cn: { content: [[{ tag: markdown ? 'md' : 'text', text }]] } } : { text }
  return { msg_type: post ? 'post' : 'text', content: JSON.stringify(content), format: markdown ? 'markdown' : 'text' }
}

/** Keep the shortcuts' compact receipt. Their mention normalization runs on serialized JSON,
 * so encode the opening angle without changing the string the platform decodes. */
export function toolMessageBody(text: string, preference: ReplyFormat): { flags: string[]; input: string } {
  const body = messageBody(text, preference)
  return body.msg_type === 'text' ? { flags: ['--text', '-'], input: text }
    : { flags: ['--msg-type', 'post', '--content', '-'], input: body.content.replaceAll('<', '\\u003c') }
}
