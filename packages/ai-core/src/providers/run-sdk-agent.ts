/**
 * Tool-calling loop shared by the Vercel AI SDK v6 adapters (HOS-2185 §6.2).
 *
 * Each adapter resolves its own language model and provider-specific options;
 * this helper runs `generateText` with the mapped tools and
 * `stopWhen: stepCountIs(maxSteps)` and maps the result back to the SDK-free
 * `RunAgentResponse`.
 *
 * @module ai-core/providers/run-sdk-agent
 */

import type { AiProviderId } from '@repo/schemas';
import type { LanguageModel } from 'ai';
import { generateText, stepCountIs } from 'ai';
import {
    fromSdkSteps,
    mapFinishReason,
    mapSdkUsage,
    resolveAgentFinishReason,
    toSdkTools
} from './adapter-mappers.js';
import type { RunAgentRequest, RunAgentResponse } from './tool-calling.types.js';

/** Provider-specific `generateText` options an adapter may add. */
export interface SdkAgentExtraParams {
    /** SDK `providerOptions` (e.g. OpenAI reasoning effort). */
    readonly providerOptions?: Parameters<typeof generateText>[0]['providerOptions'];
    /** SDK-level retries; adapters that leave retries to the engine pass 0. */
    readonly maxRetries?: number;
}

/** Input object for {@link runSdkAgent}. */
export interface RunSdkAgentInput {
    /** The request as received by `runAgent`. */
    readonly request: RunAgentRequest;
    /** The adapter's resolved language model. */
    readonly languageModel: LanguageModel;
    /** Provider id to report. */
    readonly provider: AiProviderId;
    /** Model id to report. */
    readonly model: string;
    /** Optional provider-specific options. */
    readonly extra?: SdkAgentExtraParams;
}

/**
 * Constant instruction of the wrap-up pass (HOS-2903). It is a USER-role
 * message written by us: nothing the model or a tool produced is ever placed
 * in the system role or copied into it.
 */
export const WRAP_UP_INSTRUCTION =
    'Answer the last request now, in plain text, using only what the tool results above returned. Do not call any tool. If something could not be found, say so plainly.';

/** Whether an SDK response message carries no text and no tool part (it would be rejected on replay). */
function isEmptyAssistantMessage(message: { readonly role: string; readonly content: unknown }) {
    if (message.role !== 'assistant') return false;
    const { content } = message;
    if (typeof content === 'string') return content.trim().length === 0;
    if (!Array.isArray(content)) return false;
    return content.every(
        (part: { type?: string; text?: string }) =>
            part.type === 'reasoning' || (part.type === 'text' && !part.text?.trim())
    );
}

/**
 * Runs the tool-calling loop through the SDK and maps the result.
 *
 * A tool whose `execute` throws becomes an error record (the SDK reports it to
 * the model as a `tool-error`); the call does not reject for it. A loop cut at
 * the cap reports `finishReason: 'max-steps'`.
 *
 * HOS-2903: a loop can end with NO text, either because it was cut at the cap
 * while the model was still calling tools or because the last step finished
 * empty after a tool result. The user would get a failure copy for a turn whose
 * data was already fetched. So, unless the stop predicate says the loop must
 * not go on (a cost ceiling), ONE extra step runs with tools disabled
 * (`toolChoice: 'none'`) and a constant instruction to answer from the tool
 * results; it is metered like any other step.
 *
 * @param input - Request, language model, reported identity and extra options.
 * @returns Final text, tool-call records, per-step and summed usage.
 */
export async function runSdkAgent(input: RunSdkAgentInput): Promise<RunAgentResponse> {
    const { request, extra } = input;
    let stepIndex = 0;
    const tools = toSdkTools({ tools: request.tools });
    const common = {
        model: input.languageModel,
        system: request.system,
        tools,
        onStepFinish: async (
            step: Parameters<NonNullable<Parameters<typeof generateText>[0]['onStepFinish']>>[0]
        ) => {
            await request.onStep?.({
                stepIndex: stepIndex++,
                usage: mapSdkUsage(step.usage),
                finishReason: mapFinishReason(step.finishReason),
                provider: input.provider,
                model: input.model
            });
        },
        temperature: request.params?.temperature,
        maxOutputTokens: request.params?.maxTokens,
        topP: request.params?.topP,
        ...(extra?.providerOptions ? { providerOptions: extra.providerOptions } : {}),
        ...(extra?.maxRetries === undefined ? {} : { maxRetries: extra.maxRetries })
    };
    const sdkResult = await generateText({
        ...common,
        messages: [...request.messages],
        stopWhen: [
            stepCountIs(request.maxSteps),
            async ({ steps }) => request.shouldStop?.({ stepsCompleted: steps.length }) ?? false
        ]
    });

    let text = sdkResult.text;
    let sdkSteps = sdkResult.steps;
    let finishReason = resolveAgentFinishReason({
        finishReason: sdkResult.finishReason,
        stepCount: sdkSteps.length,
        maxSteps: request.maxSteps
    });
    const mayWrapUp =
        text.trim().length === 0 &&
        sdkSteps.length > 0 &&
        !(await request.shouldStop?.({ stepsCompleted: sdkSteps.length }));
    if (mayWrapUp) {
        const replay = (sdkResult.response?.messages ?? []).filter(
            (message) => !isEmptyAssistantMessage(message)
        );
        const wrapUp = await generateText({
            ...common,
            messages: [
                ...request.messages,
                ...replay,
                { role: 'user' as const, content: WRAP_UP_INSTRUCTION }
            ],
            toolChoice: 'none',
            stopWhen: stepCountIs(1)
        });
        text = wrapUp.text;
        sdkSteps = [...sdkSteps, ...wrapUp.steps];
        // An answer ends the turn normally; a still-empty one keeps the original reason.
        if (text.trim().length > 0) finishReason = mapFinishReason(wrapUp.finishReason);
    }

    const { toolCalls, steps, usage } = fromSdkSteps({ steps: sdkSteps });
    return {
        text,
        toolCalls,
        steps,
        usage,
        provider: input.provider,
        model: input.model,
        finishReason
    };
}
