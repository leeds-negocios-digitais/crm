import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_SCHEDULE } from './slots'
import { createCalendarTools, type CalendarDeps } from './tools'

const now = () => new Date('2026-12-17T11:00:00Z')
const ctx = { accountId: 'acc', conversationId: 'conv', contactId: 'contact' }
const start = '2026-12-18T10:00:00-03:00'

/** Chainable stand-in for the Supabase query builder; records filters. */
function fakeDb(results: { data?: unknown; error?: { code?: string; message: string } | null }[]) {
  const calls: [string, ...unknown[]][] = []
  const queue = [...results]
  const builder: Record<string, unknown> = new Proxy(
    {},
    {
      get(_, prop: string) {
        if (prop === 'then') {
          const next = queue.shift() ?? { data: null, error: null }
          return (ok: (v: unknown) => unknown) => ok({ error: null, ...next })
        }
        return (...args: unknown[]) => {
          calls.push([prop, ...args])
          return builder
        }
      },
    },
  )
  return { db: { from: (t: string) => (calls.push(['from', t]), builder) }, calls }
}

function setup(results: Parameters<typeof fakeDb>[0]) {
  const google = {
    freeBusy: vi.fn().mockResolvedValue([]),
    insertEvent: vi.fn().mockResolvedValue('evt-1'),
    patchEvent: vi.fn().mockResolvedValue(undefined),
    deleteEvent: vi.fn().mockResolvedValue(undefined),
  }
  const { db, calls } = fakeDb(results)
  const tools = createCalendarTools({
    db: db as unknown as CalendarDeps['db'],
    schedule: DEFAULT_SCHEDULE,
    appointmentName: 'Visita',
    google,
    contact: { name: 'Ana', phone: '5551999990000' },
    userId: 'user',
    now,
  })
  const run = (name: string, input: unknown) => tools.find((t) => t.name === name)!.run(input, ctx)
  return { google, calls, run }
}

