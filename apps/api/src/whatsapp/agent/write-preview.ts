/**
 * Write previews and confirmation buttons (HOS-2185 T-035, spec 6.6 and 8,
 * G-2, AC-8, AC-9).
 *
 * A write tool call from the model never runs the tool. {@link buildWritePreview}
 * turns the validated input into the text the owner confirms, built from that
 * exact input (never paraphrased), and {@link sendConfirmation} sends it with
 * the Enviar / Cancelar buttons that reference the pending action.
 *
 * Two-step tools (`reply_inquiry`, `create_listing`, the benefit-usage answers)
 * issue a single-use confirmation token on their first call, which sends or
 * changes nothing. That first call is the only handler call a preview ever
 * makes, it is made only for the tools in {@link TWO_STEP_WRITE_TOOLS}, and the
 * token is stored with the pending action so Enviar can run step 2 (T-036). Any
 * other write tool's first call WOULD execute it, so its preview is built from
 * the input alone and its handler is never invoked here.
 *
 * Content rules (length, blocked words and links) are enforced by
 * `reply_inquiry`'s own step 1 (`assertMessageBodyAllowed`), the same check the
 * MCP channel runs (HOS-2184 6.7); a rejection comes back as a failure and no
 * pending action or buttons follow (AC-9). `createMessage` runs them again on
 * send.
 *
 * Third-party text that step 1 returns (a guest or provider name, a usage
 * note) arrives inside an `<untrusted_data>` envelope meant for the model. The
 * builders (`write-preview-builders.ts`) unwrap and sanitize it before it enters
 * the frame, and the exact text an action sends is shown unchanged in a message
 * of its own, so nothing in it can pose as part of the frame. A write tool with
 * no specific preview is refused: no pending action, no buttons.
 *
 * @module whatsapp/agent/write-preview
 */

import type { Actor } from '@repo/service-core';
import { z } from 'zod';
import { readVerticalCatalog } from '../../mcp/tools/listing/catalog-reader';
import { getListingTool } from '../../mcp/tools/listing/get-listing';
import { runTool } from '../../mcp/tools/run-tool';
import type { ToolContext, ToolDefinition } from '../../mcp/tools/tool-definition';
import { type ToolFailure, unexpectedToolFailure } from '../../mcp/tools/tool-errors';
import { apiLogger } from '../../utils/logger';
import {
    type OutboundSenderErrorCode,
    type SendWhatsAppMessageInput,
    type SendWhatsAppMessageResult,
    sendWhatsAppMessage
} from '../channel/outbound-sender';
import { WHATSAPP_BUTTON_BODY_LIMIT } from '../channel/whatsapp-client';
import { WHATSAPP_COPY } from '../copy';
import { toButtonIds } from './pending-action-store';
import {
    previewRefusedFailure,
    REFUSED_WRITE_TOOLS,
    WRITE_PREVIEW_BUILDERS
} from './write-preview-builders';
import type {
    ListingNameResult,
    ResolvedWritePreviewDeps,
    WritePreviewDeps
} from './write-preview-types';

export type { ListingNameResult, WritePreviewDeps };

/**
 * Write tools whose first call is a side-effect-free preview that issues a
 * confirmation token. Only these may be called at preview time. Kept in sync
 * with the registry by a test (every write tool whose schema carries
 * `confirmationToken`).
 */
export const TWO_STEP_WRITE_TOOLS: ReadonlySet<string> = new Set([
    'reply_inquiry',
    'reply_review',
    'create_listing',
    'confirm_benefit_usage',
    'reject_benefit_usage'
]);

/** What a preview step answers when the tool accepted the input. */
const TwoStepPreviewSchema = z.looseObject({
    status: z.literal('confirmation_required'),
    confirmationToken: z.string().min(1),
    accommodationName: z.string().nullish()
});

/** Reads the name through `get_listing`: same ownership rules as any read. */
const readListingNameViaTool: ResolvedWritePreviewDeps['readListingName'] = async (input) => {
    const outcome = await runTool({
        definition: getListingTool,
        actor: input.actor,
        input: { vertical: input.vertical, id: input.id },
        context: input.context
    });
    if (!outcome.ok) return { ok: false, failure: outcome.failure };
    const parsed = z.looseObject({ name: z.string() }).safeParse(outcome.data);
    return parsed.success
        ? { ok: true, name: parsed.data.name }
        : { ok: false, failure: unexpectedToolFailure() };
};

/** Result of {@link buildWritePreview}. */
export type WritePreviewResult =
    | {
          readonly ok: true;
          /**
           * The messages the owner reads, in order; the last one goes with the
           * buttons. A preview whose outgoing text must stay exact has the text
           * alone in its own message.
           */
          readonly previewParts: readonly string[];
          /** The canonical text stored with the pending action: the parts, joined. */
          readonly previewText: string;
          /** Step-1 token of a two-step tool, `null` for the others. */
          readonly confirmationToken: string | null;
      }
    | { readonly ok: false; readonly failure: ToolFailure };

/** Separator of the preview parts in the stored text. */
export const PREVIEW_PARTS_SEPARATOR = '\n\n';

function isNonEmptyString(value: unknown): value is string {
    return typeof value === 'string' && value.length > 0;
}

/**
 * Builds the preview of a write call.
 *
 * @param input - The write tool, the actor, the validated input WITHOUT any
 *   model-supplied token, the WhatsApp context and optional ports.
 * @returns The preview text and the step-1 token (two-step tools), or the
 *   failure to report to the owner. A failure means no pending action and no
 *   buttons.
 */
