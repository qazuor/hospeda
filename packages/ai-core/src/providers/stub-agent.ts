import type { AiProviderId, AiUsageStats } from '@repo/schemas';
import type {
    AiStepUsage,
    AiToolCallRecord,
    AiToolDefinition,
    RunAgentRequest,
    RunAgentResponse
} from './tool-calling.types.js';

/**
 * Scripted agent loop used by `StubProvider.runAgent` (HOS-2185 T-002, AC-13).
 *
 * The script stands in for the model: each entry is one model step. A
 * tool-call step runs the caller's tools, a text step ends the loop with that
 * answer. Nothing here talks to a network or an SDK.
 *
 * @module ai-core/providers/stub-agent
 */

/** One scripted tool call: the tool name and the input the "model" passes. */
export interface StubAgentToolCall {
    /** Tool name, matched against `RunAgentRequest.tools[].name`. */
    readonly name: string;
    /** Raw input, validated against the tool's `inputSchema` before `execute`. */
    readonly input: unknown;
}

/**
 * One scripted model step: either a batch of tool calls or the final text.
 */
export type StubAgentStep =
    | { readonly toolCalls: readonly StubAgentToolCall[] }
    | { readonly text: string };

/** Input object for {@link runStubAgent}. */
export interface RunStubAgentInput {
    /** The request as received by `runAgent`. */
    readonly request: RunAgentRequest;
    /** The steps to replay, or `undefined` for the default echo step. */
    readonly script: readonly StubAgentStep[] | undefined;
    /** Usage reported for every step. */
    readonly stepUsage: AiUsageStats;
    /** Provider id to report. */
    readonly provider: AiProviderId;
    /** Model id to report. */
    readonly model: string;
}

/** Runs one scripted tool call and records its outcome. Never throws. */
const runToolCall = async (input: {
    readonly call: StubAgentToolCall;
    readonly stepIndex: number;
    readonly tools: readonly AiToolDefinition[];
}): Promise<AiToolCallRecord> => {
    const { call, stepIndex, tools } = input;
    const base = { stepIndex, toolName: call.name, input: call.input } as const;
    const tool = tools.find((candidate) => candidate.name === call.name);
    if (tool === undefined) {
        return { ...base, status: 'error', error: `Unknown tool: ${call.name}` };
    }
    const parsed = tool.inputSchema.safeParse(call.input);
    if (!parsed.success) {
        return { ...base, status: 'error', error: `Invalid input for tool: ${call.name}` };
    }
    try {
        const { output } = await tool.execute({ input: parsed.data });
        return { ...base, status: 'success', output };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { ...base, status: 'error', error: message };
    }
};

/** Sums the usage of every step. */
const sumUsage = (steps: readonly AiStepUsage[]): AiUsageStats =>
    steps.reduce<AiUsageStats>(
        (total, step) => ({
            promptTokens: total.promptTokens + step.usage.promptTokens,
            completionTokens: total.completionTokens + step.usage.completionTokens,
            totalTokens: total.totalTokens + step.usage.totalTokens
        }),
        { promptTokens: 0, completionTokens: 0, totalTokens: 0 }
    );

/**
 * Replays a script of model steps against the caller's tools.
 *
 * - A tool-call step runs each call in order and records it. An unknown tool,
 *   input that fails `inputSchema`, or an `execute` that throws becomes an
 *   error record; nothing is rethrown.
 * - A text step ends the loop with `finishReason: 'stop'`.
 * - Reaching `maxSteps` before a text step ends it with `'max-steps'` and empty
 *   text. A script that runs out without a text step ends with `'stop'`.
 * - Without a script, one text step echoes the last message as
 *   `[stub:${feature}] ${content}`, like `generateText`.
 *
 * @param input - Request, script and the fixed values the stub reports.
 * @returns The run's text, tool calls, per-step usage and summed usage.
 */
export const runStubAgent = async (input: RunStubAgentInput): Promise<RunAgentResponse> => {
    const { request, stepUsage, provider, model } = input;
    const lastContent = request.messages[request.messages.length - 1]?.content ?? '';
    const script: readonly StubAgentStep[] = input.script ?? [
        { text: `[stub:${request.feature}] ${lastContent}` }
    ];

    const steps: AiStepUsage[] = [];
    const toolCalls: AiToolCallRecord[] = [];
    let text = '';
    let finishReason = 'stop';

    for (const step of script) {
        if (steps.length >= request.maxSteps) {
            finishReason = 'max-steps';
            break;
        }
        const stepIndex = steps.length;
        if ('text' in step) {
            steps.push({ stepIndex, usage: { ...stepUsage }, finishReason: 'stop' });
            text = step.text;
            finishReason = 'stop';
            break;
        }
        for (const call of step.toolCalls) {
            toolCalls.push(await runToolCall({ call, stepIndex, tools: request.tools }));
        }
        steps.push({ stepIndex, usage: { ...stepUsage }, finishReason: 'tool-calls' });
    }

    return { text, toolCalls, steps, usage: sumUsage(steps), provider, model, finishReason };
};
