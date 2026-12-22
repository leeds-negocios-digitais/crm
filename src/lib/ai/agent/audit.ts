import type { SupabaseClient } from '@supabase/supabase-js'
import type { ToolExecution } from './types'

/**
 * Append every tool the agent ran to `ai_actions`. Like `logAiUsage`, it
 * NEVER throws: the audit trail must not fail a reply the customer is
 * waiting on. Pass the service-role client (no `authenticated` INSERT
 * policy exists).
 */
export async function recordAiActions(
  db: SupabaseClient,
  args: { accountId: string; conversationId: string; executions: ToolExecution[] },
): Promise<void> {
  if (args.executions.length === 0) return
  try {
    const { error } = await db.from('ai_actions').insert(
      args.executions.map((e) => ({
        account_id: args.accountId,
        conversation_id: args.conversationId,
        tool: e.name,
        input: e.input,
        output: e.output,
        is_error: e.isError,
        duration_ms: e.durationMs,
      })),
    )
    if (error) console.error('[ai actions] insert failed:', error)
  } catch (err) {
    console.error('[ai actions] insert threw:', err)
  }
}
