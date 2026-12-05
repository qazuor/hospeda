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

import type { AiMessage } from '@repo/schemas';
import type { AiProvider, AiToolDefinition } from '../providers/index.js';
import { NotImplementedError, providerSupportsRunAgent } from '../providers/index.js';
import type { RunAgentRequest, RunAgentResponse } from '../providers/tool-calling.types.js';
import type { InjectionMatch, InjectionSeverity } from '../safety/injection-guard.js';
import { guardPromptInjection } from '../safety/injection-guard.js';
import { wrapUntrustedToolOutput } from '../safety/untrusted-tool-output.js';

/** Capability input: the provider request plus the acting user. */
export interface RunAgentCapabilityInput extends RunAgentRequest {
    /** The user the interaction belongs to (used by callers for metering). */
    readonly userId: string;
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
export type RunAgentCompletedOutput = RunAgentResponse & { readonly blocked: false };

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

/**
 * Runs the agent loop for one inbound user message.
 *
 * @param input - {@link ExecuteRunAgentInput}
 * @returns The provider response with `blocked: false`, or a blocked outcome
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

    const { userId: _userId, ...providerRequest } = request;
    const response = await holder.provider.runAgent({
        ...providerRequest,
        tools: request.tools.map(wrapToolIfUntrusted)
    });
    return { ...response, blocked: false };
}
