import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { runAgent, toToolSpecs } from './loop';
import { defineTool, type StepResult, type ToolContext } from './types';

const ctx: ToolContext = {
  accountId: 'acc',
  conversationId: 'conv',
  contactId: 'contact',
};

const addTag = defineTool({
  name: 'add_tag',
  description: 'Tag the contact',
  schema: z.object({ tag: z.string().min(1) }),
  risk: 'low',
  run: vi.fn(async (input: { tag: string }, c: ToolContext) => ({
    ok: true,
    tag: input.tag,
    contact: c.contactId,
  })),
});

const usage = { promptTokens: 10, completionTokens: 5, totalTokens: 15 };

function scripted(...results: StepResult[]) {
  const step = vi.fn();
  for (const r of results) step.mockResolvedValueOnce(r);
  return step;
}

describe('runAgent', () => {
  it('returns the text when the model calls no tool', async () => {
    const step = scripted({ text: 'Olá!', toolCalls: [], usage });
    const res = await runAgent({
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'oi' }],
      tools: [addTag],
      ctx,
      step,
    });
    expect(res).toMatchObject({
      text: 'Olá!',
      stopReason: 'done',
      steps: 1,
      executions: [],
    });
    expect(res.usage).toEqual(usage);
  });

  it('runs a tool with the trusted context, feeds the result back and sums usage', async () => {
    const step = scripted(
      {
        text: '',
        toolCalls: [{ id: 't1', name: 'add_tag', input: { tag: 'vip' } }],
        usage,
      },
      { text: 'Pronto.', toolCalls: [], usage }
    );
    const res = await runAgent({
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'me marca vip' }],
      tools: [addTag],
      ctx,
      step,
    });

    expect(addTag.run).toHaveBeenCalledWith({ tag: 'vip' }, ctx);
    expect(res.text).toBe('Pronto.');
    expect(res.executions).toEqual([
      expect.objectContaining({
        name: 'add_tag',
        isError: false,
        output: { ok: true, tag: 'vip', contact: 'contact' },
      }),
    ]);
    expect(res.usage).toEqual({
      promptTokens: 20,
      completionTokens: 10,
      totalTokens: 30,
    });

    const second = step.mock.calls[1][0].messages;
    expect(second.at(-2)).toMatchObject({
      role: 'assistant',
      toolCalls: [{ id: 't1' }],
    });
    expect(second.at(-1)).toMatchObject({
      role: 'tool',
      toolCallId: 't1',
      isError: false,
    });
  });

  it('rejects invalid input without running the tool', async () => {
    const run = vi.fn();
    const tool = { ...addTag, run };
    const step = scripted(
      {
        text: '',
        toolCalls: [{ id: 't1', name: 'add_tag', input: { tag: '' } }],
        usage: null,
      },
      { text: 'ok', toolCalls: [], usage: null }
    );
    const res = await runAgent({
      systemPrompt: 's',
      messages: [],
      tools: [tool],
      ctx,
      step,
    });
    expect(run).not.toHaveBeenCalled();
    expect(res.executions[0].isError).toBe(true);
  });

  it('reports an unknown tool and a throwing tool as errors instead of crashing', async () => {
    const boom = {
      ...addTag,
      name: 'boom',
      run: vi.fn().mockRejectedValue(new Error('db down')),
    };
    const step = scripted(
      {
        text: '',
        toolCalls: [
          { id: 'a', name: 'nope', input: {} },
          { id: 'b', name: 'boom', input: { tag: 'x' } },
        ],
        usage: null,
      },
      { text: 'desculpe', toolCalls: [], usage: null }
    );
    const res = await runAgent({
      systemPrompt: 's',
      messages: [],
      tools: [boom],
      ctx,
      step,
    });
    expect(res.executions.map((e) => e.isError)).toEqual([true, true]);
    expect(res.text).toBe('desculpe');
  });

  it('stops after maxSteps when the model keeps calling tools', async () => {
    const step = vi
      .fn()
      .mockResolvedValue({
        text: '',
        toolCalls: [{ id: 't', name: 'add_tag', input: { tag: 'a' } }],
        usage: null,
      });
    const res = await runAgent({
      systemPrompt: 's',
      messages: [],
      tools: [addTag],
      ctx,
      step,
      maxSteps: 3,
    });
    expect(step).toHaveBeenCalledTimes(3);
    expect(res.stopReason).toBe('max_steps');
    expect(res.text).toBe('');
  });

  it('passes the remaining budget to each model call as its timeout', async () => {
    let t = 0;
    const step = vi.fn().mockImplementation(async () => {
      t += 5_000;
      return t < 10_000
        ? {
            text: '',
            toolCalls: [{ id: 't', name: 'add_tag', input: { tag: 'a' } }],
            usage: null,
          }
        : { text: 'ok', toolCalls: [], usage: null };
    });
    await runAgent({
      systemPrompt: 's',
      messages: [],
      tools: [addTag],
      ctx,
      step,
      deadlineMs: 20_000,
      now: () => t,
    });
    expect(step.mock.calls.map((c) => c[0].timeoutMs)).toEqual([
      20_000, 15_000,
    ]);
  });

  it('stops at the deadline before calling the model again', async () => {
    let t = 0;
    const step = vi.fn().mockImplementation(async () => {
      t += 15_000;
      return {
        text: '',
        toolCalls: [{ id: 't', name: 'add_tag', input: { tag: 'a' } }],
        usage: null,
      };
    });
    const res = await runAgent({
      systemPrompt: 's',
      messages: [],
      tools: [addTag],
      ctx,
      step,
      deadlineMs: 20_000,
      now: () => t,
    });
    expect(step).toHaveBeenCalledTimes(2);
    expect(res.stopReason).toBe('deadline');
  });
});

describe('toToolSpecs', () => {
  it('turns zod schemas into JSON Schema', () => {
    const [spec] = toToolSpecs([addTag]);
    expect(spec).toMatchObject({
      name: 'add_tag',
      parameters: {
        type: 'object',
        properties: { tag: { type: 'string' } },
        required: ['tag'],
      },
    });
  });
});
