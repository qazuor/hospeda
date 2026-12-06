import type { AiCapabilityRequestBase, AiMessage, AiProviderId, AiUsageStats } from '@repo/schemas';
import type { ZodType } from 'zod';

/**
 * SDK-free tool-calling contract for `AiProvider.runAgent` (HOS-2185 §6.2, R-1).
 *
 * The caller supplies the tools (name, description, Zod input schema and an
 * `execute` callback) and a step cap. Each adapter maps this contract to its
 * vendor SDK's tool API; nothing in this file imports the `ai` SDK, so the
 * engine and the WhatsApp agent stay provider-agnostic.
 *
 * @module ai-core/providers/tool-calling
 */

// ---------------------------------------------------------------------------
// Tool definition
// ---------------------------------------------------------------------------

/**
 * Input object passed to a tool's `execute` callback.
 *
 * @typeParam TInput - The parsed tool input, as produced by `inputSchema`.
 */
export interface AiToolExecuteInput<TInput> {
    /** The tool input the model produced, already validated by `inputSchema`. */
    readonly input: TInput;
}

/**
 * Output object returned by a tool's `execute` callback.
 *
 * `output` is sent back to the model as the tool result. Text written by third
 * parties (guest messages, reviews) must already be delimited as data by the
 * caller (HOS-2184 §6.6) before it lands here.
 */
export interface AiToolExecuteOutput {
    /** The JSON-serialisable tool result handed back to the model. */
    readonly output: unknown;
}

/**
 * A tool the model may call during a `runAgent` loop.
 *
 * `execute` is declared with method syntax on purpose: it keeps a list of
 * differently-typed tools assignable to `readonly AiToolDefinition[]`.
 *
 * @typeParam TInput - The tool input shape described by `inputSchema`.
 *
 * @example
 * ```ts
 * const statsTool: AiToolDefinition<{ listingId: string }> = {
 *   name: 'get_listing_stats',
 *   description: 'Returns the stats of one listing.',
 *   inputSchema: z.object({ listingId: z.string() }),
 *   execute: async ({ input }) => ({ output: await loadStats(input.listingId) }),
 * };
 * ```
 */
export interface AiToolDefinition<TInput = Record<string, unknown>> {
    /** Stable tool name the model uses to call it (e.g. `get_listing_stats`). */
    readonly name: string;
    /** What the tool does, written for the model. */
    readonly description: string;
    /** Zod schema the model's tool input must satisfy. */
    readonly inputSchema: ZodType<TInput>;
    /**
     * Opt-in: the tool's output carries third-party text (guest messages,
     * reviews). The `run-agent` capability then wraps the whole output in the
     * untrusted-data envelope before the model sees it (HOS-2185 §6.2). The
     * tool must return RAW text, not text already wrapped.
     */
    readonly untrustedOutput?: boolean;
    /**
     * Runs the tool. Supplied by the caller; adapters never implement it.
     *
     * A thrown error is recorded as an error tool call and reported to the
     * model; it is never rethrown out of `runAgent`.
     */
    execute(input: AiToolExecuteInput<TInput>): Promise<AiToolExecuteOutput>;
}

// ---------------------------------------------------------------------------
// Records returned by runAgent
// ---------------------------------------------------------------------------

/** Fields shared by every tool-call record. */
interface AiToolCallRecordBase {
    /** Zero-based index of the model step that issued the call. */
    readonly stepIndex: number;
    /** The name of the tool the model called. */
    readonly toolName: string;
    /** The input the model passed to the tool. */
    readonly input: unknown;
}

/**
 * One tool call made during a `runAgent` loop.
 *
 * Discriminated by `status`: a successful call carries `output`, a failed one
 * (unknown tool, invalid input, `execute` threw) carries `error`.
 */
export type AiToolCallRecord =
    | (AiToolCallRecordBase & {
          readonly status: 'success';
          /** The value `execute` returned as `output`. */
          readonly output: unknown;
      })
    | (AiToolCallRecordBase & {
          readonly status: 'error';
          /** A short, model-safe description of the failure. */
          readonly error: string;
      });

/**
 * Usage of one model step inside a `runAgent` loop.
 *
 * Every step is metered on its own (`recordAiUsage`, feature
 * `whatsapp_assistant_step`) and cost ceilings apply per step (spec §6.2).
 */
export interface AiStepUsage {
    /** Zero-based step index. */
    readonly stepIndex: number;
    /** Token usage of this step alone. */
    readonly usage: AiUsageStats;
    /** Why the model stopped this step (e.g. `tool-calls`, `stop`). */
    readonly finishReason: string;
}

/**
 * Event delivered to `RunAgentRequest.onStep` after each model step finishes.
 */
export interface RunAgentStepEvent extends AiStepUsage {
    /** The provider that served the step. */
    readonly provider: AiProviderId;
    /** The model identifier that served the step. */
    readonly model: string;
}

// ---------------------------------------------------------------------------
// runAgent request / response
// ---------------------------------------------------------------------------

/**
 * Input object for `AiProvider.runAgent`.
 *
 * Reuses the shared capability fields (`feature`, `locale`, `model`, `params`)
 * so routing and per-feature configuration work as in the other capabilities.
 */
export interface RunAgentRequest extends AiCapabilityRequestBase {
    /** The resolved system prompt for the agent. */
    readonly system: string;
    /** The conversation history, oldest first, ending with the new user turn. */
    readonly messages: readonly AiMessage[];
    /** The tools the model may call. */
    readonly tools: readonly AiToolDefinition[];
    /** Hard cap on model steps (each tool round-trip is one step). Positive integer. */
    readonly maxSteps: number;
    /**
     * Optional per-step hook, awaited after each model step finishes and
     * before the loop decides whether to continue (metering, HOS-2185 T-006).
     * Providers call it once per step, in order. A rejection propagates.
     */
    readonly onStep?: (event: RunAgentStepEvent) => Promise<void>;
    /**
     * Optional stop predicate, awaited after `onStep` for each step. Resolving
     * `true` ends the loop: no further model call is made. `stepsCompleted` is
     * the number of model steps run so far.
     */
    readonly shouldStop?: (input: { readonly stepsCompleted: number }) => Promise<boolean>;
}

/**
 * Output object of `AiProvider.runAgent`.
 *
 * `finishReason` is `'max-steps'` when the loop stopped at `maxSteps` instead
 * of the model producing a final answer.
 */
export interface RunAgentResponse {
    /** The model's final text answer (may be empty when stopped at the cap). */
    readonly text: string;
    /** Every tool call made, in call order. */
    readonly toolCalls: readonly AiToolCallRecord[];
    /** Per-step usage, in step order. */
    readonly steps: readonly AiStepUsage[];
    /** Usage summed over all steps. */
    readonly usage: AiUsageStats;
    /** The provider that served the loop. */
    readonly provider: AiProviderId;
    /** The model identifier used. */
    readonly model: string;
    /** Why the loop ended (e.g. `stop`, `max-steps`). */
    readonly finishReason: string;
}
