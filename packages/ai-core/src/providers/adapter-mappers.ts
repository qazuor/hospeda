/**
 * Shared mapping utilities for Vercel AI SDK v6 ↔ AiProvider interface.
 *
 * This module is the ONLY place inside `@repo/ai-core` that is allowed to
 * import from `'ai'`. It converts SDK-internal shapes to the platform-agnostic
 * types defined in `@repo/schemas` so that neither the adapter classes nor any
 * upstream code depends directly on the SDK's types.
 *
 * **Import rules**:
 * - MAY import from `'ai'` for type-level SDK shapes.
 * - MUST NOT import from `'@ai-sdk/openai'` or `'@ai-sdk/anthropic'`
 *   (those are adapter-specific concerns).
 * - MUST NOT be imported by the engine or capabilities layers.
 *
 * @module ai-core/providers/adapter-mappers
 */

import type { AiProviderId, AiUsageStats } from '@repo/schemas';
import type { LanguageModelUsage, StepResult, ToolSet } from 'ai';
import { tool, zodSchema } from 'ai';
import { sumUsage } from './sum-usage.js';
import type { AiStepUsage, AiToolCallRecord, AiToolDefinition } from './tool-calling.types.js';
import { ToolExecutionError } from './tool-error.js';

// ---------------------------------------------------------------------------
// Usage mapping
// ---------------------------------------------------------------------------

/**
 * Maps a Vercel AI SDK v6 `LanguageModelUsage` object to the platform-agnostic
 * `AiUsageStats` shape.
 *
 * The SDK v6 uses `inputTokens` / `outputTokens` (both `number | undefined`).
 * `AiUsageStats` uses `promptTokens` / `completionTokens` / `totalTokens`
 * (all `number`, min 0). Undefined SDK values are normalised to 0.
 *
 * @param sdkUsage - The usage object from `generateText` or `streamText` SDK results.
 * @returns Platform-agnostic token-usage statistics.
 *
 * @example
 * ```ts
 * const usage = mapSdkUsage(result.usage);
 * // { promptTokens: 50, completionTokens: 100, totalTokens: 150 }
 * ```
 */
export function mapSdkUsage(sdkUsage: LanguageModelUsage): AiUsageStats {
    const prompt = sdkUsage.inputTokens ?? 0;
    const completion = sdkUsage.outputTokens ?? 0;
    return {
        promptTokens: prompt,
        completionTokens: completion,
        totalTokens: prompt + completion
    };
}

// ---------------------------------------------------------------------------
// Finish reason mapping
// ---------------------------------------------------------------------------

/**
 * Maps a Vercel AI SDK v6 `FinishReason` string to a plain string for the
 * platform-agnostic response.
 *
 * The SDK's `FinishReason` type is already a plain string union
 * (`'stop' | 'length' | 'content-filter' | 'tool-calls' | 'error' | 'other'`),
 * so this is a pass-through. The function exists so callers do not need to
 * import `FinishReason` from `'ai'`.
 *
 * @param finishReason - The finish reason from the SDK result.
 * @returns The same string value, typed as `string` for the agnostic response.
 */
export function mapFinishReason(finishReason: string): string {
    return finishReason;
}

// ---------------------------------------------------------------------------
// Model identifier mapping
// ---------------------------------------------------------------------------

/**
 * Resolves the model string to use in a provider call.
 *
 * If the request carries an explicit `model` override it is used as-is.
 * Otherwise the `defaultModel` (the adapter's configured default) is returned.
 *
 * @param requestModel - Optional model override from the capability request.
 * @param defaultModel - The adapter's default model identifier.
 * @returns The resolved model string.
 */
export function resolveModel(requestModel: string | undefined, defaultModel: string): string {
    return requestModel ?? defaultModel;
}

// ---------------------------------------------------------------------------
// Provider ID constant mapper
// ---------------------------------------------------------------------------

/**
 * Returns the canonical `AiProviderId` for a given adapter.
 *
 * This function exists so the adapters can pass their `id` through without
 * directly asserting the value as `AiProviderId` at call sites that validate
 * the value. Since `AiProviderId` is now `string`, this is a pass-through
 * kept for backwards compatibility and documentation clarity.
 *
 * @param id - The provider identifier string.
 * @returns The same value typed as `AiProviderId`.
 */
export function asProviderId(id: string): AiProviderId {
    return id;
}

