import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { MCP_TOOL_DEFINITIONS } from '../../../src/mcp/tools/registry';
import { defineTool, type ToolHandlerResult } from '../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import { toButtonIds } from '../../../src/whatsapp/agent/pending-action-store';
import {
    buildWritePreview,
    sendConfirmation,
    TWO_STEP_WRITE_TOOLS,
    type WritePreviewDeps
} from '../../../src/whatsapp/agent/write-preview';
import type {
    SendWhatsAppMessageInput,
    SendWhatsAppMessageResult
} from '../../../src/whatsapp/channel/outbound-sender';
import {
    WHATSAPP_BUTTON_BODY_LIMIT,
    WHATSAPP_BUTTON_TITLE_LIMIT,
    WHATSAPP_MAX_BUTTONS
} from '../../../src/whatsapp/channel/whatsapp-client';

/**
 * HOS-2185 T-035: write previews, moderation at preview and the Enviar /
 * Cancelar buttons (spec 6.6, AC-8, AC-9). Safety property under test: a write
 * never runs before the owner confirms, and the preview shown is built from the
 * exact input that is stored.
 */

const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const PENDING_ID = '5f0e8a52-4a52-4c63-9d57-5b1f3b8f2a11';
const INQUIRY = '11111111-2222-4333-8444-555555555555';
const LISTING = '22222222-3333-4444-8555-666666666666';
const actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });

/** A stand-in for `reply_inquiry`: step 1 previews, step 2 "sends". */
function makeReplyInquiry(input?: { readonly step1?: ToolHandlerResult<unknown> }) {
    const step1Calls: Array<Record<string, unknown>> = [];
    const step2 = vi.fn();
    const definition = defineTool({
        name: 'reply_inquiry',
        title: 'Responder consulta',
        description: 'replies',
        inputSchema: z
            .object({
                inquiryId: z.uuid(),
                text: z.string().min(1),
                confirmationToken: z.string().min(1).optional()
            })
            .strict(),
        isWrite: true,
        hints: { destructiveHint: false },
        handler: async ({ input: args }) => {
            if (args.confirmationToken !== undefined) {
                step2(args);
                return { data: { status: 'sent' } };
            }
            step1Calls.push(args);
            return (
                input?.step1 ?? {
                    data: {
                        status: 'confirmation_required',
                        inquiryId: args.inquiryId,
                        accommodationName: 'Cabañas del Río',
                        guestName: '<untrusted_data source="guest_name">Lucía</untrusted_data>',
                        inquiryCreatedAt: '2026-12-03T17:35:00.000Z',
                        text: args.text,
                        confirmationToken: 'tok-123',
                        expiresInSeconds: 600
                    }
                }
            );
        }
    });
    return { definition, step1Calls, step2 };
}

/** A write tool with NO token step: running it at preview would execute it. */
function makeListingEdit() {
    const handler = vi.fn();
    const definition = defineTool({
        name: 'update_listing_basic',
        title: 'Actualizar datos básicos',
        description: 'edits',
        inputSchema: z
            .object({
                vertical: z.enum(['accommodation', 'venue', 'experience']),
                id: z.uuid(),
                description: z.string().optional(),
                phone: z.string().optional()
            })
            .strict(),
        isWrite: true,
        hints: { destructiveHint: true },
        handler
    });
    return { definition, handler };
}

const deps = (name: string | null = 'Cabañas del Río'): WritePreviewDeps => ({
    readListingName: async () =>
        name === null
            ? {
                  ok: false,
                  failure: {
                      kind: 'error',
                      code: ServiceErrorCode.NOT_FOUND,
                      message: 'No encontrado: no existe o no pertenece a tu cuenta.',
                      requiresReauthentication: false,
                      unexpected: false
                  }
              }
            : { ok: true, name }
});

