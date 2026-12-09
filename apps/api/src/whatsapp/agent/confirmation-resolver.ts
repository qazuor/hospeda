/**
 * Resolves Enviar / Cancelar button replies without the model (HOS-2185 T-036,
 * spec 6.5 step 5 and 6.6, AC-8, AC-9).
 *
 * A write action waits in a pending action (T-033) until the owner taps a
 * button. This module is the only place that runs it, and it never calls the
 * model: the button id names the pending action, nothing else in the button
 * payload is read, and what runs is the input stored at preview time.
 *
 * Safety properties:
 * - **Ownership.** The action is claimed with the acting user's id, so another
 *   user's id, an unknown id and an expired one all read as "venció" and leak
 *   nothing. The claimed row's owner is checked again here.
 * - **At most once.** The claim is one conditional update (T-033). Only the
 *   caller that wins it runs anything, so a double tap or a redelivery cannot
 *   execute twice. A second tap answers "venció".
 * - **Cancelar never executes.** It claims the action as `cancelled` and stops.
 * - **Exactly what was previewed.** The stored input, plus the stored step-1
 *   token for the two-step tools (`reply_inquiry` ...), run through `runTool`
 *   on the WhatsApp channel. Content rules run again inside the tool (AC-9).
 *   The tool must still be a write tool the actor can see.
 *
 * The step-1 token lives about 10 minutes in Redis, the same as the pending
 * action, but they are not tied together: a token the tool rejects answers
 * "venció" with its own copy, not as a generic failure.
 *
 * The caller sends the returned text. Logs carry ids only.
 *
 * @module whatsapp/agent/confirmation-resolver
 */

import { type WhatsappPendingActionModel, whatsappPendingActionModel } from '@repo/db';
import type { Actor } from '@repo/service-core';
import { MCP_TOOL_DEFINITIONS } from '../../mcp/tools/registry';
import { runTool } from '../../mcp/tools/run-tool';
import type { ToolContext, ToolDefinition } from '../../mcp/tools/tool-definition';
import type { ToolFailure } from '../../mcp/tools/tool-errors';
import { isToolVisibleTo } from '../../mcp/tools/tool-visibility';
import { apiLogger } from '../../utils/logger';
import type { OutboundKind } from '../channel/outbound-sender';
import { WHATSAPP_COPY } from '../copy';
import { buildWhatsAppToolContext } from './channel-context';
import { parseButtonId, resolvePendingAction } from './pending-action-store';
import { successTextFor } from './success-copy';
import { TWO_STEP_WRITE_TOOLS } from './write-preview';

/** Reason the two-step tools answer with when the step-1 token is unusable. */
const CONFIRMATION_INVALID_REASON = 'CONFIRMATION_INVALID';

/** Reason `reply_inquiry` answers with when the content rules refuse the text on send. */
const CONTENT_BLOCKED_REASON = 'MESSAGE_CONTENT_BLOCKED';

/** Ports of {@link resolveButtonReply}. */
export interface ConfirmationResolverDeps {
    /** Pending-action persistence (defaults to the real model, resolved lazily). */
    readonly pending: Pick<WhatsappPendingActionModel, 'create' | 'resolveOnce' | 'updateById'>;
    /** Tool list override (defaults to the registry). */
    readonly definitions: readonly ToolDefinition[];
}

/** What a button reply came to. */
export type ButtonReplyOutcome = 'sent' | 'cancelled' | 'expired' | 'failed';

/** Result of {@link resolveButtonReply}: what to answer the owner with. */
export interface ButtonReplyResult {
    /** What happened. Only `sent` means a tool ran and succeeded. */
    readonly outcome: ButtonReplyOutcome;
    /** Outbound message kind for the answer. */
    readonly kind: Extract<OutboundKind, 'reply' | 'expired_action'>;
    /** Spanish text to send. */
    readonly text: string;
    /**
     * The tool of the action the owner tapped on (HOS-2902). Present only when
     * the action was claimed. A registry name, never free text.
     */
    readonly toolName?: string;
}

const EXPIRED: ButtonReplyResult = {
    outcome: 'expired',
    kind: 'expired_action',
    text: WHATSAPP_COPY.expiredAction
};

const NOT_DONE: ButtonReplyResult = {
    outcome: 'failed',
    kind: 'reply',
    text: WHATSAPP_COPY.actionNotDone
};

/**
 * The named reason a tool refused with, recovered from its message. The
 * executor only exposes a reason as `auditCode` when the tool also set a
 * `kind`, so the registered reason message is the reliable signal.
 */
