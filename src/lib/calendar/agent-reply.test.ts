import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runAgent, type RunAgentArgs } from '@/lib/ai/agent/loop'
import { calendarPrompt, generateCalendarReply } from './agent-reply'
import { DEFAULT_SCHEDULE } from './slots'
import { calendarSettingsSchema } from './settings'

vi.mock('@/lib/ai/agent/loop', () => ({ runAgent: vi.fn() }))
vi.mock('@/lib/ai/agent/audit', () => ({ recordAiActions: vi.fn() }))
vi.mock('@/lib/ai/agent/providers', () => ({ makeStep: vi.fn() }))
vi.mock('@/lib/whatsapp/encryption', () => ({ decrypt: () => 'token' }))
vi.mock('./tools', () => ({
  createCalendarTools: () => [
    { name: 'book_appointment', risk: 'medium', run: async () => ({ marcado: { texto: 'sexta às 10:00' } }) },
    { name: 'list_available_slots', risk: 'none', run: async () => ({ horarios: [{ inicio: '2026-12-18T10:00:00-03:00', texto: 'x' }] }) },
  ],
}))

const chain: Record<string, unknown> = new Proxy(
  {},
  {
    get: (_, p: string) =>
      p === 'then'
        ? (ok: (v: unknown) => unknown) => ok({ data: { name: 'Ana', phone: '55' }, error: null })
        : p === 'order'
          ? async () => ({ data: [], error: null })
          : () => chain,
  },
)

const reply = () =>
  generateCalendarReply({
    db: { from: () => chain } as never,
    calendar: { appointment_name: 'Orçamento', refresh_token: 'x', calendar_id: 'primary', timezone: 'America/Sao_Paulo', duration_min: 20, buffer_min: 10, min_notice_min: 120, max_days: 14, weekdays: [1], hours: [['09:00', '12:00']] },
    config: {} as never,
    systemPrompt: 'x',
    messages: [],
    accountId: 'a',
    conversationId: 'c',
    contactId: 'k',
    userId: 'u',
  })

const book = (args: RunAgentArgs) => args.tools[0].run({}, args.ctx)

describe('generateCalendarReply', () => {
  beforeEach(() => {
    vi.mocked(runAgent).mockReset()
  })

  it('confirms a booking even when the model never answers', async () => {
    vi.mocked(runAgent).mockImplementation(async (args) => {
      await book(args)
      throw new Error('timeout')
    })
    const result = await reply()
    expect(result.handoff).toBe(false)
    expect(result.text).toContain('Orçamento: *sexta às 10:00*')
    expect(result.text).not.toContain('Demonstração')
  })

  it('returns the offered slots so they can be sent as a list', async () => {
    vi.mocked(runAgent).mockImplementation(async (args) => {
      await args.tools[1].run({}, args.ctx)
      return { text: 'Escolha:', stopReason: 'done', executions: [], usage: null } as never
    })
    expect((await reply()).slots).toHaveLength(1)
  })

  it('allows one calendar change per turn', async () => {
    vi.mocked(runAgent).mockImplementation(async (args) => {
      await book(args)
      await expect(book(args)).rejects.toThrow('atendente')
      return { text: 'ok', stopReason: 'done', executions: [], usage: null } as never
    })
    await reply()
  })

  it('propagates the error when nothing changed', async () => {
    vi.mocked(runAgent).mockRejectedValue(new Error('timeout'))
    await expect(reply()).rejects.toThrow('timeout')
  })
})

describe('appointment name', () => {
  it('tells the model what the business calls it, with no sales-specific questions', () => {
    const prompt = calendarPrompt(DEFAULT_SCHEDULE, 'Visita', [], new Date())
    expect(prompt).toContain('"Visita"')
    expect(prompt).not.toContain('leads')
  })

  it('must be 1 to 40 characters', () => {
    const name = calendarSettingsSchema.shape.appointment_name
    expect(name.safeParse(' Visita ').data).toBe('Visita')
    expect(name.safeParse('  ').success).toBe(false)
    expect(name.safeParse('x'.repeat(41)).success).toBe(false)
  })
})