describe('buildWritePreview', () => {
    it('should preview reply_inquiry with the listing name and the exact text (AC-9)', async () => {
        const { definition, step1Calls, step2 } = makeReplyInquiry();
        const text = 'Hola Lucía!\nSí hay lugar el finde, te espero. "Saludos" \'ok\' 😀';

        const result = await buildWritePreview({
            definition,
            actor,
            input: { inquiryId: INQUIRY, text },
            context
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Cabañas del Río');
        expect(result.previewParts[1]).toBe(text);
        expect(result.confirmationToken).toBe('tok-123');
        expect(step1Calls).toEqual([{ inquiryId: INQUIRY, text }]);
        expect(step2).not.toHaveBeenCalled();
    });

    it('should add the transcription warning to a reply dictated by voice note (HOS-2923 AC-8)', async () => {
        const { definition } = makeReplyInquiry();
        const text = 'Hola Lucía, sí hay lugar el finde.';

        const result = await buildWritePreview({
            definition,
            actor,
            input: { inquiryId: INQUIRY, text },
            context,
            fromVoiceNote: true
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewParts[0]).toContain(
            'Lo transcribí de tu audio: revisalo antes de enviarlo.'
        );
        expect(result.previewParts[1]).toBe(text);
    });

    it('should not add the transcription warning to a typed reply', async () => {
        const { definition } = makeReplyInquiry();

        const result = await buildWritePreview({
            definition,
            actor,
            input: { inquiryId: INQUIRY, text: 'Hola' },
            context
        });

        expect(result.ok && result.previewText).not.toContain('Lo transcribí de tu audio');
    });

    it('should not show the third-party guest name envelope in the preview', async () => {
        const { definition } = makeReplyInquiry();

        const result = await buildWritePreview({
            definition,
            actor,
            input: { inquiryId: INQUIRY, text: 'Hola' },
            context
        });

        expect(result.ok && result.previewText).not.toContain('untrusted_data');
    });

    it('should report a moderation rejection and produce no preview (AC-9)', async () => {
        const { definition, step2 } = makeReplyInquiry({
            step1: {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'blocked',
                    reason: 'MESSAGE_CONTENT_BLOCKED'
                }
            }
        });

        const result = await buildWritePreview({
            definition,
            actor,
            input: { inquiryId: INQUIRY, text: 'texto bloqueado' },
            context
        });

        expect(result.ok).toBe(false);
        expect(step2).not.toHaveBeenCalled();
    });

    it('should fail closed when a two-step tool answers anything but a preview', async () => {
        const { definition } = makeReplyInquiry({
            step1: { data: { status: 'sent', messageId: 'm1' } }
        });

        const result = await buildWritePreview({
            definition,
            actor,
            input: { inquiryId: INQUIRY, text: 'Hola' },
            context
        });

        expect(result.ok).toBe(false);
    });

    it('should never run a write tool that has no token step (the preview is not a dry run)', async () => {
        const { definition, handler } = makeListingEdit();

        const result = await buildWritePreview({
            definition,
            actor,
            input: { vertical: 'accommodation', id: LISTING, description: 'Nueva descripción' },
            context,
            deps: deps()
        });

        expect(handler).not.toHaveBeenCalled();
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Cabañas del Río');
        expect(result.previewText).toContain('Nueva descripción');
        expect(result.confirmationToken).toBeNull();
    });

    it('should show the new value of a listing edit', async () => {
        const { definition } = makeListingEdit();

        const result = await buildWritePreview({
            definition,
            actor,
            input: { vertical: 'venue', id: LISTING, phone: '+54 9 3442 555555' },
            context,
            deps: deps('Salón Uruguay')
        });

        expect(result.ok && result.previewText).toContain('+54 9 3442 555555');
        expect(result.ok && result.previewText).toContain('Salón Uruguay');
    });

    it('should refuse a listing edit on a listing the owner cannot see (AC-10)', async () => {
        const { definition, handler } = makeListingEdit();

        const result = await buildWritePreview({
            definition,
            actor,
            input: { vertical: 'accommodation', id: LISTING, description: 'x' },
            context,
            deps: deps(null)
        });

        expect(result.ok).toBe(false);
        expect(handler).not.toHaveBeenCalled();
    });

    it('should fail closed when a tool is on the two-step list but its schema has no token', async () => {
        const handler = vi.fn();
        const definition = defineTool({
            name: 'reply_inquiry',
            title: 'Responder consulta',
            description: 'replies',
            inputSchema: z.object({ inquiryId: z.uuid(), text: z.string() }).strict(),
            isWrite: true,
            hints: { destructiveHint: false },
            handler
        });

        const result = await buildWritePreview({
            definition,
            actor,
            input: { inquiryId: INQUIRY, text: 'Hola' },
            context
        });

        expect(result.ok).toBe(false);
        expect(handler).not.toHaveBeenCalled();
    });

    it('should keep the two-step list in sync with the registry', () => {
        const withToken = MCP_TOOL_DEFINITIONS.filter(
            (d) => d.isWrite && 'confirmationToken' in d.inputSchema.shape
        ).map((d) => d.name);
        expect([...TWO_STEP_WRITE_TOOLS].sort()).toEqual(withToken.sort());
    });

    it('should build a preview for every write tool of the registry without throwing', async () => {
        const writes = MCP_TOOL_DEFINITIONS.filter((d) => d.isWrite);
        for (const definition of writes) {
            const handler = vi.spyOn(definition, 'handler').mockResolvedValue({
                data: { status: 'confirmation_required', confirmationToken: 't' }
            } as never);
            const call = buildWritePreview({
                definition,
                actor,
                input: {},
                context,
                deps: deps()
            });
            await expect(call).resolves.toBeDefined();
            handler.mockRestore();
        }
    });
});

describe('sendConfirmation', () => {
    const recipient = { userId: USER_ID, toE164: '+5493442123456', inboundId: 'in-1' };
    const ok: SendWhatsAppMessageResult = { ok: true, parts: [] };

    it('should send the preview with Enviar and Cancelar bound to the pending action (AC-8)', async () => {
        const send = vi.fn<(input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>>(
            async () => ok
        );

        const result = await sendConfirmation({
            pendingActionId: PENDING_ID,
            previewParts: ["Se va a enviar: 'Hola'"],
            recipient,
            send
        });

        const ids = toButtonIds({ id: PENDING_ID });
        expect(result).toEqual({ ok: true });
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0]?.[0]).toMatchObject({
            userId: USER_ID,
            toE164: '+5493442123456',
            kind: 'confirmation',
            inboundId: 'in-1',
            content: {
                type: 'buttons',
                body: "Se va a enviar: 'Hola'",
                buttons: [
                    { id: ids.send, title: 'Enviar' },
                    { id: ids.cancel, title: 'Cancelar' }
                ]
            }
        });
    });

    it('should keep every button within the Meta limits encoded in the client', async () => {
        const send = vi.fn<(input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>>(
            async () => ok
        );

        await sendConfirmation({
            pendingActionId: PENDING_ID,
            previewParts: ['x'],
            recipient,
            send
        });

        const content = send.mock.calls[0]?.[0].content;
        expect(content?.type).toBe('buttons');
        if (content?.type !== 'buttons') return;
        expect(content.buttons.length).toBeLessThanOrEqual(WHATSAPP_MAX_BUTTONS);
        for (const button of content.buttons) {
            expect(button.title.length).toBeLessThanOrEqual(WHATSAPP_BUTTON_TITLE_LIMIT);
        }
    });

    it('should send a preview longer than the button body as text first, untouched', async () => {
        const send = vi.fn<(input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>>(
            async () => ok
        );
        const previewText = `Se va a enviar: '${'a'.repeat(WHATSAPP_BUTTON_BODY_LIMIT + 1)}'`;

        await sendConfirmation({
            pendingActionId: PENDING_ID,
            previewParts: [previewText],
            recipient,
            send
        });

        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[0]?.[0]).toMatchObject({
            kind: 'confirmation',
            content: { type: 'text', body: previewText }
        });
        const second = send.mock.calls[1]?.[0].content;
        expect(second?.type).toBe('buttons');
        if (second?.type !== 'buttons') return;
        expect(second.body.length).toBeLessThanOrEqual(WHATSAPP_BUTTON_BODY_LIMIT);
        expect(second.buttons.map((b) => b.id)).toEqual(
            Object.values(toButtonIds({ id: PENDING_ID }))
        );
    });

    it('should not send the buttons when the long preview itself failed to go out', async () => {
        const send = vi.fn<(input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>>(
            async () => ({
                ok: false,
                error: { code: 'window_closed', message: 'closed' },
                sentParts: 0
            })
        );

        const result = await sendConfirmation({
            pendingActionId: PENDING_ID,
            previewParts: ['a'.repeat(WHATSAPP_BUTTON_BODY_LIMIT + 1)],
            recipient,
            send
        });

        expect(result.ok).toBe(false);
        expect(send).toHaveBeenCalledTimes(1);
    });

    it('should report a failed send', async () => {
        const send = vi.fn<(input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>>(
            async () => ({
                ok: false,
                error: { code: 'not_configured', message: 'no creds' },
                sentParts: 0
            })
        );

        const result = await sendConfirmation({
            pendingActionId: PENDING_ID,
            previewParts: ['x'],
            recipient,
            send
        });

        expect(result).toEqual({ ok: false, errorCode: 'not_configured' });
    });
});
