import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/webhooks/pinned-fetch', () => ({
  pinnedFetch: (url: string, init: RequestInit) => globalThis.fetch(url, init),
  isBlockedDestinationError: () => false,
}));
import { makeStep } from './providers';
import { AiError, type AiConfig } from '../types';
import type { ToolSpec } from './types';

const base: AiConfig = {
  provider: 'openai',
  model: 'm',
  baseUrl: null,
  apiKey: 'sk-test',
  systemPrompt: null,
  isActive: true,
  autoReplyEnabled: true,
  autoReplyMaxPerConversation: 5,
  handoffAgentId: null,
  handoffPhone: null,
  embeddingsApiKey: null,
};
const tools: ToolSpec[] = [
  { name: 'add_tag', description: 'd', parameters: { type: 'object' } },
];
const req = {
  systemPrompt: 'sys',
  messages: [{ role: 'user' as const, content: 'oi' }],
  tools,
};

function mockFetch(body: unknown, status = 200) {
  const fetchMock = vi.fn(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const sent = (m: ReturnType<typeof mockFetch>) => ({
  url: m.mock.calls[0][0],
  headers: m.mock.calls[0][1].headers as Record<string, string>,
  body: JSON.parse(m.mock.calls[0][1].body as string),
});

afterEach(() => vi.unstubAllGlobals());

describe('makeStep', () => {
  it('Anthropic: right URL, headers, tools and max_tokens', async () => {
    const f = mockFetch({
      content: [{ type: 'tool_use', id: 't', name: 'add_tag', input: {} }],
    });
    const res = await makeStep({ ...base, provider: 'anthropic' })(req);
    const { url, headers, body } = sent(f);
    expect(url).toBe('https://api.anthropic.com/v1/messages');
    expect(headers).toMatchObject({
      'x-api-key': 'sk-test',
      'anthropic-version': '2023-06-01',
    });
    expect(body).toMatchObject({
      model: 'm',
      system: 'sys',
      tools: [{ name: 'add_tag', input_schema: { type: 'object' } }],
    });
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(res.toolCalls).toEqual([{ id: 't', name: 'add_tag', input: {} }]);
  });

  it('OpenAI: bearer auth, function tools and max_completion_tokens', async () => {
    const f = mockFetch({ choices: [{ message: { content: 'oi' } }] });
    const res = await makeStep(base)(req);
    const { url, headers, body } = sent(f);
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
    expect(headers.Authorization).toBe('Bearer sk-test');
    expect(body.tools).toEqual([
      {
        type: 'function',
        function: {
          name: 'add_tag',
          description: 'd',
          parameters: { type: 'object' },
        },
      },
    ]);
    expect(body.max_completion_tokens).toBeGreaterThan(0);
    expect(body.max_tokens).toBeUndefined();
    expect(res.text).toBe('oi');
  });

  it('OpenAI-compatible: posts to the guarded endpoint with max_tokens', async () => {
    const f = mockFetch({ choices: [{ message: { content: 'oi' } }] });
    await makeStep({
      ...base,
      provider: 'openai_compatible',
      baseUrl: 'https://8.8.8.8/v1',
    })(req);
    const { url, body } = sent(f);
    expect(url).toBe('https://8.8.8.8/v1/chat/completions');
    expect(body.max_tokens).toBeGreaterThan(0);
    expect(body.tools).toHaveLength(1);
  });

  it('omits tools when there are none', async () => {
    const f = mockFetch({ choices: [{ message: { content: 'oi' } }] });
    await makeStep(base)({ ...req, tools: [] });
    expect(sent(f).body.tools).toBeUndefined();
  });

  it('turns a non-2xx response into an AiError', async () => {
    mockFetch({ error: { message: 'bad key' } }, 401);
    await expect(makeStep(base)(req)).rejects.toMatchObject({
      code: 'invalid_key',
    });
    await expect(makeStep(base)(req)).rejects.toBeInstanceOf(AiError);
  });

  it('caps the request timeout at the time left in the agent budget', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    mockFetch({ choices: [{ message: { content: 'oi' } }] });
    await makeStep(base)({ ...req, timeoutMs: 1234 });
    expect(timeout).toHaveBeenCalledWith(1234);
    timeout.mockRestore();
  });
});
