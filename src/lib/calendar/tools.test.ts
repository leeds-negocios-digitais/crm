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
    google,
    contact: { name: 'Ana', phone: '5551999990000' },
    now,
  })
  const run = (name: string, input: unknown) => tools.find((t) => t.name === name)!.run(input, ctx)
  return { google, calls, run }
}

describe('calendar tools', () => {
  it('books with the contact data from the database, not from the model', async () => {
    const { google, run } = setup([{ data: [] }, { data: { id: 'ap-1' } }])
    await run('book_appointment', { inicio: start })
    expect(google.insertEvent.mock.calls[0][0].summary).toContain('Ana')
    expect(google.insertEvent.mock.calls[0][0].description).toContain('5551999990000')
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
    const { google, calls, run } = setup([{ data: [] }, { data: { id: 'ap-1' } }])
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
