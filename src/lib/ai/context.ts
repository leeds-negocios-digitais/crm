import type { SupabaseClient } from '@supabase/supabase-js'
import type { ChatMessage } from './types'
import { aiContextMessageLimit } from './defaults'
import { SLOT_REPLY_PREFIX } from '@/lib/calendar/slots'

interface DbMessage {
  sender_type: 'customer' | 'agent' | 'bot'
  content_text: string | null
  content_type?: string
  interactive_reply_id?: string | null
  interactive_payload?: { sections?: { rows: { title: string }[] }[]; buttons?: { title: string }[] } | null
}

/** What the model needs to see of a list it sent, or of the row tapped. */
function render(m: DbMessage): string {
  const text = m.content_text!.trim()
  if (m.interactive_reply_id?.startsWith(SLOT_REPLY_PREFIX)) {
    return `${text} (inicio: ${m.interactive_reply_id.slice(SLOT_REPLY_PREFIX.length)})`
  }
  const options = m.interactive_payload?.sections?.flatMap((s) => s.rows) ?? m.interactive_payload?.buttons ?? []
  return [text, ...options.map((o) => `- ${o.title}`)].join('\n')
}

/**
 * Fetch the last N text messages of a conversation and map them to the
 * provider-neutral chat shape. Customer messages become `user`; agent
 * and bot messages become `assistant`. Media and templates are
 * excluded — they carry no text to model.
 *
 * Ordered oldest-first (chronological) so the transcript reads
 * naturally and the most recent customer message lands last.
 */
export async function buildConversationContext(
  db: SupabaseClient,
  conversationId: string,
  limit: number = aiContextMessageLimit(),
): Promise<ChatMessage[]> {
  const { data, error } = await db
    .from('messages')
    .select('sender_type, content_text, content_type, interactive_reply_id, interactive_payload')
    .eq('conversation_id', conversationId)
    .in('content_type', ['text', 'interactive'])
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw error

  const rows = ((data ?? []) as DbMessage[]).reverse()
  return rows
    .filter((m) => m.content_text && m.content_text.trim())
    .map((m) => ({
      role: m.sender_type === 'customer' ? 'user' : 'assistant',
      content: render(m),
    }))
}
