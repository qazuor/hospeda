/**
 * run-agent capability (HOS-2185 T-005, spec §6.2).
 *
 * Runs a tool-calling agent loop through `AiProvider.runAgent`. Before the
 * provider is called, the latest user message goes through the injection
 * guard; on a hit the capability returns a blocked outcome and the provider is
 * never called. Tools that declare `untrustedOutput` get their output wrapped
 * in the untrusted-data envelope before it reaches the model.
 *
 * AC-4: this module MUST NOT import `@repo/db`, `ai`, or `@ai-sdk/*`.
 *
 * @module ai-core/capabilities/run-agent
 */

import type { AiFeature, AiMessage, AiModelRate } from '@repo/schemas';

import { AiCeilingHitError } from '../engine/errors.js';
import type { AiProvider, AiToolDefinition } from '../providers/index.js';
import { NotImplementedError, providerSupportsRunAgent } from '../providers/index.js';
import type {
    RunAgentRequest,
    RunAgentResponse,
    RunAgentStepEvent
} from '../providers/tool-calling.types.js';
import type { InjectionMatch, InjectionSeverity } from '../safety/injection-guard.js';
import { guardPromptInjection } from '../safety/injection-guard.js';
import { wrapUntrustedToolOutput } from '../safety/untrusted-tool-output.js';
import type { MissingModelRateHook } from '../usage/model-rate-resolver.js';
import type { RecordAiUsageInput } from '../usage/usage-recorder.js';

/**
 * Per-step metering options (HOS-2185 T-006, AC-12).
 *
 * The recorder and the ceiling check are injected so this module stays free of
 * the storage layer (AC-4); `apps/api` passes `recordAiUsage` and
 * `checkCostCeiling`. When omitted from the request the run is not metered.
 */
export interface RunAgentMeteringOptions {
    /** Feature every model step is recorded and ceiling-checked under (e.g. `whatsapp_assistant_step`). */
    readonly stepFeature: AiFeature;
    /** Clock supplied by the caller; also times each step's latency. */
    readonly now: () => Date;
    /** Writes one `ai_usage` row (normally `recordAiUsage`). */
    readonly recordUsage: (input: RecordAiUsageInput) => Promise<unknown>;
    /** Throws `AiCeilingHitError` when a ceiling is reached (normally `checkCostCeiling`). */
    readonly checkCeiling: (input: {
        readonly feature: AiFeature;
        readonly now: Date;
    }) => Promise<void>;
    /** Called when recording a step fails; the run continues. ai-core has no logger. */
    readonly onRecordError?: (input: {
        readonly error: unknown;
        readonly stepIndex: number;
    }) => void;
    /** Optional cost-rate overrides forwarded to the recorder. */
    readonly rateOverrides?: Readonly<Record<string, AiModelRate>>;
    /** Optional missing-rate hook forwarded to the recorder. */
    readonly onMissingRate?: MissingModelRateHook;
    /** Consumer to credit when it differs from `userId` (see `RecordAiUsageInput`). */
    readonly consumerUserId?: string | null;
}

/** Capability input: the provider request plus the acting user. */
export interface RunAgentCapabilityInput extends RunAgentRequest {
    /** The user the interaction belongs to (used by callers for metering). */
    readonly userId: string;
    /** Per-step usage recording and ceiling enforcement; omit to run unmetered. */
    readonly metering?: RunAgentMeteringOptions;
}

/** Outcome when the injection guard flagged the latest user message. */
export interface RunAgentBlockedOutput {
    /** The provider was not called. */
    readonly blocked: true;
    /** Why the run was blocked. */
    readonly reason: 'prompt_injection';
    /** Highest severity among the matches. */
    readonly severity: InjectionSeverity;
    /** The matched injection rules. */
    readonly matches: readonly InjectionMatch[];
}

/** Outcome of a completed run: the provider response (`text`, `toolCalls`, `steps`, ...). */
export type RunAgentCompletedOutput = RunAgentResponse & {
    readonly blocked: false;
    /**
     * `ceiling_reached` when a cost ceiling stopped the loop after a step (no
     * further model call was made); `completed` otherwise.
     */
    readonly outcome: 'completed' | 'ceiling_reached';
};

/** Output of {@link executeRunAgent}; discriminate on `blocked`. */
export type RunAgentCapabilityOutput = RunAgentBlockedOutput | RunAgentCompletedOutput;

