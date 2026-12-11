import { AiError, type AiConfig } from '../types';
import { MAX_OUTPUT_TOKENS, aiRequestTimeoutMs } from '../defaults';
import {
  normalizeUsage,
  providerHttpError,
  toNetworkError,
} from '../providers/shared';
import { postOpenAiCompatible } from '../providers/openai-compatible';
import type { StepRequest } from './loop';
import type { AgentMessage, StepResult, ToolCall, ToolSpec } from './types';

// ============================================================
// Tool-calling adapters: AgentMessage[] <-> each provider's wire format.
// The pure mappers are exported for tests; `makeStep` does the I/O.
// ============================================================

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';

// ---------- Anthropic ----------

type AnthropicBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | {
      type: 'tool_result';
      tool_use_id: string;
      content: string;
      is_error: boolean;
    };

interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: AnthropicBlock[];
}

/** Anthropic wants alternating roles starting with `user`; tool results
 *  travel as `tool_result` blocks inside a user turn. Same-role turns are
 *  merged so consecutive results land in one message. */
export function toAnthropicMessages(
  messages: AgentMessage[]
): AnthropicMessage[] {
  const out: AnthropicMessage[] = [];
  for (const m of messages) {
    const role = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks: AnthropicBlock[] =
      m.role === 'tool'
        ? [
            {
              type: 'tool_result',
              tool_use_id: m.toolCallId,
              content: m.content,
              is_error: m.isError,
            },
          ]
        : [
            ...(m.content ? [{ type: 'text' as const, text: m.content }] : []),
            ...(m.role === 'assistant'
              ? (m.toolCalls ?? []).map((c) => ({
                  type: 'tool_use' as const,
                  id: c.id,
                  name: c.name,
                  input: c.input,
                }))
              : []),
          ];
    if (blocks.length === 0) continue;
    const last = out.at(-1);
    if (last?.role === role) {
      out[out.length - 1] = { role, content: [...last.content, ...blocks] };
    } else {
      out.push({ role, content: blocks });
    }
  }
  while (out[0]?.role === 'assistant') out.shift();
  return out.length > 0
    ? out
    : [
        {
          role: 'user',
          content: [
            {
              type: 'text',
              text: '(The customer has not sent a message yet.)',
            },
          ],
        },
      ];
}

export function toAnthropicTools(tools: ToolSpec[]) {
  return tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.parameters,
  }));
}

interface AnthropicResponse {
  content?: {
    type?: string;
    text?: string;
    id?: string;
    name?: string;
    input?: unknown;
  }[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

export function fromAnthropic(data: AnthropicResponse | null): StepResult {
  const blocks = data?.content ?? [];
  return {
    text: blocks
      .filter((b) => b.type === 'text' && typeof b.text === 'string')
      .map((b) => b.text)
      .join('')
      .trim(),
    toolCalls: blocks
      .filter((b) => b.type === 'tool_use' && b.id && b.name)
      .map((b) => ({ id: b.id!, name: b.name!, input: b.input ?? {} })),
    usage: normalizeUsage({
      prompt: data?.usage?.input_tokens,
      completion: data?.usage?.output_tokens,
    }),
  };
}

// ---------- OpenAI (and OpenAI-compatible) ----------

export function toOpenAiMessages(
  systemPrompt: string,
  messages: AgentMessage[]
) {
  return [
    { role: 'system', content: systemPrompt },
    ...messages.map((m) => {
      if (m.role === 'tool')
        return { role: 'tool', tool_call_id: m.toolCallId, content: m.content };
      if (m.role === 'assistant' && m.toolCalls?.length) {
        return {
          role: 'assistant',
          content: m.content,
          tool_calls: m.toolCalls.map((c) => ({
            id: c.id,
            type: 'function',
            function: { name: c.name, arguments: JSON.stringify(c.input) },
          })),
        };
      }
      return { role: m.role, content: m.content };
    }),
  ];
}

export function toOpenAiTools(tools: ToolSpec[]) {
  return tools.map((t) => ({
    type: 'function',
    function: {
      name: t.name,
      description: t.description,
      parameters: t.parameters,
    },
  }));
}

interface OpenAiResponse {
  choices?: {
    message?: {
      content?: string | null;
      tool_calls?: {
        id?: string;
        type?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export function fromOpenAi(data: OpenAiResponse | null): StepResult {
  const message = data?.choices?.[0]?.message;
  const toolCalls: ToolCall[] = (message?.tool_calls ?? [])
    .filter((c) => c.id && c.function?.name)
    .map((c) => ({
      id: c.id!,
      name: c.function!.name!,
      input: parseArgs(c.function?.arguments),
    }));
  return {
    text: (message?.content ?? '').trim(),
    toolCalls,
    usage: normalizeUsage({
      prompt: data?.usage?.prompt_tokens,
      completion: data?.usage?.completion_tokens,
      total: data?.usage?.total_tokens,
    }),
  };
}

/** Malformed JSON is passed through as the raw string so the tool's zod
 *  schema rejects it and the model gets a validation error back. */
function parseArgs(raw: string | undefined): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

// ---------- I/O ----------

/** Build the `step` function `runAgent` calls, for the account's provider. */
export function makeStep(
  config: AiConfig
): (req: StepRequest) => Promise<StepResult> {
  return async ({ systemPrompt, messages, tools, timeoutMs: budget }) => {
    const timeoutMs = Math.min(aiRequestTimeoutMs(), budget ?? Infinity);
    switch (config.provider) {
      case 'anthropic': {
        const res = await send(
          ANTHROPIC_URL,
          'Anthropic',
          timeoutMs,
          {
            'x-api-key': config.apiKey,
            'anthropic-version': ANTHROPIC_VERSION,
          },
          {
            model: config.model,
            system: systemPrompt,
            max_tokens: MAX_OUTPUT_TOKENS,
            messages: toAnthropicMessages(messages),
            ...(tools.length ? { tools: toAnthropicTools(tools) } : {}),
          }
        );
        return fromAnthropic(res as AnthropicResponse);
      }
      case 'openai': {
        const res = await send(
          OPENAI_URL,
          'OpenAI',
          timeoutMs,
          { Authorization: `Bearer ${config.apiKey}` },
          {
            model: config.model,
            messages: toOpenAiMessages(systemPrompt, messages),
            max_completion_tokens: MAX_OUTPUT_TOKENS,
            ...(tools.length ? { tools: toOpenAiTools(tools) } : {}),
          }
        );
        return fromOpenAi(res as OpenAiResponse);
      }
      case 'openai_compatible': {
        const res = await postOpenAiCompatible({
          baseUrl: config.baseUrl,
          apiKey: config.apiKey,
          timeoutMs,
          body: {
            model: config.model,
            messages: toOpenAiMessages(systemPrompt, messages),
            max_tokens: MAX_OUTPUT_TOKENS,
            ...(tools.length ? { tools: toOpenAiTools(tools) } : {}),
          },
        });
        if (!res.ok)
          throw await providerHttpError('OpenAI-compatible provider', res);
        return fromOpenAi(
          (await res.json().catch(() => null)) as OpenAiResponse | null
        );
      }
      default:
        throw new AiError(`Unsupported AI provider: ${config.provider}`, {
          code: 'unsupported_provider',
          status: 400,
        });
    }
  };
}

async function send(
  url: string,
  provider: string,
  timeoutMs: number,
  headers: Record<string, string>,
  body: Record<string, unknown>
): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw toNetworkError(err);
  }
  if (!res.ok) throw await providerHttpError(provider, res);
  return res.json().catch(() => null);
}
