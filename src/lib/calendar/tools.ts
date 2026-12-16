import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { defineTool, type AgentTool, type ToolContext } from '@/lib/ai/agent/types'
import type { GoogleCalendar } from './google'
import { formatSlot, freeSlots, gridSlots, isValidStart, offsetIso, pickSlots, type Busy, type Schedule } from './slots'

export interface CalendarDeps {
  db: SupabaseClient
  schedule: Schedule
  google: GoogleCalendar
  /** From the contacts table — never from the model. */
  contact: { name: string | null; phone: string }
  now?: () => Date
}

const day = z.iso.date().describe('YYYY-MM-DD')
const instant = z.iso.datetime({ offset: true }).describe('Valor `inicio` devolvido por list_available_slots')

export function createCalendarTools(deps: CalendarDeps): AgentTool[] {
  const { db, schedule, google, contact, now = () => new Date() } = deps
  const end = (start: Date) => new Date(start.getTime() + schedule.durationMin * 60_000)
  const describe = (at: Date) => ({ inicio: offsetIso(at, schedule.timezone), texto: formatSlot(at, schedule.timezone) })
  const taken = 'Esse horário não está mais livre. Consulte list_available_slots de novo.'

  async function assertFree(start: Date, ignore?: Busy) {
    if (!isValidStart(schedule, start, now())) throw new Error('Horário fora da agenda. Use um de list_available_slots.')
    const margin = schedule.bufferMin * 60_000
    const busy = await google.freeBusy(
      new Date(start.getTime() - margin).toISOString(),
      new Date(end(start).getTime() + margin).toISOString(),
    )
    // When moving an appointment, its own block doesn't count against it.
    const others = busy.filter(
      (b) => !ignore || Date.parse(b.start) !== Date.parse(ignore.start) || Date.parse(b.end) !== Date.parse(ignore.end),
    )
    if (freeSlots([start], others, schedule).length === 0) throw new Error(taken)
  }

  async function own(id: string, ctx: ToolContext) {
    const { data } = await db
      .from('appointments')
      .select('id, google_event_id, starts_at, ends_at')
      .eq('id', id)
      .eq('account_id', ctx.accountId)
      .eq('contact_id', ctx.contactId)
      .neq('status', 'cancelled')
      .gte('starts_at', now().toISOString())
      .maybeSingle()
    if (!data?.google_event_id) throw new Error('Compromisso não encontrado para este cliente.')
    return data as { id: string; google_event_id: string; starts_at: string; ends_at: string }
  }

  return [
    defineTool({
      name: 'list_available_slots',
      description: 'Lista até 6 horários livres para demonstração entre duas datas.',
      risk: 'none',
      schema: z.object({ data_inicio: day, data_fim: day }),
      async run({ data_inicio, data_fim }) {
        const grid = gridSlots(schedule, data_inicio, data_fim, now())
        if (grid.length === 0) return { horarios: [] }
        const margin = schedule.bufferMin * 60_000
        const busy = await google.freeBusy(
          new Date(grid[0].getTime() - margin).toISOString(),
          new Date(end(grid[grid.length - 1]).getTime() + margin).toISOString(),
        )
        return { horarios: pickSlots(freeSlots(grid, busy, schedule), schedule.timezone).map(describe) }
      },
    }),
    defineTool({
      name: 'book_appointment',
      description: 'Marca a demonstração. Só use depois de o cliente escolher o horário.',
      risk: 'medium',
      schema: z.object({ inicio: instant }),
      async run({ inicio }, ctx) {
        const start = new Date(inicio)
        // One upcoming demo per contact, so a chat can't fill the calendar.
        // ponytail: checked in code; two simultaneous messages can still get
        // two. Lock per contact if that ever shows up.
        const upcoming = await db
          .from('appointments')
          .select('id')
          .eq('account_id', ctx.accountId)
          .eq('contact_id', ctx.contactId)
          .neq('status', 'cancelled')
          .gte('starts_at', now().toISOString())
        if (upcoming.error) throw new Error(upcoming.error.message)
        if (upcoming.data?.length) {
          throw new Error('Este cliente já tem um horário marcado. Para mudar, use reschedule_appointment.')
        }
        await assertFree(start)
        // Claim the slot first: a unique index stops two conversations
        // from booking the same start at once.
        const { data, error } = await db
          .from('appointments')
          .insert({
            account_id: ctx.accountId,
            contact_id: ctx.contactId,
            conversation_id: ctx.conversationId,
            starts_at: start.toISOString(),
            ends_at: end(start).toISOString(),
          })
          .select('id')
          .single()
        if (error) throw new Error(error.code === '23505' ? taken : error.message)
        const id = (data as { id: string }).id
        try {
          const eventId = await google.insertEvent({
            summary: `Demonstração — ${contact.name || contact.phone}`,
            description: `Agendado pelo assistente no WhatsApp.\nTelefone: ${contact.phone}`,
            start: start.toISOString(),
            end: end(start).toISOString(),
          })
          const saved = await db.from('appointments').update({ google_event_id: eventId }).eq('id', id)
          if (saved.error) {
            await google.deleteEvent(eventId)
            throw new Error(saved.error.message)
          }
        } catch (err) {
          await db.from('appointments').delete().eq('id', id)
          throw err
        }
        return { id, marcado: describe(start) }
      },
    }),
    defineTool({
      name: 'reschedule_appointment',
      description: 'Muda o horário de um compromisso deste cliente.',
      risk: 'medium',
      schema: z.object({ id: z.uuid(), novo_inicio: instant }),
      async run({ id, novo_inicio }, ctx) {
        const current = await own(id, ctx)
        const start = new Date(novo_inicio)
        await assertFree(start, { start: current.starts_at, end: current.ends_at })
        const move = (from: string, to: string, status: string) =>
          db.from('appointments').update({ starts_at: from, ends_at: to, status }).eq('id', id)
        const claim = await move(start.toISOString(), end(start).toISOString(), 'rescheduled')
        if (claim.error) throw new Error(claim.error.code === '23505' ? taken : claim.error.message)
        try {
          await google.patchEvent(current.google_event_id, start.toISOString(), end(start).toISOString())
        } catch (err) {
          await move(current.starts_at, current.ends_at, 'scheduled')
          throw err
        }
        return { id, remarcado_para: describe(start) }
      },
    }),
    defineTool({
      name: 'cancel_appointment',
      description: 'Cancela um compromisso deste cliente. Confirme com o cliente antes.',
      risk: 'medium',
      schema: z.object({ id: z.uuid() }),
      async run({ id }, ctx) {
        const current = await own(id, ctx)
        await google.deleteEvent(current.google_event_id)
        const { error } = await db.from('appointments').update({ status: 'cancelled' }).eq('id', id)
        if (error) throw new Error(error.message)
        return { id, cancelado: true }
      },
    }),
  ]
}
