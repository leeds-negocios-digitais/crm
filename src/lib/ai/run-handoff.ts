import type { SupabaseClient } from '@supabase/supabase-js'
import { engineSendText } from '@/lib/flows/meta-send'
import { getT } from '@/lib/i18n/translate'
import { whatsappUrl } from '@/lib/tracking/tracking'
import { buildHandoffSummary, lastCustomerMessage } from './handoff'
import type { AiConfig, ChatMessage } from './types'

/**
 * Stops the bot on this thread and hands it to a human: pauses it (sticky
 * until re-enabled), leaves an internal note, assigns the configured agent
 * (which notifies them) and, when a handoff number is set, sends the
 * customer a link to continue there. The history stays in the CRM.
 */
export async function runHandoff(args: {
  db: SupabaseClient
  config: AiConfig
  messages: ChatMessage[]
  replyCount: number
  target: { accountId: string; userId: string; conversationId: string; contactId: string }
}): Promise<void> {
  const { db, config, messages, replyCount, target } = args

  const redirect = config.handoffPhone ? redirectText(config.handoffPhone, messages) : null

  // Only the run that flips the flag goes on, so concurrent inbounds
  // can't send the link twice.
  const { data: paused, error } = await db
    .from('conversations')
    .update({
      ai_autoreply_disabled: true,
      ai_handoff_summary: buildHandoffSummary({ messages, replyCount }),
    })
    .eq('id', target.conversationId)
    .eq('ai_autoreply_disabled', false)
    .select('assigned_agent_id')
  if (error) throw error
  if (!paused?.length) return
  // Someone took the thread over meanwhile: don't send their customer away.
  if (paused[0].assigned_agent_id) return

  if (config.handoffAgentId) {
    const { error: assignError } = await db
      .from('conversations')
      .update({ assigned_agent_id: config.handoffAgentId })
      .eq('id', target.conversationId)
      .is('assigned_agent_id', null)
    if (assignError) console.error('[ai handoff] assign failed:', assignError)
  }

  if (!redirect) return
  try {
    await engineSendText({ ...target, text: redirect, aiGenerated: true })
  } catch (err) {
    // An assigned agent was notified and has the thread. With nobody
    // assigned, un-pause so the customer's next message tries again.
    if (!config.handoffAgentId) {
      await db
        .from('conversations')
        .update({ ai_autoreply_disabled: false })
        .eq('id', target.conversationId)
    }
    throw err
  }
}

function redirectText(phone: string, messages: ChatMessage[]): string {
  const t = getT('Handoff')
  const last = lastCustomerMessage(messages)
  const opening = t('redirectOpening') + (last ? t('redirectLast', { message: last }) : '')
  return t('redirect', { link: whatsappUrl(phone, opening) })
}
