import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { AiConfig } from './types'

// Shared, hoisted mock state so the module mocks can close over it.
const h = vi.hoisted(() => ({
  loadAiConfig: vi.fn(),
  buildConversationContext: vi.fn(),
  retrieveKnowledge: vi.fn(),
  generateReply: vi.fn(),
  engineSendText: vi.fn(),
  engineSendMedia: vi.fn(),
  loadAiFiles: vi.fn(),
  engineSendInteractiveList: vi.fn(),
  loadAccountMetaCredentials: vi.fn(),
  sendTypingIndicator: vi.fn(),
  state: {
    conv: null as Record<string, unknown> | null,
    autoResponders: [] as { id: string }[],
    claim: true as boolean,
    paused: [] as { assigned_agent_id: string | null }[],
    updatePayload: null as Record<string, unknown> | null,
    updates: [] as { payload: Record<string, unknown>; isNull: string[] }[],
    rpcCalls: [] as { name: string; args: unknown }[],
    latestInbound: [] as { message_id: string }[],
    recentMessages: [] as { id: string }[],
  },
}))

vi.mock('./config', () => ({ loadAiConfig: h.loadAiConfig }))
vi.mock('./context', () => ({ buildConversationContext: h.buildConversationContext }))
vi.mock('./knowledge', () => ({ retrieveKnowledge: h.retrieveKnowledge }))
vi.mock('./files', async (actual) => ({
  ...(await actual<typeof import('./files')>()),
  loadAiFiles: h.loadAiFiles,
}))
vi.mock('./generate', () => ({ generateReply: h.generateReply }))
vi.mock('@/lib/flows/meta-send', () => ({
  engineSendText: h.engineSendText,
  engineSendMedia: h.engineSendMedia,
  engineSendInteractiveList: h.engineSendInteractiveList,
  loadAccountMetaCredentials: h.loadAccountMetaCredentials,
}))
vi.mock('@/lib/whatsapp/meta-api', () => ({
  sendTypingIndicator: h.sendTypingIndicator,
}))
vi.mock('./admin-client', () => ({
  supabaseAdmin: () => ({
    from: (table: string) => {
      if (table === 'automations') {
        // .select().eq().eq().in().limit() → active auto-responders
        const chain = {
          select: () => chain,
          eq: () => chain,
          in: () => chain,
          limit: () =>
            Promise.resolve({ data: h.state.autoResponders, error: null }),
        }
        return chain
      }
      if (table === 'messages') {
        let columns = ''
        const chain = {
          select: (c: string) => {
            columns = c
            return chain
          },
          eq: () => chain,
          order: () => chain,
          gte: () => chain,
          lt: () => chain,
          limit: () =>
            Promise.resolve({
              data:
                columns === 'created_at'
                  ? [{ created_at: '2026-12-21T12:00:00Z' }]
                  : columns === 'id'
                    ? h.state.recentMessages
                    : h.state.latestInbound,
              error: null,
            }),
        }
        return chain
      }
      // conversations
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: () =>
              Promise.resolve({ data: h.state.conv, error: null }),
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          h.state.updatePayload = { ...h.state.updatePayload, ...payload }
          const record = { payload, isNull: [] as string[] }
          h.state.updates.push(record)
          const result = Promise.resolve({ error: null })
          const filter = Object.assign(result, {
            is: (column: string) => {
              record.isNull.push(column)
              return result
            },
            // runHandoff's one-time pause: .eq().eq().select()
            eq: () => ({
              select: () =>
                Promise.resolve({ data: h.state.paused, error: null }),
              // the 24 h reset: .eq().eq().is()
              is: () => Promise.resolve({ error: null }),
            }),
          })
          return { eq: () => filter }
        },
      }
    },
    rpc: (name: string, args: unknown) => {
      h.state.rpcCalls.push({ name, args })
      return Promise.resolve({ data: h.state.claim, error: null })
    },
  }),
}))

import { dispatchInboundToAiReply } from './auto-reply'

const ARGS = {
  accountId: 'acct-1',
  conversationId: 'conv-1',
  contactId: 'contact-1',
  configOwnerUserId: 'user-1',
  inboundMessageId: 'wamid.inbound-1',
}

function aiConfig(overrides: Partial<AiConfig> = {}): AiConfig {
  return {
    provider: 'openai',
    model: 'gpt-test',
    baseUrl: null,
    apiKey: 'sk-test',
    systemPrompt: null,
    isActive: true,
    autoReplyEnabled: true,
    autoReplyMaxPerConversation: 3,
    handoffAgentId: null,
    handoffPhone: null,
    embeddingsApiKey: null,
    ...overrides,
  }
}

