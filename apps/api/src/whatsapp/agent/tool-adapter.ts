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
 * T-035: for a write, `buildWritePreview` produces the exact text and the
 * step-1 token, the pending action stores both, and `sendConfirmation` sends
 * the Enviar / Cancelar buttons. A rejected preview (content rules, not found)
 * stores nothing and sends nothing. If the buttons cannot be delivered the
 * pending action is discarded, so nothing can be confirmed unseen.
 *
 * @module whatsapp/agent/tool-adapter
 */

import type { AiToolDefinition } from '@repo/ai-core';
import type { Actor } from '@repo/service-core';
import { type ZodType, z } from 'zod';
import { MCP_TOOL_DEFINITIONS } from '../../mcp/tools/registry';
import { parseToolInput, runTool } from '../../mcp/tools/run-tool';
import type { ToolContext, ToolDefinition } from '../../mcp/tools/tool-definition';
import type { ToolFailure } from '../../mcp/tools/tool-errors';
import { isToolVisibleTo } from '../../mcp/tools/tool-visibility';
import { UNTRUSTED_DATA_NOTICE } from '../../mcp/tools/untrusted-data';
import { apiLogger } from '../../utils/logger';
import { WHATSAPP_COPY } from '../copy';
import { dropPlaceholderInputs } from './agent-input-placeholders';
import {
    createPendingAction,
    type PendingActionStoreDeps,
    resolvePendingAction
} from './pending-action-store';
import { buildWhatsAppUsageTool, type ReadWhatsAppUsage } from './usage-tool';
import {
    buildWritePreview,
    type ConfirmationRecipient,
    sendConfirmation,
    type WritePreviewDeps
} from './write-preview';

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
    /** Where the Enviar / Cancelar confirmation of a write goes (the linked owner's number). */
    readonly reply: Omit<ConfirmationRecipient, 'userId'>;
    /**
     * The turn's text is a voice-note transcript (HOS-2923): write previews say
     * so, because a transcription error would otherwise reach a guest unseen.
     */
    readonly fromVoiceNote?: boolean;
    /** Outbound sender override (defaults to `sendWhatsAppMessage`). */
    readonly send?: Parameters<typeof sendConfirmation>[0]['send'];
    /** Preview ports override (defaults to `get_listing`). */
    readonly previewDeps?: WritePreviewDeps;
    /** Usage reader of the `get_whatsapp_usage` tool (defaults to the panel's). */
    readonly readUsage?: ReadWhatsAppUsage;
}

