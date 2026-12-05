/**
 * Adapts the HOS-2184 tool registry to ai-core tool definitions (HOS-2185
 * T-034, spec 6.5 and 6.6, G-1, AC-10, R-5).
 *
 * - Read tools run through `runTool` with the linked user's actor and the
 *   WhatsApp context. A refusal (not found, validation, permission) is
 *   returned to the model as data, never thrown.
 * - Write tools NEVER run their handler from a model step. The input is
 *   validated, a pending action is stored (T-033) and the model receives
 *   `{ status: 'awaiting_confirmation' }`. The handler only runs after the
 *   owner taps Enviar (T-036).
 * - Tools whose description carries `UNTRUSTED_DATA_NOTICE` return third-party
 *   text, so they are flagged `untrustedOutput`: the ai-core `runAgent`
 *   capability wraps their output (`wrapUntrustedToolOutput`).
 *
 * `reply_inquiry`: the model never supplies the two-step `confirmationToken`
 * (it is stripped from the stored input). Its preview step (handler step 1,
 * which sends nothing) and the token are produced by the preview builder
 * (T-035) when it fills the pending action, never by a model step.
 *
 * @module whatsapp/agent/tool-adapter
 */

import type { AiToolDefinition } from '@repo/ai-core';
import type { Actor } from '@repo/service-core';
import { MCP_TOOL_DEFINITIONS } from '../../mcp/tools/registry';
import { parseToolInput, runTool } from '../../mcp/tools/run-tool';
import type { ToolContext, ToolDefinition } from '../../mcp/tools/tool-definition';
import type { ToolFailure } from '../../mcp/tools/tool-errors';
import { isToolVisibleTo } from '../../mcp/tools/tool-visibility';
import { UNTRUSTED_DATA_NOTICE } from '../../mcp/tools/untrusted-data';
import { apiLogger } from '../../utils/logger';
import { createPendingAction, type PendingActionStoreDeps } from './pending-action-store';

/** Input of {@link buildAgentTools}. */
export interface BuildAgentToolsInput {
    /** The linked user's actor. */
    readonly actor: Actor;
    /** Tool context for the WhatsApp channel (`buildWhatsAppToolContext`). */
    readonly context: ToolContext;
    /** Clock, injectable for tests. */
    readonly now?: () => Date;
    /** Tool list override (defaults to the registry). */
    readonly definitions?: readonly ToolDefinition[];
    /** Pending-action persistence port (defaults to the real model). */
    readonly pendingDeps?: PendingActionStoreDeps;
}

/** What a tool answers the model with when it refuses (error as data). */
export interface AgentToolError {
    /** Discriminator. */
    readonly status: 'error';
    /** Machine code. */
    readonly code: string;
    /** Spanish, user-facing message. */
    readonly message: string;
}

/** What a write tool answers the model with: nothing ran yet. */
export interface AwaitingConfirmation {
    /** Discriminator. */
    readonly status: 'awaiting_confirmation';
    /** The tool that will run once the owner confirms. */
    readonly tool: string;
    /** Id of the pending action. */
    readonly pendingActionId: string;
    /** What the model must do next. */
    readonly instructions: string;
}

const AWAITING_INSTRUCTIONS =
    'Todavía NO se hizo nada. Se le pidió al usuario que confirme con los botones. No llames a la herramienta de nuevo ni afirmes que ya se hizo; avisale que está esperando su confirmación.';

function toErrorData(failure: ToolFailure): AgentToolError {
    return { status: 'error', code: failure.code, message: failure.message };
}

/** Never put the model-supplied token into a stored action. */
function stripConfirmationToken(input: Record<string, unknown>): Record<string, unknown> {
    const { confirmationToken: _ignored, ...rest } = input;
    return rest;
}

function buildReadTool(
    definition: ToolDefinition,
    input: BuildAgentToolsInput
): AiToolDefinition<Record<string, unknown>> {
    return {
        name: definition.name,
        description: definition.description,
        inputSchema: definition.inputSchema,
        untrustedOutput: definition.description.includes(UNTRUSTED_DATA_NOTICE),
        async execute({ input: raw }) {
            const outcome = await runTool({
                definition,
                actor: input.actor,
                input: raw,
                context: input.context
            });
            return { output: outcome.ok ? outcome.data : toErrorData(outcome.failure) };
        }
    };
}

function buildWriteTool(
    definition: ToolDefinition,
    input: BuildAgentToolsInput
): AiToolDefinition<Record<string, unknown>> {
    return {
        name: definition.name,
        description: definition.description,
        inputSchema: definition.inputSchema,
        untrustedOutput: definition.description.includes(UNTRUSTED_DATA_NOTICE),
        async execute({ input: raw }) {
            const parsed = parseToolInput({
                definition,
                input: raw,
                locale: input.context.locale
            });
            if (!parsed.ok) {
                return { output: toErrorData(parsed.failure) };
            }
            try {
                const { id } = await createPendingAction(
                    {
                        userId: input.actor.id,
                        toolName: definition.name,
                        input: stripConfirmationToken(parsed.input as Record<string, unknown>),
                        previewText: definition.title,
                        now: (input.now ?? (() => new Date()))()
                    },
                    input.pendingDeps
                );
                const output: AwaitingConfirmation = {
                    status: 'awaiting_confirmation',
                    tool: definition.name,
                    pendingActionId: id,
                    instructions: AWAITING_INSTRUCTIONS
                };
                return { output };
            } catch (error) {
                apiLogger.error(
                    {
                        tool: definition.name,
                        error: error instanceof Error ? error.message : String(error)
                    },
                    'WhatsApp agent could not store a pending action'
                );
                return {
                    output: {
                        status: 'error',
                        code: 'SERVICE_UNAVAILABLE',
                        message: 'No se pudo preparar la acción, probá más tarde. No se hizo nada.'
                    } satisfies AgentToolError
                };
            }
        }
    };
}

/**
 * Builds the ai-core tools the WhatsApp agent may call: every registry tool
 * visible to the actor (permission-based, never role-based).
 *
 * @param input - Actor, WhatsApp context and optional injections.
 * @returns One `AiToolDefinition` per visible tool, same order as the registry.
 */
export function buildAgentTools(
    input: BuildAgentToolsInput
): readonly AiToolDefinition<Record<string, unknown>>[] {
    const definitions = input.definitions ?? MCP_TOOL_DEFINITIONS;
    return definitions
        .filter((definition) => isToolVisibleTo({ definition, actor: input.actor }))
        .map((definition) =>
            definition.isWrite
                ? buildWriteTool(definition, input)
                : buildReadTool(definition, input)
        );
}