beforeEach(() => {
  h.state.conv = {
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 0,
  }
  h.state.autoResponders = []
  h.state.claim = true
  h.state.paused = [{ assigned_agent_id: null }]
  h.state.updatePayload = null
  h.state.updates = []
  h.state.rpcCalls = []
  h.state.latestInbound = [{ message_id: 'wamid.inbound-1' }]
  h.state.recentMessages = [{ id: 'm0' }]
  h.loadAiConfig.mockResolvedValue(aiConfig())
  h.buildConversationContext.mockResolvedValue([{ role: 'user', content: 'hi' }])
  h.retrieveKnowledge.mockResolvedValue([])
  h.generateReply.mockResolvedValue({ text: 'Hello!', handoff: false })
  h.engineSendText.mockResolvedValue({ whatsapp_message_id: 'm1' })
  h.engineSendMedia.mockReset().mockResolvedValue({ whatsapp_message_id: 'm2' })
  h.loadAiFiles.mockResolvedValue([])
  h.loadAccountMetaCredentials.mockResolvedValue({
    phoneNumberId: 'pn-1',
    accessToken: 'tok',
  })
  h.sendTypingIndicator.mockResolvedValue(undefined)
})

describe('dispatchInboundToAiReply — eligibility gates', () => {
  it('claims a slot and sends on the happy path', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toEqual([
      {
        name: 'claim_ai_reply_slot',
        args: { conversation_id: 'conv-1', max_replies: 3 },
      },
    ])
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
  })

  it('grounds the reply in retrieved knowledge', async () => {
    h.retrieveKnowledge.mockResolvedValue(['Returns accepted within 30 days.'])
    await dispatchInboundToAiReply(ARGS)
    expect(h.retrieveKnowledge).toHaveBeenCalled()
    const systemPrompt = h.generateReply.mock.calls[0][0].systemPrompt as string
    expect(systemPrompt).toContain('Returns accepted within 30 days.')
  })

  it('stands down when an active message-level automation exists', async () => {
    h.state.autoResponders = [{ id: 'auto-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('does not send when the atomic slot claim loses the race', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    // It still attempts the claim, but the send is skipped.
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when the slot claim is refused after a human takeover', async () => {
    h.state.claim = false
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.state.rpcCalls).toHaveLength(1)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('leaves the reply to the newer run when another inbound arrived', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-2' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('replies when the triggering inbound is still the latest', async () => {
    h.state.latestInbound = [{ message_id: 'wamid.inbound-1' }]
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('skips when AI is off / not configured', async () => {
    h.loadAiConfig.mockResolvedValue(null)
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when auto-reply is disabled for the account', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('skips when a human agent is assigned', async () => {
    h.state.conv = {
      assigned_agent_id: 'agent-9',
      ai_autoreply_disabled: false,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })

  it('skips when auto-reply was disabled on this conversation', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: true,
      ai_reply_count: 0,
    }
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('hands off without answering when the per-conversation cap is reached', async () => {
    h.state.conv = {
      assigned_agent_id: null,
      ai_autoreply_disabled: false,
      ai_reply_count: 3,
    }
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.updatePayload).toMatchObject({
      ai_autoreply_disabled: true,
      assigned_agent_id: 'agent-7',
    })
  })

  it('skips when there is nothing to reply to', async () => {
    h.buildConversationContext.mockResolvedValue([])
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — typing indicator (#527)', () => {
  it('shows "typing…" on the inbound wamid before calling the LLM', async () => {
    await dispatchInboundToAiReply(ARGS)
    expect(h.loadAccountMetaCredentials).toHaveBeenCalledWith(
      expect.anything(),
      'acct-1',
    )
    expect(h.sendTypingIndicator).toHaveBeenCalledTimes(1)
    expect(h.sendTypingIndicator).toHaveBeenCalledWith({
      phoneNumberId: 'pn-1',
      accessToken: 'tok',
      messageId: 'wamid.inbound-1',
    })
    // Ordering: the indicator goes out while the customer waits on the
    // model, not after the reply is already generated.
    const typingOrder = h.sendTypingIndicator.mock.invocationCallOrder[0]
    const llmOrder = h.generateReply.mock.invocationCallOrder[0]
    expect(typingOrder).toBeLessThan(llmOrder)
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('still sends the reply when the indicator request fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.sendTypingIndicator.mockRejectedValue(new Error('Meta API error: 400'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply).toHaveBeenCalledTimes(1)
    expect(h.engineSendText).toHaveBeenCalledWith(
      expect.objectContaining({ conversationId: 'conv-1', text: 'Hello!' }),
    )
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('typing indicator failed'),
      expect.any(Error),
    )
    warn.mockRestore()
  })

  it('still sends the reply when the WhatsApp credentials cannot be loaded', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    h.loadAccountMetaCredentials.mockRejectedValue(
      new Error('WhatsApp not configured for this account'),
    )
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('skips the indicator when no inbound wamid is supplied', async () => {
    const { inboundMessageId: _omit, ...legacyArgs } = ARGS
    void _omit
    await dispatchInboundToAiReply(legacyArgs)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledTimes(1)
  })

  it('does not fire when a gate short-circuits before the LLM', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ autoReplyEnabled: false }))
    await dispatchInboundToAiReply(ARGS)
    expect(h.sendTypingIndicator).not.toHaveBeenCalled()
    expect(h.loadAccountMetaCredentials).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — handoff', () => {
  it('disables auto-reply, writes a summary, and does not send on handoff', async () => {
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).not.toHaveBeenCalled()
    expect(h.state.rpcCalls).toHaveLength(0)
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
    expect(h.state.updatePayload?.ai_handoff_summary).toContain(
      'AI agent handed off',
    )
    // No handoff target configured → conversation left unassigned.
    expect(h.state.updatePayload).not.toHaveProperty('assigned_agent_id')
  })

  it('routes to the configured handoff agent on handoff', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updatePayload).toMatchObject({
      ai_autoreply_disabled: true,
      assigned_agent_id: 'agent-7',
    })
  })

  it('assigns the handoff agent only while the thread is still unassigned', async () => {
    h.loadAiConfig.mockResolvedValue(aiConfig({ handoffAgentId: 'agent-7' }))
    h.generateReply.mockResolvedValue({ text: '', handoff: true })
    await dispatchInboundToAiReply(ARGS)
    const pause = h.state.updates.find((u) => 'ai_autoreply_disabled' in u.payload)
    const assign = h.state.updates.find((u) => 'assigned_agent_id' in u.payload)
    expect(pause?.payload).not.toHaveProperty('assigned_agent_id')
    expect(pause?.isNull).toEqual([])
    expect(assign?.payload).toEqual({ assigned_agent_id: 'agent-7' })
    expect(assign?.isNull).toEqual(['assigned_agent_id'])
  })

  describe('with a handoff WhatsApp', () => {
    beforeEach(() => {
      h.loadAiConfig.mockResolvedValue(aiConfig({ handoffPhone: '5551999990000' }))
      h.generateReply.mockResolvedValue({ text: '', handoff: true })
    })

    it('sends the customer the link when the model hands off', async () => {
      await dispatchInboundToAiReply(ARGS)
      expect(h.engineSendText).toHaveBeenCalledTimes(1)
      const { text, conversationId } = h.engineSendText.mock.calls[0][0]
      expect(conversationId).toBe('conv-1')
      const link = new URL(text.match(/https:\S+/)[0])
      expect(link.pathname).toBe('/5551999990000')
      expect(link.searchParams.get('text')).toContain('“hi”')
    })

    it('sends the link when the cap is reached', async () => {
      h.state.conv = { assigned_agent_id: null, ai_autoreply_disabled: false, ai_reply_count: 3 }
      await dispatchInboundToAiReply(ARGS)
      expect(h.generateReply).not.toHaveBeenCalled()
      expect(h.engineSendText.mock.calls[0][0].text).toContain('https://wa.me/5551999990000')
    })

    it('sends it only once when two messages race', async () => {
      h.state.paused = []
      await dispatchInboundToAiReply(ARGS)
      expect(h.engineSendText).not.toHaveBeenCalled()
    })

    it('survives an emoji at the cut of a long message', async () => {
      h.buildConversationContext.mockResolvedValue([{ role: 'user', content: '🙂'.repeat(300) }])
      await dispatchInboundToAiReply(ARGS)
      expect(h.engineSendText).toHaveBeenCalledTimes(1)
    })

    it('un-pauses when the link cannot be sent, so the next message retries', async () => {
      h.engineSendText.mockRejectedValueOnce(new Error('Meta down'))
      await dispatchInboundToAiReply(ARGS)
      expect(h.state.updates.at(-1)?.payload).toEqual({ ai_autoreply_disabled: false })
    })

    it('does not send the customer away from a human who took over', async () => {
      h.state.paused = [{ assigned_agent_id: 'agent-9' }]
      await dispatchInboundToAiReply(ARGS)
      expect(h.engineSendText).not.toHaveBeenCalled()
    })
  })
})

describe('dispatchInboundToAiReply — formatting and slot list', () => {
  it('sends offered slots as a selectable list', async () => {
    h.generateReply.mockResolvedValue({ text: 'Escolha:', handoff: false, slots: [{ inicio: '2026-12-18T10:00:00-03:00', texto: 'x' }] })
    h.engineSendInteractiveList.mockResolvedValue({ whatsapp_message_id: 'm2' })
    await dispatchInboundToAiReply(ARGS)
    const sent = h.engineSendInteractiveList.mock.calls[0][0]
    expect(sent.sections[0].rows).toEqual([{ id: 'slot:2026-12-18T10:00:00-03:00', title: 'Sex 18/12 às 10:00' }])
    expect(h.engineSendText).not.toHaveBeenCalled()
  })

  it('converts markdown to WhatsApp formatting', async () => {
    h.generateReply.mockResolvedValue({ text: '## Planos\n**Piloto**', handoff: false })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Planos\n*Piloto*' }))
  })
})

describe('dispatchInboundToAiReply — media', () => {
  it('asks for text without calling the model, even with no text history', async () => {
    h.buildConversationContext.mockResolvedValue([])
    h.generateReply.mockClear()
    await dispatchInboundToAiReply({ ...ARGS, media: true })
    expect(h.generateReply).not.toHaveBeenCalled()
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: expect.stringContaining('escrever') }))
    expect(h.state.rpcCalls).toHaveLength(1)
  })

  it('stays quiet when a human owns the thread', async () => {
    h.state.conv = { assigned_agent_id: 'agent-1', ai_autoreply_disabled: false, ai_reply_count: 0 }
    h.engineSendText.mockClear()
    await dispatchInboundToAiReply({ ...ARGS, media: true })
    expect(h.engineSendText).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — limit restarts after 24 h of silence', () => {
  const RESET = { ai_reply_count: 0, ai_autoreply_disabled: false, ai_handoff_summary: null }
  const conv = (over: Record<string, unknown> = {}) => ({
    assigned_agent_id: null,
    ai_autoreply_disabled: false,
    ai_reply_count: 3,
    ai_handoff_summary: null,
    ...over,
  })

  it('answers a returning customer instead of transferring them', async () => {
    h.state.conv = conv()
    h.state.recentMessages = []
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updates.map((u) => u.payload)).toEqual([RESET])
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello!' }))
  })

  it('keeps the limit while the conversation is still going', async () => {
    h.state.conv = conv()
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updates.map((u) => u.payload)).not.toContainEqual(RESET)
    expect(h.generateReply).not.toHaveBeenCalled()
  })

  it('lifts the pause the limit itself caused', async () => {
    h.state.conv = conv({ ai_autoreply_disabled: true, ai_handoff_summary: 'note' })
    h.state.recentMessages = []
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendText).toHaveBeenCalledWith(expect.objectContaining({ text: 'Hello!' }))
  })

  it.each([
    ['staff paused it', { ai_autoreply_disabled: true }],
    ['the customer asked for a person', { ai_autoreply_disabled: true, ai_handoff_summary: 'note', ai_reply_count: 1 }],
    ['a person owns the thread', { assigned_agent_id: 'agent-1' }],
  ])('stays quiet when %s', async (_, over) => {
    h.state.conv = conv(over)
    h.state.recentMessages = []
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updates).toEqual([])
    expect(h.engineSendText).not.toHaveBeenCalled()
  })
})