/** Input object for {@link executeRunAgent}. */
export interface ExecuteRunAgentInput {
    /** The provider that serves the loop. */
    readonly provider: AiProvider;
    /** The capability request. */
    readonly request: RunAgentCapabilityInput;
}

const findLatestUserText = (messages: readonly AiMessage[]): string => {
    for (let index = messages.length - 1; index >= 0; index--) {
        const message = messages[index];
        if (message?.role === 'user') return message.content;
    }
    return '';
};

const wrapToolIfUntrusted = (tool: AiToolDefinition): AiToolDefinition => {
    if (tool.untrustedOutput !== true) return tool;
    return {
        ...tool,
        execute: async (input) => {
            const { output } = await tool.execute(input);
            const text = typeof output === 'string' ? output : JSON.stringify(output);
            return {
                output: wrapUntrustedToolOutput({ text: text ?? '', source: `tool:${tool.name}` })
            };
        }
    };
};

interface MeteringHooks {
    readonly onStep: (event: RunAgentStepEvent) => Promise<void>;
    readonly shouldStop: () => Promise<boolean>;
    readonly ceilingReached: () => boolean;
}

/**
 * Builds the provider hooks: `onStep` records usage (a failure is reported
 * through `onRecordError` and never aborts), `shouldStop` checks the ceiling
 * before another step may run. Any non-ceiling error from the check propagates.
 */
const buildMeteringHooks = (input: {
    readonly userId: string;
    readonly metering: RunAgentMeteringOptions;
}): MeteringHooks => {
    const { userId, metering } = input;
    let ceilingHit = false;
    let lastInstant = metering.now();
    return {
        onStep: async (event) => {
            const instant = metering.now();
            const latencyMs = Math.max(0, instant.getTime() - lastInstant.getTime());
            lastInstant = instant;
            try {
                await metering.recordUsage({
                    userId,
                    consumerUserId: metering.consumerUserId,
                    feature: metering.stepFeature,
                    provider: event.provider,
                    model: event.model,
                    promptTokens: event.usage.promptTokens,
                    completionTokens: event.usage.completionTokens,
                    latencyMs,
                    status: 'success',
                    rateOverrides: metering.rateOverrides,
                    onMissingRate: metering.onMissingRate
                });
            } catch (error) {
                metering.onRecordError?.({ error, stepIndex: event.stepIndex });
            }
        },
        shouldStop: async () => {
            try {
                await metering.checkCeiling({
                    feature: metering.stepFeature,
                    now: metering.now()
                });
                return false;
            } catch (error) {
                if (error instanceof AiCeilingHitError) {
                    ceilingHit = true;
                    return true;
                }
                throw error;
            }
        },
        ceilingReached: () => ceilingHit
    };
};

/**
 * Runs the agent loop for one inbound user message.
 *
 * @param input - {@link ExecuteRunAgentInput}
 * @returns The provider response with `blocked: false` and an `outcome`, or a blocked outcome
 *   when the latest user message tripped the injection guard.
 *
 * @throws {NotImplementedError} If the provider does not implement `runAgent`.
 *
 * @example
 * ```ts
 * const result = await executeRunAgent({ provider, request });
 * if (!result.blocked) console.log(result.text, result.toolCalls.length);
 * ```
 */
export async function executeRunAgent(
    input: ExecuteRunAgentInput
): Promise<RunAgentCapabilityOutput> {
    const { provider, request } = input;
    const holder = { provider };
    if (!providerSupportsRunAgent(holder)) {
        throw new NotImplementedError('runAgent');
    }

    const guard = guardPromptInjection({ text: findLatestUserText(request.messages) });
    if (guard.flagged) {
        return {
            blocked: true,
            reason: 'prompt_injection',
            severity: guard.severity,
            matches: guard.matches
        };
    }

    const { userId, metering, ...providerRequest } = request;
    const hooks = metering === undefined ? undefined : buildMeteringHooks({ userId, metering });
    const response = await holder.provider.runAgent({
        ...providerRequest,
        tools: request.tools.map(wrapToolIfUntrusted),
        ...(hooks === undefined ? {} : { onStep: hooks.onStep, shouldStop: hooks.shouldStop })
    });
    return {
        ...response,
        blocked: false,
        outcome: hooks?.ceilingReached() === true ? 'ceiling_reached' : 'completed'
    };
}
