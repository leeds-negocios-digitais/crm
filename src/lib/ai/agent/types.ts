import type { z } from 'zod';
import type { AiUsage } from '../types';

// ============================================================
// Agent (tool-calling) types. Kept apart from `ChatMessage` so the
// existing text-only reply path (`generateReply`) is untouched.
// ============================================================

/** One tool invocation the model asked for. */
export interface ToolCall {
  /** Provider-issued id, echoed back with the result. */
  id: string;
  name: string;
  /** Raw arguments as the model sent them — validated before use. */
  input: unknown;
}

/** A turn in the agent transcript. */
export type AgentMessage =
  | { role: 'user'; content: string }
  | { role: 'assistant'; content: string; toolCalls?: ToolCall[] }
  | {
      role: 'tool';
      toolCallId: string;
      name: string;
      content: string;
      isError: boolean;
    };

/** What one model call returns. */
export interface StepResult {
  text: string;
  toolCalls: ToolCall[];
  usage: AiUsage | null;
}

/** Trusted context a tool runs in. Ids come from the conversation, never
 *  from the model, so a customer can't steer the bot onto another record. */
export interface ToolContext {
  accountId: string;
  conversationId: string;
  contactId: string;
}

export type ToolRisk = 'none' | 'low' | 'medium' | 'high';

export interface AgentTool<S extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  schema: S;
  risk: ToolRisk;
  run: (input: z.infer<S>, ctx: ToolContext) => Promise<unknown>;
}

/** Provider-neutral tool declaration sent to the model. */
export interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

/** One executed tool call, for the audit log. */
export interface ToolExecution {
  name: string;
  input: unknown;
  output: unknown;
  isError: boolean;
  durationMs: number;
}

export type AgentStopReason = 'done' | 'max_steps' | 'deadline';

export interface AgentResult {
  text: string;
  stopReason: AgentStopReason;
  executions: ToolExecution[];
  usage: AiUsage | null;
  steps: number;
}

/**
 * Type a tool against its own schema, then erase the generic so tools
 * with different schemas fit in one `AgentTool[]`. Safe: `runAgent`
 * only calls `run` with the output of `schema.safeParse`.
 */
export function defineTool<S extends z.ZodType>(tool: AgentTool<S>): AgentTool {
  return tool as unknown as AgentTool;
}
