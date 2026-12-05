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
 * The guest's name that step 1 returns is third-party text inside an
 * `<untrusted_data>` envelope meant for the model. It is not shown in the
 * preview, so the owner never sees envelope markup and no third-party text
 * reaches the confirmation message.
 *
 * @module whatsapp/agent/write-preview
 */

import type { Actor } from '@repo/service-core';
import { z } from 'zod';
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
import { buildReplyInquiryPreview, buildWritePreviewText, WHATSAPP_COPY } from '../copy';
import { toButtonIds } from './pending-action-store';

/**
 * Write tools whose first call is a side-effect-free preview that issues a
 * confirmation token. Only these may be called at preview time. Kept in sync
 * with the registry by a test (every write tool whose schema carries
 * `confirmationToken`).
 */
export const TWO_STEP_WRITE_TOOLS: ReadonlySet<string> = new Set([
    'reply_inquiry',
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

/** Spanish labels of the fields a listing edit may carry. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
    name: 'Nombre',
    summary: 'Resumen',
    description: 'Descripción',
    phone: 'Teléfono',
    website: 'Sitio web',
    openingHours: 'Horarios',
    contactInfo: 'Contacto',
    amenityIds: 'Comodidades',
    featureIds: 'Características'
};

/** Fields that identify the target, not a value to show as a change. */
const HIDDEN_FIELDS: ReadonlySet<string> = new Set(['vertical', 'id', 'confirmationToken']);

/** Result of reading a listing's name. */
export type ListingNameResult =
    | { readonly ok: true; readonly name: string }
    | { readonly ok: false; readonly failure: ToolFailure };

/** Ports of {@link buildWritePreview}. */
export interface WritePreviewDeps {
    /** Reads the name of a listing the actor owns (a foreign or missing one fails as not found). */
    readonly readListingName: (input: {
        readonly actor: Actor;
        readonly context: ToolContext;
        readonly vertical: string;
        readonly id: string;
    }) => Promise<ListingNameResult>;
}

/** Reads the name through `get_listing`: same ownership rules as any read. */
const readListingNameViaTool: WritePreviewDeps['readListingName'] = async (input) => {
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
          /** The text the owner confirms, built from the exact stored input. */
          readonly previewText: string;
          /** Step-1 token of a two-step tool, `null` for the others. */
          readonly confirmationToken: string | null;
      }
    | { readonly ok: false; readonly failure: ToolFailure };

function formatValue(value: unknown): string {
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return `${value.length} elemento(s)`;
    return JSON.stringify(value);
}

/** One line per field the call changes, in Spanish. */
function describeFields(input: Readonly<Record<string, unknown>>): string[] {
    return Object.entries(input)
        .filter(([key, value]) => !HIDDEN_FIELDS.has(key) && value !== undefined)
        .map(([key, value]) => `${FIELD_LABELS[key] ?? key}: ${formatValue(value)}`);
}

/** The lines of the preview for one tool: what exactly will change. */
function describeChange(input: {
    readonly toolName: string;
    readonly args: Readonly<Record<string, unknown>>;
}): string[] {
    const { toolName, args } = input;
    if (toolName === 'set_listing_publication') {
        return [
            args.action === 'pause'
                ? 'Pausar la publicación: deja de verse en el sitio'
                : 'Volver a poner la publicación en línea'
        ];
    }
    if (toolName === 'update_listing_amenities') {
        const count = (value: unknown): number => (Array.isArray(value) ? value.length : 0);
        return [
            `Categoría: ${formatValue(args.category)} (${formatValue(args.kind)})`,
            `Agregar: ${count(args.add)}`,
            `Quitar: ${count(args.remove)}`
        ];
    }
    return describeFields(args);
}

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
}): Promise<WritePreviewResult> {
    const { definition, actor, context } = input;
    const args = input.input;
    const readListingName = (input.deps ?? { readListingName: readListingNameViaTool })
        .readListingName;

    let confirmationToken: string | null = null;
    let listingName: string | null = null;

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
    } else if (isNonEmptyString(args.vertical) && isNonEmptyString(args.id)) {
        const read = await readListingName({
            actor,
            context,
            vertical: args.vertical,
            id: args.id
        });
        if (!read.ok) return { ok: false, failure: read.failure };
        listingName = read.name;
    }

    if (definition.name === 'reply_inquiry' && typeof args.text === 'string') {
        return {
            ok: true,
            previewText: buildReplyInquiryPreview({ listingName, text: args.text }),
            confirmationToken
        };
    }
    return {
        ok: true,
        previewText: buildWritePreviewText({
            title: definition.title,
            listingName: listingName ?? (isNonEmptyString(args.name) ? args.name : null),
            lines: describeChange({ toolName: definition.name, args })
        }),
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
 * pending action. A preview that does not fit in a button message body is sent
 * first as plain text, whole and unchanged, then the buttons follow.
 *
 * @param input - Pending action id, the preview, the recipient and an optional sender.
 * @returns `{ ok: true }`, or the sender's error code (the preview did not reach the owner).
 */
export async function sendConfirmation(input: {
    readonly pendingActionId: string;
    readonly previewText: string;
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

    let buttonsBody = input.previewText;
    if (input.previewText.length > WHATSAPP_BUTTON_BODY_LIMIT) {
        const preview = await send({
            ...base,
            content: { type: 'text', body: input.previewText }
        });
        if (!preview.ok) return { ok: false, errorCode: preview.error.code };
        buttonsBody = WHATSAPP_COPY.confirmButtonsPrompt;
    }

    const result = await send({
        ...base,
        content: { type: 'buttons', body: buttonsBody, buttons }
    });
    return result.ok ? { ok: true } : { ok: false, errorCode: result.error.code };
}
