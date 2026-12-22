import type { ChatMessage } from './types'
import { getT, type Translate } from '@/lib/i18n/translate'

/** Longest the quoted customer message runs before we ellipsize it —
 *  keeps the internal note to a glanceable one-liner. */
const MAX_QUOTE_LEN = 160

/**
 * Build the short internal note the auto-reply bot leaves on a
 * conversation when it hands off to a human. Deterministic — composed
 * from context we already have (no extra LLM call / token spend), so it
 * can't fail or add latency to the handoff.
 *
 * Reads as, e.g.:
 *   "🤖 AI agent handed off after 2 replies. Last customer message:
 *    “can I speak to a manager about my refund?”"
 *
 * `replyCount` is the bot's auto-reply tally for the thread (0 when it
 * bailed on the very first inbound without answering).
 */
export function buildHandoffSummary(args: {
  messages: ChatMessage[]
  replyCount: number
}, t: Translate = getT('Handoff')): string {
  const { messages, replyCount } = args

  const base = t('summary', { count: replyCount })
  const quote = lastCustomerMessage(messages)
  return quote ? base + t('lastMessage', { message: quote }) : base
}

/** The customer's latest message on one short line, or null. */
export function lastCustomerMessage(messages: ChatMessage[]): string | null {
  const last = [...messages]
    .reverse()
    .find((m) => m.role === 'user' && m.content.trim())
  return last ? truncate(last.content.trim(), MAX_QUOTE_LEN) : null
}

function truncate(text: string, max: number): string {
  const collapsed = text.replace(/\s+/g, ' ')
  // By code point: cutting an emoji in half breaks encodeURIComponent.
  const chars = Array.from(collapsed)
  if (chars.length <= max) return collapsed
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`
}