function reasonOf(input: {
    readonly definition: ToolDefinition;
    readonly failure: ToolFailure;
}): string | null {
    const { definition, failure } = input;
    if (failure.auditCode !== undefined) return failure.auditCode;
    const match = Object.entries(definition.reasonMessages ?? {}).find(
        ([, message]) => message === failure.message
    );
    return match ? match[0] : null;
}

/** The answer for a tool that refused on send. */
function describeFailure(input: {
    readonly definition: ToolDefinition;
    readonly failure: ToolFailure;
}): ButtonReplyResult {
    const reason = reasonOf(input);
    if (reason === CONFIRMATION_INVALID_REASON) return EXPIRED;
    if (reason === CONTENT_BLOCKED_REASON) {
        return { outcome: 'failed', kind: 'reply', text: WHATSAPP_COPY.contentBlocked };
    }
    // A named reason's message is written for the model, never show it. Any other
    // refusal message is Spanish copy meant for the user.
    if (reason !== null || input.failure.unexpected) return NOT_DONE;
    return {
        outcome: 'failed',
        kind: 'reply',
        text: `${input.failure.message} No se hizo nada.`
    };
}

/**
 * Resolves one Enviar / Cancelar tap. Never calls the model.
 *
 * @param input - The linked user's actor (derived from the sending phone), the
 *   raw button id, the current time, an optional locale (defaults to `es`) and
 *   optional ports.
 * @returns The outcome and the text to send. Unknown, malformed, expired,
 *   already resolved and foreign actions all answer {@link WHATSAPP_COPY.expiredAction}
 *   and run nothing.
 * @throws When the database fails while claiming the action (nothing ran; the
 *   caller may retry).
 */
export async function resolveButtonReply(input: {
    readonly actor: Actor;
    readonly buttonId: string;
    readonly now: Date;
    readonly locale?: NonNullable<ToolContext['locale']>;
    readonly deps?: Partial<ConfirmationResolverDeps>;
}): Promise<ButtonReplyResult> {
    const { actor, now } = input;
    const parsed = parseButtonId({ raw: input.buttonId });
    if (!parsed) return EXPIRED;

    const pending = input.deps?.pending ?? whatsappPendingActionModel;
    const claimed = await resolvePendingAction(
        {
            id: parsed.id,
            userId: actor.id,
            resolution: parsed.kind === 'cancel' ? 'cancelled' : 'sent',
            now
        },
        { pending }
    );
    if ('expired' in claimed) return EXPIRED;

    const { action } = claimed;
    if (action.userId !== actor.id) {
        apiLogger.error(
            { pendingActionId: action.id },
            'Pending action store returned an action owned by another user; nothing ran'
        );
        return EXPIRED;
    }
    if (parsed.kind === 'cancel') {
        return {
            outcome: 'cancelled',
            kind: 'reply',
            text: WHATSAPP_COPY.actionCancelled,
            toolName: action.toolName
        };
    }

    /** The claim already says `sent`; a run that did not happen says `failed`. */
    const fail = async (result: ButtonReplyResult): Promise<ButtonReplyResult> => {
        try {
            await pending.updateById(action.id, { resolution: 'failed' });
        } catch (error) {
            apiLogger.warn(
                {
                    pendingActionId: action.id,
                    error: error instanceof Error ? error.message : String(error)
                },
                'Could not mark a pending action as failed'
            );
        }
        return { ...result, toolName: action.toolName };
    };

    const definitions = input.deps?.definitions ?? MCP_TOOL_DEFINITIONS;
    const definition = definitions.find((candidate) => candidate.name === action.toolName);
    if (!definition?.isWrite || !isToolVisibleTo({ definition, actor })) {
        apiLogger.warn(
            { pendingActionId: action.id, tool: action.toolName },
            'Pending action names a tool that cannot run for this user; nothing ran'
        );
        return fail(NOT_DONE);
    }

    const { confirmationToken: _stored, ...stored } = action.input;
    let toolInput: Record<string, unknown> = stored;
    if (TWO_STEP_WRITE_TOOLS.has(definition.name)) {
        if (!action.confirmationToken) {
            apiLogger.warn(
                { pendingActionId: action.id, tool: action.toolName },
                'Two-step pending action has no stored token; nothing ran'
            );
            return fail(EXPIRED);
        }
        toolInput = { ...stored, confirmationToken: action.confirmationToken };
    }

    const outcome = await runTool({
        definition,
        actor,
        input: toolInput,
        context: buildWhatsAppToolContext({ locale: input.locale ?? 'es' })
    });
    if (outcome.ok) {
        return {
            outcome: 'sent',
            kind: 'reply',
            text: successTextFor({ toolName: definition.name, data: outcome.data }),
            toolName: action.toolName
        };
    }
    return fail(describeFailure({ definition, failure: outcome.failure }));
}
