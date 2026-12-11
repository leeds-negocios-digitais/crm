import { describe, expect, it } from 'vitest'
import { fromAnthropic, fromOpenAi, toAnthropicMessages, toOpenAiMessages, toAnthropicTools, toOpenAiTools } from './providers'
import type { AgentMessage, ToolSpec } from './types'

const transcript: AgentMessage[] = [
  { role: 'assistant', content: 'Bem-vindo!' }, // leading assistant: dropped for Anthropic
  { role: 'user', content: 'quero horário amanhã' },
  { role: 'assistant', content: 'Vou ver.', toolCalls: [{ id: 'c1', name: 'list_slots', input: { day: '2026-12-12' } }] },
  { role: 'tool', toolCallId: 'c1', name: 'list_slots', content: '["10:00"]', isError: false },
]

const spec: ToolSpec = { name: 'list_slots', description: 'Free slots', parameters: { type: 'object', properties: {} } }

describe('Anthropic mapping', () => {
  it('maps tool calls to tool_use blocks and results to a user tool_result turn', () => {
    expect(toAnthropicMessages(transcript)).toEqual([
      { role: 'user', content: [{ type: 'text', text: 'quero horário amanhã' }] },
      {
        role: 'assistant',
        content: [
          { type: 'text', text: 'Vou ver.' },
          { type: 'tool_use', id: 'c1', name: 'list_slots', input: { day: '2026-12-12' } },
        ],
      },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'c1', content: '["10:00"]', is_error: false }] },
    ])
  })

  it('declares tools with input_schema', () => {
    expect(toAnthropicTools([spec])).toEqual([{ name: 'list_slots', description: 'Free slots', input_schema: spec.parameters }])
  })

  it('reads text, tool_use blocks and usage', () => {
    const res = fromAnthropic({
      content: [
        { type: 'text', text: 'Um momento' },
        { type: 'tool_use', id: 'x', name: 'list_slots', input: { day: 'd' } },
      ],
      usage: { input_tokens: 3, output_tokens: 2 },
    })
    expect(res).toEqual({
      text: 'Um momento',
      toolCalls: [{ id: 'x', name: 'list_slots', input: { day: 'd' } }],
      usage: { promptTokens: 3, completionTokens: 2, totalTokens: 5 },
    })
  })
})

describe('OpenAI mapping', () => {
  it('maps tool calls to function tool_calls and results to tool messages', () => {
    expect(toOpenAiMessages('sys', transcript)).toEqual([
      { role: 'system', content: 'sys' },
      { role: 'assistant', content: 'Bem-vindo!' },
      { role: 'user', content: 'quero horário amanhã' },
      {
        role: 'assistant',
        content: 'Vou ver.',
        tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_slots', arguments: '{"day":"2026-12-12"}' } }],
      },
      { role: 'tool', tool_call_id: 'c1', content: '["10:00"]' },
    ])
  })

  it('declares tools as functions', () => {
    expect(toOpenAiTools([spec])).toEqual([
      { type: 'function', function: { name: 'list_slots', description: 'Free slots', parameters: spec.parameters } },
    ])
  })

  it('parses tool arguments and keeps malformed JSON as a string (fails validation later)', () => {
    const res = fromOpenAi({
      choices: [{
        message: {
          content: null,
          tool_calls: [
            { id: 'a', type: 'function', function: { name: 'list_slots', arguments: '{"day":"d"}' } },
            { id: 'b', type: 'function', function: { name: 'list_slots', arguments: '{oops' } },
          ],
        },
      }],
      usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
    })
    expect(res.text).toBe('')
    expect(res.toolCalls).toEqual([
      { id: 'a', name: 'list_slots', input: { day: 'd' } },
      { id: 'b', name: 'list_slots', input: '{oops' },
    ])
    expect(res.usage?.totalTokens).toBe(5)
  })
})