describe('calendar tools', () => {
  it('books with the contact data from the database, not from the model', async () => {
    const { google, run } = setup([{ data: [] }, { data: { name: 'Ana', email: 'ana@x.com' } }, { data: { id: 'ap-1' } }])
    await run('book_appointment', { inicio: start })
    expect(google.insertEvent.mock.calls[0][0].summary).toBe('Visita — Ana')
    expect(google.insertEvent.mock.calls[0][0].description).toContain('5551999990000')
  })

  it('invites the customer by email', async () => {
    const { google, run } = setup([{ data: [] }, { data: { name: 'Ana', email: 'ana@x.com' } }, { data: { id: 'ap-1' } }])
    await run('book_appointment', { inicio: start })
    expect(google.insertEvent.mock.calls[0][0].attendee).toBe('ana@x.com')
  })

  it('asks for the email before booking, unless the customer refused', async () => {
    const asked = setup([{ data: [] }, { data: { name: 'Ana', email: null } }])
    await expect(asked.run('book_appointment', { inicio: start })).rejects.toThrow('e-mail')
    expect(asked.google.insertEvent).not.toHaveBeenCalled()
    const refused = setup([{ data: [] }, { data: { name: 'Ana', email: null } }, { data: { id: 'ap-1' } }])
    await refused.run('book_appointment', { inicio: start, sem_email: true })
    expect(refused.google.insertEvent).toHaveBeenCalled()
  })

  it('keeps links and markup out of the invite title', async () => {
    const { google, run } = setup([{ data: [] }, { data: { name: 'Ganhe R$ 500: http://x.co\n<b>', email: 'a@x.com' } }, { data: { id: 'ap-1' } }])
    await run('book_appointment', { inicio: start })
    expect(google.insertEvent.mock.calls[0][0].summary).not.toMatch(/[:/<$\n]|\.co/)
  })

  it('puts what was collected in the invite, without staff notes or links', async () => {
    const { google, calls, run } = setup([
      { data: [] },
      { data: { name: 'Ana Souza', email: 'ana@x.com', company: 'Imob Sul' } },
      { data: { id: 'ap-1' } },
      { data: [
        { note_text: 'Informado no WhatsApp\nCidade: Canoas' },
        { note_text: 'Cliente difícil, cobrar caro' },
        { note_text: 'Informado no WhatsApp\nObservações: 80 leads por mês, ver http://x.co' },
      ] },
    ])
    await run('book_appointment', { inicio: start })
    const { description } = google.insertEvent.mock.calls[0][0]
    for (const text of ['Ana Souza', 'Imob Sul', '5551999990000', 'Cidade: Canoas', '80 leads por mês']) {
      expect(description).toContain(text)
    }
    expect(description).not.toContain('difícil')
    expect(description).not.toContain('http')
    expect(calls).toContainEqual(['eq', 'contact_id', 'contact'])
  })

  it('saves contact data only on this contact, extras as a note', async () => {
    const { calls, run } = setup([])
    await run('save_contact_info', { email: 'ana@x.com', cidade: 'Canoas' })
    expect(calls).toContainEqual(['update', { email: 'ana@x.com' }])
    expect(calls).toContainEqual(['eq', 'id', 'contact'])
    expect(calls).toContainEqual(['eq', 'account_id', 'acc'])
    expect(calls).toContainEqual(['insert', { account_id: 'acc', contact_id: 'contact', user_id: 'user', note_text: 'Informado no WhatsApp\nCidade: Canoas' }])
  })

  it('refuses a second future appointment for the same contact', async () => {
    const { google, run } = setup([{ data: [{ id: 'ap-0' }] }])
    await expect(run('book_appointment', { inicio: start })).rejects.toThrow('reschedule_appointment')
    expect(google.insertEvent).not.toHaveBeenCalled()
  })

  it('looks for busy time beyond the grid by the buffer', async () => {
    const { google, run } = setup([])
    await run('list_available_slots', { data_inicio: '2026-12-18', data_fim: '2026-12-18' })
    expect(google.freeBusy).toHaveBeenCalledWith('2026-12-18T11:50:00.000Z', '2026-12-18T21:00:00.000Z')
  })

  it('refuses a start outside the grid', async () => {
    const { google, run } = setup([])
    await expect(run('book_appointment', { inicio: '2026-12-18T12:00:00-03:00' })).rejects.toThrow()
    expect(google.insertEvent).not.toHaveBeenCalled()
  })

  it('refuses a slot that became busy or was claimed by another conversation', async () => {
    const busy = setup([])
    busy.google.freeBusy.mockResolvedValue([{ start: '2026-12-18T13:00:00Z', end: '2026-12-18T13:20:00Z' }])
    await expect(busy.run('book_appointment', { inicio: start })).rejects.toThrow()

    const claimed = setup([{ data: [] }, { error: { code: '23505', message: 'dup' } }])
    await expect(claimed.run('book_appointment', { inicio: start })).rejects.toThrow()
    expect(claimed.google.insertEvent).not.toHaveBeenCalled()
  })

  it('releases the claim when Google fails', async () => {
    const { google, calls, run } = setup([{ data: [] }, { data: { name: 'Ana', email: 'ana@x.com' } }, { data: { id: 'ap-1' } }])
    google.insertEvent.mockRejectedValue(new Error('boom'))
    await expect(run('book_appointment', { inicio: start })).rejects.toThrow('boom')
    expect(calls.some(([m]) => m === 'delete')).toBe(true)
  })

  it('only cancels an appointment of this contact', async () => {
    const { google, calls, run } = setup([{ data: null }])
    await expect(run('cancel_appointment', { id: '2f1c7a52-0000-4000-8000-000000000000' })).rejects.toThrow()
    expect(calls).toContainEqual(['eq', 'contact_id', 'contact'])
    expect(calls).toContainEqual(['eq', 'account_id', 'acc'])
    expect(calls).toContainEqual(['gte', 'starts_at', now().toISOString()])
    expect(google.deleteEvent).not.toHaveBeenCalled()
  })
})