describe('dispatchInboundToAiReply — files', () => {
  const PORTFOLIO = {
    name: 'Portfólio',
    description: 'Serviços em inox',
    filename: 'Portfólio.pdf',
    url: '/api/media/flow-media/account-a/1-p.pdf',
    sent: false,
  }
  beforeEach(() => h.loadAiFiles.mockResolvedValue([PORTFOLIO]))

  it('sends the text, then the file the model chose', async () => {
    h.generateReply.mockResolvedValue({ text: 'Segue nosso portfólio:\n\n[[FILE:1]]', handoff: false })
    await dispatchInboundToAiReply(ARGS)
    expect(h.generateReply.mock.lastCall![0].systemPrompt).toContain('1. Portfólio')
    expect(h.engineSendText).toHaveBeenLastCalledWith(expect.objectContaining({ text: 'Segue nosso portfólio:' }))
    expect(h.engineSendMedia).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ kind: 'document', link: PORTFOLIO.url, filename: 'Portfólio.pdf', accountId: 'acct-1', aiGenerated: true }),
    )
  })

  it('hands off when the file cannot be sent', async () => {
    h.generateReply.mockResolvedValue({ text: 'Segue: [[FILE:1]]', handoff: false })
    h.engineSendMedia.mockRejectedValue(new Error('meta'))
    await dispatchInboundToAiReply(ARGS)
    expect(h.state.updatePayload).toMatchObject({ ai_autoreply_disabled: true })
  })

  it('sends no file when the slot claim is lost', async () => {
    h.state.claim = false
    h.generateReply.mockResolvedValue({ text: 'Segue: [[FILE:1]]', handoff: false })
    await dispatchInboundToAiReply(ARGS)
    expect(h.engineSendMedia).not.toHaveBeenCalled()
  })
})
