import type { SupabaseClient } from '@supabase/supabase-js'
import { recordAiActions } from '@/lib/ai/agent/audit'
import { runAgent } from '@/lib/ai/agent/loop'
import type { AgentResult, ToolContext } from '@/lib/ai/agent/types'
import { makeStep } from '@/lib/ai/agent/providers'
import { parseGeneration } from '@/lib/ai/generate'
import type { AiConfig, AiUsage, ChatMessage, GenerateResult } from '@/lib/ai/types'
import { decrypt } from '@/lib/whatsapp/encryption'
import { GoogleAuthError, googleCalendar, isGoogleConfigured, type GoogleCalendar } from './google'
import { formatSlot, offsetIso, type Schedule } from './slots'
import { createCalendarTools } from './tools'

export interface CalendarConfigRow {
  refresh_token: string
  calendar_id: string
  timezone: string
  duration_min: number
  buffer_min: number
  min_notice_min: number
  max_days: number
  weekdays: number[]
  hours: [string, string][]
}

export function toSchedule(row: CalendarConfigRow): Schedule {
  return {
    timezone: row.timezone,
    durationMin: row.duration_min,
    bufferMin: row.buffer_min,
    minNoticeMin: row.min_notice_min,
    maxDays: row.max_days,
    weekdays: row.weekdays,
    hours: row.hours,
  }
}

/** The account's calendar, or null when the bot can't use one. */
export async function loadCalendar(db: SupabaseClient, accountId: string): Promise<CalendarConfigRow | null> {
  if (!isGoogleConfigured()) return null
  const { data, error } = await db.from('calendar_configs').select('*').eq('account_id', accountId).maybeSingle()
  if (error) {
    console.error('[calendar] config load failed:', error.message)
    return null
  }
  return (data as CalendarConfigRow | null) ?? null
}

export function calendarPrompt(
  schedule: Schedule,
  upcoming: { id: string; starts_at: string }[],
  now: Date,
): string {
  const booked = upcoming.length
    ? upcoming.map((a) => `- id ${a.id}: ${formatSlot(new Date(a.starts_at), schedule.timezone)}`).join('\n')
    : 'nenhum'
  return [
    'Agenda: you DO have access to the calendar through the tools. This overrides any business instruction saying you cannot see or book the schedule.',
    `Now: ${formatSlot(now, schedule.timezone)} (${offsetIso(now, schedule.timezone)}, ${schedule.timezone}).`,
    'Offer only times returned by list_available_slots. Book only after the customer picks one. Before cancelling, ask the customer to confirm. Never say something is booked, moved or cancelled unless the tool call succeeded.',
    `This customer's upcoming appointments:\n${booked}`,
  ].join('\n')
}

// Sent only when the model can't write the reply itself.
function changeNotice(output: unknown): string | null {
  const o = output as { marcado?: { texto: string }; remarcado_para?: { texto: string }; cancelado?: boolean }
  if (o?.marcado) return `Pronto! Demonstração marcada para ${o.marcado.texto}.`
  if (o?.remarcado_para) return `Pronto! Demonstração remarcada para ${o.remarcado_para.texto}.`
  if (o?.cancelado) return 'Pronto! Demonstração cancelada.'
  return null
}

/**
 * Auto-reply with calendar tools. Same result shape as `generateReply`,
 * so the caller's handoff path stays the only one.
 */
export async function generateCalendarReply(args: {
  db: SupabaseClient
  calendar: CalendarConfigRow
  config: AiConfig
  systemPrompt: string
  messages: ChatMessage[]
  accountId: string
  conversationId: string
  contactId: string
}): Promise<GenerateResult> {
  const { db, calendar, config, messages, accountId, conversationId, contactId } = args
  const schedule = toSchedule(calendar)
  const now = new Date()

  const [{ data: contact }, { data: upcoming }] = await Promise.all([
    db.from('contacts').select('name, phone').eq('id', contactId).eq('account_id', accountId).single(),
    db
      .from('appointments')
      .select('id, starts_at')
      .eq('account_id', accountId)
      .eq('contact_id', contactId)
      .neq('status', 'cancelled')
      .gte('starts_at', now.toISOString())
      .order('starts_at'),
  ])
  if (!contact) throw new Error('contact not found')

  // A revoked grant can't be worked around by the model: remember it and
  // force the handoff below.
  let broken = false
  const real = googleCalendar(decrypt(calendar.refresh_token), calendar.calendar_id)
  const guard = async <T>(call: Promise<T>): Promise<T> => {
    try {
      return await call
    } catch (err) {
      if (err instanceof GoogleAuthError) {
        broken = true
        await db
          .from('calendar_configs')
          .update({ last_error: 'auth', updated_at: new Date().toISOString() })
          .eq('account_id', accountId)
      }
      throw err
    }
  }
  const google: GoogleCalendar = {
    freeBusy: (a, b) => guard(real.freeBusy(a, b)),
    insertEvent: (e) => guard(real.insertEvent(e)),
    patchEvent: (a, b, c) => guard(real.patchEvent(a, b, c)),
    deleteEvent: (a) => guard(real.deleteEvent(a)),
  }

  // Calendar changes already made: the customer must hear about them even
  // if the model then times out or fails.
  const changes: string[] = []
  const tools = createCalendarTools({ db, schedule, google, contact }).map((tool) => ({
    ...tool,
    run: async (input: unknown, ctx: ToolContext) => {
      const output = await tool.run(input, ctx)
      const notice = changeNotice(output)
      if (notice) changes.push(notice)
      return output
    },
  }))
  const confirmation = (usage: AiUsage | null): GenerateResult => ({ text: changes.join('\n'), handoff: false, usage })

  let result: AgentResult
  try {
    result = await runAgent({
      systemPrompt: `${args.systemPrompt}\n\n${calendarPrompt(schedule, upcoming ?? [], now)}`,
      messages,
      tools,
      ctx: { accountId, conversationId, contactId },
      step: makeStep(config),
    })
  } catch (err) {
    if (changes.length === 0) throw err
    console.error('[calendar] model failed after a calendar change:', err)
    return confirmation(null)
  }
  await recordAiActions(db, { accountId, conversationId, executions: result.executions })
  if (changes.length > 0 && (result.stopReason !== 'done' || !result.text)) {
    return confirmation(result.usage)
  }

  const reply = parseGeneration(result.text, result.usage)
  return broken || result.stopReason !== 'done' ? { ...reply, text: '', handoff: true } : reply
}
