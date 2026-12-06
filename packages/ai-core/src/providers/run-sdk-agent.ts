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
 * Runs the tool-calling loop through the SDK and maps the result.
 *
 * A tool whose `execute` throws becomes an error record (the SDK reports it to
 * the model as a `tool-error`); the call does not reject for it. A loop cut at
 * the cap reports `finishReason: 'max-steps'`.
 *
 * @param input - Request, language model, reported identity and extra options.
 * @returns Final text, tool-call records, per-step and summed usage.
 */
export async function runSdkAgent(input: RunSdkAgentInput): Promise<RunAgentResponse> {
    const { request, extra } = input;
    let stepIndex = 0;
    const sdkResult = await generateText({
        model: input.languageModel,
        system: request.system,
        messages: [...request.messages],
        tools: toSdkTools({ tools: request.tools }),
        stopWhen: [
            stepCountIs(request.maxSteps),
            async ({ steps }) => request.shouldStop?.({ stepsCompleted: steps.length }) ?? false
        ],
        onStepFinish: async (step) => {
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
    });

    const { toolCalls, steps, usage } = fromSdkSteps({ steps: sdkResult.steps });
    return {
        text: sdkResult.text,
        toolCalls,
        steps,
        usage,
        provider: input.provider,
        model: input.model,
        finishReason: resolveAgentFinishReason({
            finishReason: sdkResult.finishReason,
            stepCount: steps.length,
            maxSteps: request.maxSteps
        })
    };
}