// ---------------------------------------------------------------------------
// Tool calling (HOS-2185 §6.2)
// ---------------------------------------------------------------------------

/**
 * Maps the SDK-free tool definitions to a Vercel AI SDK v6 `ToolSet`.
 *
 * Each tool becomes `tool({ description, inputSchema: zodSchema(schema),
 * execute })`, keyed by its name. The SDK validates the model's input against
 * the schema before calling `execute`. An error thrown by the caller's
 * `execute` is rethrown as a {@link ToolExecutionError} whose message is a
 * generic `Tool <name> failed` (the original stays as `cause`, never sent to
 * the model); the SDK records it as a `tool-error` part instead of failing
 * the loop.
 *
 * @param input - The caller's tools.
 * @returns The SDK tool set to pass as `generateText({ tools })`.
 * @throws {Error} When two tools share a name (one would silently shadow the other).
 */
export function toSdkTools(input: { readonly tools: readonly AiToolDefinition[] }): ToolSet {
    const sdkTools: ToolSet = {};
    for (const definition of input.tools) {
        if (Object.hasOwn(sdkTools, definition.name)) {
            throw new Error(`Duplicate tool name: ${definition.name}`);
        }
        sdkTools[definition.name] = tool({
            description: definition.description,
            inputSchema: zodSchema(definition.inputSchema),
            execute: async (toolInput: Record<string, unknown>) => {
                try {
                    const { output } = await definition.execute({ input: toolInput });
                    return output;
                } catch (error) {
                    throw new ToolExecutionError({ toolName: definition.name, cause: error });
                }
            }
        });
    }
    return sdkTools;
}

/** The fields of an SDK step that {@link fromSdkSteps} reads. */
export type SdkAgentStep = Pick<StepResult<ToolSet>, 'content' | 'usage' | 'finishReason'>;

/** Output object of {@link fromSdkSteps}. */
export interface FromSdkStepsResult {
    /** Every tool call that produced a result or an error, in call order. */
    readonly toolCalls: readonly AiToolCallRecord[];
    /** Per-step usage, in step order. */
    readonly steps: readonly AiStepUsage[];
    /** Usage summed over all steps. */
    readonly usage: AiUsageStats;
}

/**
 * Maps the `steps` of an SDK `generateText` result to the SDK-free records.
 *
 * A `tool-result` part becomes a success record and a `tool-error` part an
 * error record (an `Error` is reduced to its message). Other parts (text,
 * the bare `tool-call` announcement) carry no outcome and are skipped.
 *
 * @param input - The SDK steps, in order.
 * @returns Tool-call records, per-step usage and summed usage.
 */
export function fromSdkSteps(input: {
    readonly steps: readonly SdkAgentStep[];
}): FromSdkStepsResult {
    const toolCalls: AiToolCallRecord[] = [];
    const steps: AiStepUsage[] = input.steps.map((step, stepIndex) => {
        for (const part of step.content) {
            if (part.type === 'tool-result') {
                toolCalls.push({
                    stepIndex,
                    toolName: part.toolName,
                    input: part.input,
                    status: 'success',
                    output: part.output
                });
            } else if (part.type === 'tool-error') {
                toolCalls.push({
                    stepIndex,
                    toolName: part.toolName,
                    input: part.input,
                    status: 'error',
                    error: part.error instanceof Error ? part.error.message : String(part.error)
                });
            }
        }
        return {
            stepIndex,
            usage: mapSdkUsage(step.usage),
            finishReason: mapFinishReason(step.finishReason)
        };
    });
    return { toolCalls, steps, usage: sumUsage({ usages: steps.map((step) => step.usage) }) };
}

/**
 * Resolves the `runAgent` finish reason from the SDK's last-step reason.
 *
 * `stepCountIs(n)` stops the loop silently: the last step still reports
 * `tool-calls`. When that happens at the cap the loop was cut short, so the
 * contract's `'max-steps'` is reported instead.
 *
 * @param input - The SDK finish reason, the number of steps run and the cap.
 * @returns `'max-steps'` when cut at the cap, otherwise the SDK reason.
 */
export function resolveAgentFinishReason(input: {
    readonly finishReason: string;
    readonly stepCount: number;
    readonly maxSteps: number;
}): string {
    if (input.finishReason === 'tool-calls' && input.stepCount >= input.maxSteps) {
        return 'max-steps';
    }
    return mapFinishReason(input.finishReason);
}
