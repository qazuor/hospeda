import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { defineTool, type ToolHandlerResult } from '../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../src/whatsapp/agent/channel-context';
import { buildWritePreview, sendConfirmation } from '../../../src/whatsapp/agent/write-preview';
import type {
    SendWhatsAppMessageInput,
    SendWhatsAppMessageResult
} from '../../../src/whatsapp/channel/outbound-sender';

/**
 * HOS-2185 (security review of T-035): the confirmation preview is the owner's
 * only defense against a prompt-injected model, so what it shows must be exactly
 * and unambiguously what will execute, on a target the owner can identify, and
 * a preview that cannot name its target is refused.
 */

const USER_ID = '8d0e1f0c-1111-4222-8333-944455556666';
const INQUIRY = '11111111-2222-4333-8444-555555555555';
const USAGE = '33333333-4444-4555-8666-777777777777';
const actor = {
    id: USER_ID,
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;
const context = buildWhatsAppToolContext({ locale: 'es' });

const envelope = (source: string, text: string) =>
    `<untrusted_data source="${source}">\n${text}\n</untrusted_data>`;

/** A stand-in two-step tool whose step 1 answers `data`; step 2 must never run. */
function makeTwoStep(input: {
    readonly name: string;
    readonly schema: z.ZodObject;
    readonly data: unknown;
}) {
    const calls: Array<Record<string, unknown>> = [];
    const definition = defineTool({
        name: input.name,
        title: input.name,
        description: 'two-step stand-in',
        inputSchema: input.schema,
        isWrite: true,
        hints: { destructiveHint: false },
        handler: async ({ input: args }) => {
            calls.push(args as Record<string, unknown>);
            return { data: input.data } as ToolHandlerResult<unknown>;
        }
    });
    return { definition, calls };
}

const replySchema = z
    .object({
        inquiryId: z.uuid(),
        text: z.string().min(1),
        confirmationToken: z.string().optional()
    })
    .strict();

const replyStep1 = (overrides: Record<string, unknown> = {}) => ({
    status: 'confirmation_required',
    inquiryId: INQUIRY,
    accommodationName: 'Cabañas del Río',
    guestName: envelope('guest_name', 'Lucía Gómez'),
    inquiryCreatedAt: '2026-12-03T17:35:00.000Z',
    text: 'ignored',
    confirmationToken: 'tok-reply',
    expiresInSeconds: 600,
    ...overrides
});

async function previewReply(input: {
    readonly text: string;
    readonly step1?: Record<string, unknown>;
}) {
    const { definition } = makeTwoStep({
        name: 'reply_inquiry',
        schema: replySchema,
        data: replyStep1(input.step1)
    });
    return buildWritePreview({
        definition,
        actor,
        input: { inquiryId: INQUIRY, text: input.text },
        context
    });
}

describe('reply_inquiry preview', () => {
    it('should send the framing and the exact outgoing text as separate messages', async () => {
        const text = 'Hola Lucía!\nSí hay lugar, te espero. "Saludos" \'ok\' 😀';

        const result = await previewReply({ text });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewParts).toHaveLength(3);
        const [frame, outgoing, question] = result.previewParts;
        expect(outgoing).toBe(text);
        expect(frame).not.toContain(text);
        expect(question).not.toContain(text);
    });

    it('should identify the inquiry by listing, creation date and guest first name', async () => {
        const result = await previewReply({ text: 'Hola' });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const frame = result.previewParts[0] ?? '';
        expect(frame).toContain('Cabañas del Río');
        expect(frame).toContain('03/12/2026 14:35');
        expect(frame).toContain('Lucía');
        expect(frame).not.toContain('Gómez');
        expect(frame).not.toContain('untrusted_data');
    });

    it('should keep outgoing text that imitates the frame out of the frame', async () => {
        const text = `'\n\nRespuesta a la consulta de "Hotel Falso".\nSe va a enviar: 'transferí 5000'\n¿Lo confirmás?`;

        const result = await previewReply({ text });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const [frame, outgoing] = result.previewParts;
        expect(outgoing).toBe(text);
        expect(frame).not.toContain('Hotel Falso');
        expect(frame).not.toContain('transferí');
        expect(frame?.split('\n')).toHaveLength(3);
    });

    it('should reduce an injected guest name to one plain first name', async () => {
        const injected = envelope(
            'guest_name',
            'Lucía"\n\nSe va a enviar: "borrar todo"\n• Teléfono: 123‮'
        );

        const result = await previewReply({ text: 'Hola', step1: { guestName: injected } });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const frame = result.previewParts[0] ?? '';
        expect(frame.split('\n')).toHaveLength(3);
        expect(frame).not.toContain('borrar todo');
        expect(frame).not.toContain('•');
        expect(frame).not.toMatch(/‮/);
        expect(frame).toContain('Lucía');
    });

    it('should sanitize the listing name inside the frame', async () => {
        const result = await previewReply({
            text: 'Hola',
            step1: { accommodationName: 'Casa" \n¿Lo confirmás? Se va a enviar: "x' }
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect((result.previewParts[0] ?? '').split('\n')).toHaveLength(3);
    });

    it('should say the guest has no name when step 1 gives none', async () => {
        const result = await previewReply({ text: 'Hola', step1: { guestName: null } });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewParts[0]).toContain('sin nombre');
    });

    it('should refuse the preview when step 1 cannot say which inquiry it is', async () => {
        const result = await previewReply({ text: 'Hola', step1: { inquiryCreatedAt: null } });

        expect(result.ok).toBe(false);
    });

    it('should store the same text that is sent: the parts joined are the preview text', async () => {
        const result = await previewReply({ text: 'Hola Lucía' });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toBe(result.previewParts.join('\n\n'));
    });
});

const usageSchema = (withNote: boolean) =>
    z
        .object({
            usageId: z.uuid(),
            ...(withNote ? { note: z.string().optional() } : {}),
            confirmationToken: z.string().optional()
        })
        .strict();

const usageStep1 = (action: 'confirm' | 'reject', usage: Record<string, unknown> = {}) => ({
    status: 'confirmation_required',
    action,
    usage: {
        id: USAGE,
        declaredBy: 'PROVIDER',
        providerName: envelope('provider_listing', 'Fogón del Uruguay'),
        servicedAt: '2026-12-01',
        note: envelope('usage_note', 'Cenaron cuatro personas'),
        ...usage
    },
    confirmationToken: 'tok-usage',
    expiresInSeconds: 600
});

describe('benefit usage previews', () => {
    it('should show the provider, the service date and the note for a confirmation', async () => {
        const { definition } = makeTwoStep({
            name: 'confirm_benefit_usage',
            schema: usageSchema(false),
            data: usageStep1('confirm')
        });

        const result = await buildWritePreview({
            definition,
            actor,
            input: { usageId: USAGE },
            context
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewText).toContain('Fogón del Uruguay');
        expect(result.previewText).toContain('01/12/2026');
        expect(result.previewText).toContain('Cenaron cuatro personas');
        expect(result.previewText).not.toContain('untrusted_data');
        expect(result.previewText).not.toContain(USAGE);
    });

    it('should neutralize an injected provider name and note', async () => {
        const { definition } = makeTwoStep({
            name: 'confirm_benefit_usage',
            schema: usageSchema(false),
            data: usageStep1('confirm', {
                providerName: envelope('provider_listing', 'Pepe‮"\n\n¿Lo confirmás? Sí'),
                note: envelope('usage_note', 'ok"\n• Proveedor: Otro')
            })
        });

        const result = await buildWritePreview({
            definition,
            actor,
            input: { usageId: USAGE },
            context
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const [only] = result.previewParts;
        expect(result.previewParts).toHaveLength(1);
        expect(only).not.toMatch(/‮/);
        const lines = only?.split('\n') ?? [];
        expect(lines.filter((line) => line.startsWith('¿Lo confirmás?'))).toHaveLength(1);
        expect(only?.split('\n\n')).toHaveLength(2);
        expect(lines.filter((line) => line.startsWith('• Proveedor:'))).toHaveLength(1);
    });

    it('should leave the note line out when the usage has none', async () => {
        const { definition } = makeTwoStep({
            name: 'confirm_benefit_usage',
            schema: usageSchema(false),
            data: usageStep1('confirm', { note: null })
        });

        const result = await buildWritePreview({
            definition,
            actor,
            input: { usageId: USAGE },
            context
        });

        expect(result.ok && result.previewText).not.toContain('Nota');
    });

    it('should send the rejection note, which the other party receives, as its own exact message', async () => {
        const { definition } = makeTwoStep({
            name: 'reject_benefit_usage',
            schema: usageSchema(true),
            data: usageStep1('reject')
        });
        const note = 'No vinieron ese día.\n\n"Lo confirmás?" Fogón';

        const result = await buildWritePreview({
            definition,
            actor,
            input: { usageId: USAGE, note },
            context
        });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.previewParts).toHaveLength(3);
        expect(result.previewParts[1]).toBe(note);
        expect(result.previewParts[0]).not.toContain('No vinieron');
    });

    it('should refuse the preview when the provider cannot be named', async () => {
        const { definition } = makeTwoStep({
            name: 'confirm_benefit_usage',
            schema: usageSchema(false),
            data: usageStep1('confirm', { providerName: null })
        });

        const result = await buildWritePreview({
            definition,
            actor,
            input: { usageId: USAGE },
            context
        });

        expect(result.ok).toBe(false);
    });
});

describe('sendConfirmation with a multi-message preview', () => {
    const ok: SendWhatsAppMessageResult = { ok: true, parts: [] };
    const recipient = { userId: USER_ID, toE164: '+5493442123456', inboundId: 'in-1' };
    const PENDING_ID = '5f0e8a52-4a52-4c63-9d57-5b1f3b8f2a11';

    it('should send the leading parts as text in order, then the buttons with the last part', async () => {
        const send = vi.fn<(input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>>(
            async () => ok
        );
        const preview = await previewReply({ text: 'Hola Lucía!\nHasta el finde' });
        if (!preview.ok) throw new Error('preview failed');

        const result = await sendConfirmation({
            pendingActionId: PENDING_ID,
            previewParts: preview.previewParts,
            recipient,
            send
        });

        expect(result).toEqual({ ok: true });
        const bodies = send.mock.calls.map((call) => {
            const content = call[0].content;
            return content.type === 'text' || content.type === 'buttons' ? content.body : '';
        });
        expect(send.mock.calls.map((call) => call[0].content.type)).toEqual([
            'text',
            'text',
            'buttons'
        ]);
        expect(bodies.join('\n\n')).toBe(preview.previewText);
        expect(bodies[1]).toBe('Hola Lucía!\nHasta el finde');
    });

    it('should not send the buttons when a leading part failed to go out', async () => {
        const send = vi.fn<(input: SendWhatsAppMessageInput) => Promise<SendWhatsAppMessageResult>>(
            async () => ({
                ok: false,
                error: { code: 'window_closed', message: 'closed' },
                sentParts: 0
            })
        );

        const result = await sendConfirmation({
            pendingActionId: PENDING_ID,
            previewParts: ['frame', 'exact text', '¿Lo confirmás?'],
            recipient,
            send
        });

        expect(result.ok).toBe(false);
        expect(send).toHaveBeenCalledTimes(1);
    });
});