/** What a tool answers the model with when it refuses (error as data). */
export interface AgentToolError {
    /** Discriminator. */
    readonly status: 'error';
    /** Machine code. */
    readonly code: string;
    /** Spanish, user-facing message. */
    readonly message: string;
    /** Absolute portal URL where the user can resolve the refusal (HOS-2922 §6.4). */
    readonly actionUrl?: string;
    /** Spanish label of {@link AgentToolError.actionUrl}. */
    readonly actionLabel?: string;
    /** Id of the help topic that explains the refusal (fetch it with `get_help`). */
    readonly helpTopicId?: string;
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

/**
 * A tool failure as data for the model. The portal link and help topic a
 * refusal carries (HOS-2326) are passed along, never dropped: the model has no
 * other way to give the owner a link (HOS-2922 §6.4).
 */
function toErrorData(failure: ToolFailure): AgentToolError {
    return {
        status: 'error',
        code: failure.code,
        message: failure.message,
        ...(failure.action === undefined
            ? {}
            : { actionUrl: failure.action.url, actionLabel: failure.action.label }),
        ...(failure.helpTopicId === undefined ? {} : { helpTopicId: failure.helpTopicId })
    };
}

/** Never put the model-supplied token into a stored action. */
function stripConfirmationToken(input: Record<string, unknown>): Record<string, unknown> {
    const { confirmationToken: _ignored, ...rest } = input;
    return rest;
}

/**
 * The schema the model-facing SDK validates with. The SDK refuses a bad input
 * before `execute` is ever reached, so repairs must run inside the schema, as a
 * `z.preprocess` BEFORE validation. A READ tool always gets the generic
 * placeholder drop ({@link dropPlaceholderInputs}: the model fills optional
 * fields with filler such as a nil UUID), then the tool's own
 * `normalizeAgentInput` when it declares one. Writes keep the strict schema
 * unless they declare a normalizer: a write's text must never be altered.
 * Zod's JSON-schema output for a preprocess is the inner schema's, so the model
 * sees the same contract; `runTool` still validates with the strict original.
 */
function agentInputSchema(definition: ToolDefinition): ZodType<Record<string, unknown>> {
    const agent = definition.agentInput;
    if (agent !== undefined && !definition.isWrite) {
        // The model sees `agent.schema` (a pipe's input side is what Zod publishes as
        // JSON schema); `toToolInput` yields the real input, which `runTool` re-validates.
        return z.pipe(
            z.preprocess(dropPlaceholderInputs, agent.schema),
            z.transform((parsed) => agent.toToolInput(parsed))
        ) as unknown as ZodType<Record<string, unknown>>;
    }
    const own = definition.normalizeAgentInput?.bind(definition);
    if (definition.isWrite && own === undefined) {
        return definition.inputSchema;
    }
    const normalize = (raw: unknown): unknown => {
        const cleaned = definition.isWrite ? raw : dropPlaceholderInputs(raw);
        return own === undefined ? cleaned : own(cleaned);
    };
    return z.preprocess(normalize, definition.inputSchema) as ZodType<Record<string, unknown>>;
}

/** The description the model reads: the agent-specific one when the tool declares it. */
function agentDescription(definition: ToolDefinition): string {
    return definition.agentInput?.description ?? definition.description;
}

function buildReadTool(
    definition: ToolDefinition,
    input: BuildAgentToolsInput
): AiToolDefinition<Record<string, unknown>> {
    return {
        name: definition.name,
        description: agentDescription(definition),
        inputSchema: agentInputSchema(definition),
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
        inputSchema: agentInputSchema(definition),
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
            const stored = stripConfirmationToken(parsed.input as Record<string, unknown>);
            const preview = await buildWritePreview({
                definition,
                actor: input.actor,
                input: stored,
                context: input.context,
                deps: input.previewDeps,
                fromVoiceNote: input.fromVoiceNote === true
            });
            if (!preview.ok) {
                return { output: toErrorData(preview.failure) };
            }
            const now = input.now ?? (() => new Date());
            try {
                const { id } = await createPendingAction(
                    {
                        userId: input.actor.id,
                        toolName: definition.name,
                        input: stored,
                        previewText: preview.previewText,
                        confirmationToken: preview.confirmationToken,
                        now: now()
                    },
                    input.pendingDeps
                );
                const delivered = await sendConfirmation({
                    pendingActionId: id,
                    previewParts: preview.previewParts,
                    recipient: { userId: input.actor.id, ...input.reply },
                    send: input.send
                });
                if (!delivered.ok) {
                    await resolvePendingAction(
                        { id, userId: input.actor.id, resolution: 'failed', now: now() },
                        input.pendingDeps
                    );
                    return {
                        output: {
                            status: 'error',
                            code: 'SERVICE_UNAVAILABLE',
                            message: WHATSAPP_COPY.confirmNotDelivered
                        } satisfies AgentToolError
                    };
                }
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
                    'WhatsApp agent could not prepare a write confirmation'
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
 * @returns One `AiToolDefinition` per visible registry tool (registry order), then
 *   the channel's own `get_whatsapp_usage`.
 */
export function buildAgentTools(
    input: BuildAgentToolsInput
): readonly AiToolDefinition<Record<string, unknown>>[] {
    const definitions = input.definitions ?? MCP_TOOL_DEFINITIONS;
    const registryTools = definitions
        .filter((definition) => isToolVisibleTo({ definition, actor: input.actor }))
        .map((definition) =>
            definition.isWrite
                ? buildWriteTool(definition, input)
                : buildReadTool(definition, input)
        );
    // Channel-local read tool (HOS-2898): the quota belongs to the channel, not to the MCP registry.
    const usageTool = buildWhatsAppUsageTool({
        userId: input.actor.id,
        ...(input.now ? { now: input.now } : {}),
        ...(input.readUsage ? { readUsage: input.readUsage } : {})
    });
    return [...registryTools, usageTool];
}