export async function buildWritePreview(input: {
    readonly definition: ToolDefinition;
    readonly actor: Actor;
    readonly input: Readonly<Record<string, unknown>>;
    readonly context: ToolContext;
    readonly deps?: WritePreviewDeps;
    /** The turn's text came from a voice-note transcript (HOS-2923). */
    readonly fromVoiceNote?: boolean;
}): Promise<WritePreviewResult> {
    const { definition, actor, context } = input;
    const args = input.input;
    const deps: ResolvedWritePreviewDeps = {
        readListingName: input.deps?.readListingName ?? readListingNameViaTool,
        readCatalog: input.deps?.readCatalog ?? readVerticalCatalog
    };

    // Fail closed, before anything runs: a tool with no specific preview (or an
    // explicitly refused one) never reaches its handler from a preview.
    const builder = Object.hasOwn(WRITE_PREVIEW_BUILDERS, definition.name)
        ? WRITE_PREVIEW_BUILDERS[definition.name]
        : undefined;
    if (builder === undefined) {
        if (!REFUSED_WRITE_TOOLS.has(definition.name)) {
            apiLogger.error(
                { tool: definition.name },
                'Write tool has no WhatsApp preview builder; refusing to preview it'
            );
        }
        return { ok: false, failure: previewRefusedFailure() };
    }

    let confirmationToken: string | null = null;
    let listingName: string | null = null;
    let step1: Readonly<Record<string, unknown>> | null = null;

    if (TWO_STEP_WRITE_TOOLS.has(definition.name)) {
        if (!('confirmationToken' in definition.inputSchema.shape)) {
            // Without a token field the first call is not a preview: it could run the tool.
            apiLogger.error(
                { tool: definition.name },
                'Two-step write tool has no confirmationToken field; refusing to preview it'
            );
            return { ok: false, failure: unexpectedToolFailure() };
        }
        const outcome = await runTool({ definition, actor, input: args, context });
        if (!outcome.ok) return { ok: false, failure: outcome.failure };
        const preview = TwoStepPreviewSchema.safeParse(outcome.data);
        if (!preview.success) {
            apiLogger.error(
                { tool: definition.name },
                'Two-step write tool answered something other than a preview at preview time'
            );
            return { ok: false, failure: unexpectedToolFailure() };
        }
        confirmationToken = preview.data.confirmationToken;
        listingName = preview.data.accommodationName ?? null;
        step1 = preview.data;
    } else if (isNonEmptyString(args.vertical) && isNonEmptyString(args.id)) {
        const read = await deps.readListingName({
            actor,
            context,
            vertical: args.vertical,
            id: args.id
        });
        if (!read.ok) return { ok: false, failure: read.failure };
        listingName = read.name;
    }

    const built = await builder({
        title: definition.title,
        toolName: definition.name,
        actor,
        args,
        step1,
        listingName,
        fromVoiceNote: input.fromVoiceNote === true,
        deps
    });
    if (!built.ok) return { ok: false, failure: built.failure };
    return {
        ok: true,
        previewParts: built.parts,
        previewText: built.parts.join(PREVIEW_PARTS_SEPARATOR),
        confirmationToken
    };
}

/** Where the confirmation goes. */
export interface ConfirmationRecipient {
    /** The linked owner. */
    readonly userId: string;
    /** Canonical E.164 number. */
    readonly toE164: string;
    /** The inbound message being answered (anchors the 24 h window). */
    readonly inboundId: string | null;
}

/** Result of {@link sendConfirmation}. */
export type SendConfirmationResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly errorCode: OutboundSenderErrorCode };

/**
 * Sends the preview with the Enviar / Cancelar buttons, whose ids reference the
 * pending action. Every part but the last goes first, each as plain text, whole
 * and unchanged and in order; the last one is the body of the buttons. A last
 * part that does not fit in a button message body is sent as text too, and the
 * buttons follow with a short prompt.
 *
 * @param input - Pending action id, the preview parts, the recipient and an optional sender.
 * @returns `{ ok: true }`, or the sender's error code (the preview did not reach the owner).
 */
export async function sendConfirmation(input: {
    readonly pendingActionId: string;
    readonly previewParts: readonly string[];
    readonly recipient: ConfirmationRecipient;
    readonly send?: (input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>;
}): Promise<SendConfirmationResult> {
    const send = input.send ?? sendWhatsAppMessage;
    const ids = toButtonIds({ id: input.pendingActionId });
    const buttons = [
        { id: ids.send, title: WHATSAPP_COPY.confirmSendTitle },
        { id: ids.cancel, title: WHATSAPP_COPY.confirmCancelTitle }
    ] as const;
    const base = { ...input.recipient, kind: 'confirmation' } as const;

    const last = input.previewParts.at(-1) ?? '';
    const texts = input.previewParts.slice(0, -1);
    let buttonsBody = last;
    if (last.length > WHATSAPP_BUTTON_BODY_LIMIT) {
        texts.push(last);
        buttonsBody = WHATSAPP_COPY.confirmButtonsPrompt;
    }
    for (const body of texts) {
        const sent = await send({ ...base, content: { type: 'text', body } });
        if (!sent.ok) return { ok: false, errorCode: sent.error.code };
    }

    const result = await send({
        ...base,
        content: { type: 'buttons', body: buttonsBody, buttons }
    });
    return result.ok ? { ok: true } : { ok: false, errorCode: result.error.code };
}
