import { z } from 'zod';
import type { AiUsage } from '../types';
import type {
  AgentMessage,
  AgentResult,
  AgentTool,
  StepResult,
  ToolCall,
  ToolContext,
  ToolExecution,
  ToolSpec,
} from './types';

export const DEFAULT_MAX_STEPS = 5;
export const DEFAULT_DEADLINE_MS = 20_000;

export interface StepRequest {
  systemPrompt: string;
  messages: AgentMessage[];
  tools: ToolSpec[];
  /** Time left in the agent budget; caps this one provider call. */
  timeoutMs?: number;
}

export interface RunAgentArgs {
  systemPrompt: string;
  messages: AgentMessage[];
  tools: AgentTool[];
  ctx: ToolContext;
  /** One model call (see `providers.ts`). Injected so the loop stays testable. */
  step: (req: StepRequest) => Promise<StepResult>;
  maxSteps?: number;
  deadlineMs?: number;
  now?: () => number;
}

/** Zod schemas → provider-neutral JSON Schema declarations. */
export function toToolSpecs(tools: AgentTool[]): ToolSpec[] {
  return tools.map((t) => {
    const parameters = {
      ...(z.toJSONSchema(t.schema) as Record<string, unknown>),
    };
    delete parameters.$schema;
    return { name: t.name, description: t.description, parameters };
  });
}

/**
 * Call the model, run any tools it asks for, feed the results back, and
 * repeat until it answers in plain text — or a limit trips. Never throws
 * for a tool failure: the error goes back to the model as a tool result
 * so it can recover or hand off. Provider errors (`step` rejecting)
 * propagate to the caller, which already owns the handoff path.
 */
export async function runAgent(args: RunAgentArgs): Promise<AgentResult> {
  const {
    systemPrompt,
    tools,
    ctx,
    step,
    maxSteps = DEFAULT_MAX_STEPS,
    deadlineMs = DEFAULT_DEADLINE_MS,
    now = Date.now,
  } = args;
  const specs = toToolSpecs(tools);
  const byName = new Map(tools.map((t) => [t.name, t]));
  const started = now();

  let messages = [...args.messages];
  let usage: AiUsage | null = null;
  const executions: ToolExecution[] = [];

  for (let steps = 1; steps <= maxSteps; steps++) {
    const timeoutMs = Math.max(1, deadlineMs - (now() - started));
    const result = await step({
      systemPrompt,
      messages,
      tools: specs,
      timeoutMs,
    });
    usage = addUsage(usage, result.usage);

    if (result.toolCalls.length === 0) {
      return {
        text: result.text.trim(),
        stopReason: 'done',
        executions,
        usage,
        steps,
      };
    }

    const toolMessages: AgentMessage[] = [];
    for (const call of result.toolCalls) {
      const exec = await execute(call, byName.get(call.name), ctx, now);
      executions.push(exec);
      toolMessages.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content: JSON.stringify(exec.output),
        isError: exec.isError,
      });
    }
    messages = [
      ...messages,
      { role: 'assistant', content: result.text, toolCalls: result.toolCalls },
      ...toolMessages,
    ];

    if (steps < maxSteps && now() - started >= deadlineMs) {
      return { text: '', stopReason: 'deadline', executions, usage, steps };
    }
  }

  return {
    text: '',
    stopReason: 'max_steps',
    executions,
    usage,
    steps: maxSteps,
  };
}

async function execute(
  call: ToolCall,
  tool: AgentTool | undefined,
  ctx: ToolContext,
  now: () => number
): Promise<ToolExecution> {
  const t0 = now();
  const done = (output: unknown, isError: boolean): ToolExecution => ({
    name: call.name,
    input: call.input,
    output,
    isError,
    durationMs: now() - t0,
  });

  if (!tool) return done({ error: `Unknown tool: ${call.name}` }, true);

  const parsed = tool.schema.safeParse(call.input);
  if (!parsed.success) {
    return done(
      { error: 'Invalid input', issues: z.treeifyError(parsed.error) },
      true
    );
  }

  try {
    return done(await tool.run(parsed.data, ctx), false);
  } catch (err) {
    return done(
      { error: err instanceof Error ? err.message : String(err) },
      true
    );
  }
}

function addUsage(a: AiUsage | null, b: AiUsage | null): AiUsage | null {
  if (!a) return b;
  if (!b) return a;
  return {
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    totalTokens: a.totalTokens + b.totalTokens,
  };
}
