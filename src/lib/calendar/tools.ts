import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { defineTool, type AgentTool, type ToolContext } from '@/lib/ai/agent/types'
import type { GoogleCalendar } from './google'
import { formatSlot, freeSlots, gridSlots, isValidStart, offsetIso, pickSlots, type Busy, type Schedule } from './slots'

export interface CalendarDeps {
  db: SupabaseClient
  schedule: Schedule
  /** What the business calls it: "Visita", "Orçamento"... */
  appointmentName: string
  google: GoogleCalendar
  /** From the contacts table — never from the model. */
  contact: { name: string | null; phone: string }
  /** Author of the contact notes (the account's WhatsApp config owner). */
  userId: string
  now?: () => Date
}

const day = z.iso.date().describe('YYYY-MM-DD')
const instant = z.iso.datetime({ offset: true }).describe('Valor `inicio` devolvido por list_available_slots')

/** Customer-controlled names end up in an e-mail sent by the business: letters only, no links. */
function safeName(name: string | null | undefined): string {
  return (name ?? '')
    .replace(/\S*(:\/\/|www\.|\.[a-z]{2,}\b)\S*/gi, ' ')
    .replace(/[^\p{L}\p{M}' -]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
}

/** Marks the notes the bot wrote: only these go into the invite, which the customer also reads. */
const NOTE_HEADER = 'Informado no WhatsApp'
const noLinks = (text: string) => text.replace(/\S*(:\/\/|www\.)\S*/gi, '').trim()

export function createCalendarTools(deps: CalendarDeps): AgentTool[] {
  const { db, schedule, appointmentName, google, contact, userId, now = () => new Date() } = deps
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
      description: 'Lista até 6 horários livres entre duas datas.',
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
      name: 'save_contact_info',
      description: 'Salva os dados que o cliente informou. Chame assim que ele disser qualquer um deles.',
      risk: 'low',
      schema: z.object({
        nome: z.string().trim().min(1).max(120).optional(),
        email: z.email().max(254).optional(),
        empresa: z.string().trim().min(1).max(120).optional(),
        cidade: z.string().trim().min(1).max(120).optional(),
        endereco: z.string().trim().min(1).max(300).optional(),
        observacoes: z.string().trim().min(1).max(1000).optional().describe('O que o cliente procura e outros detalhes úteis'),
      }),
      async run({ nome, email, empresa, cidade, endereco, observacoes }, ctx) {
        const fields = Object.fromEntries(
          Object.entries({ email, company: empresa }).filter(([, v]) => v),
        )
        if (Object.keys(fields).length) {
          const { error } = await db.from('contacts').update(fields).eq('id', ctx.contactId).eq('account_id', ctx.accountId)
          if (error) throw new Error(error.message)
        }
        const note = Object.entries({ Nome: nome, Cidade: cidade, Endereço: endereco, Observações: observacoes })
          .filter(([, v]) => v)
          .map(([k, v]) => `${k}: ${v}`)
          .join('\n')
        if (note) {
          const { error } = await db
            .from('contact_notes')
            .insert({ account_id: ctx.accountId, contact_id: ctx.contactId, user_id: userId, note_text: `${NOTE_HEADER}\n${note}` })
          if (error) throw new Error(error.message)
        }
        return { salvo: true }
      },
    }),
    defineTool({
      name: 'book_appointment',
      description: 'Marca o horário e envia o convite por e-mail. Só use depois de o cliente escolher o horário.',
      risk: 'medium',
      schema: z.object({
        inicio: instant,
        sem_email: z.boolean().optional().describe('true só se o cliente se recusou a informar o e-mail'),
      }),
      async run({ inicio, sem_email }, ctx) {
        const start = new Date(inicio)
        // One upcoming appointment per contact, so a chat can't fill the calendar.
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
        // Read now: save_contact_info may have run a moment ago.
        const found = await db
          .from('contacts')
          .select('name, email, company')
          .eq('id', ctx.contactId)
          .eq('account_id', ctx.accountId)
          .maybeSingle()
        const person = found.data as { name: string | null; email: string | null; company: string | null } | null
        const email = person?.email?.trim() || undefined
        if (!email && !sem_email) {
          throw new Error('Peça o e-mail para enviar o convite e salve com save_contact_info antes de marcar.')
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
          const notes = await db
            .from('contact_notes')
            .select('note_text')
            .eq('account_id', ctx.accountId)
            .eq('contact_id', ctx.contactId)
            .order('created_at')
          const collected = ((notes.data ?? []) as { note_text: string }[])
            .filter((n) => n.note_text.startsWith(`${NOTE_HEADER}\n`))
            .flatMap((n) => n.note_text.split('\n').slice(1))
          // The latest "Nome:" is what the customer said; the profile name is the fallback.
          const stated = collected.findLast((line) => line.startsWith('Nome: '))?.slice(6)
          const details = [
            `Nome: ${safeName(stated || person?.name || contact.name) || '-'}`,
            person?.company ? `Empresa: ${noLinks(person.company)}` : '',
            `Telefone: ${contact.phone}`,
            ...new Set(collected.filter((line) => !line.startsWith('Nome: ')).map(noLinks)),
          ].filter(Boolean)
          const eventId = await google.insertEvent({
            summary: `${appointmentName} — ${safeName(person?.name || contact.name) || contact.phone}`,
            description: ['Agendado pelo assistente no WhatsApp.', '', ...details].join('\n').slice(0, 4000),
            start: start.toISOString(),
            end: end(start).toISOString(),
            attendee: email,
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
        return { id, marcado: describe(start), convite_enviado_para: email }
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
