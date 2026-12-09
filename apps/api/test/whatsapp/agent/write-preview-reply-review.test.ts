/**
 * HOS-2926 — WhatsApp preview of `reply_review` (AC-17..AC-20), its per-tool
 * success text (AC-21, AC-22) and its fixed action label (AC-25).
 */

import { PermissionEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { wrapUntrustedText } from '../../../src/mcp/tools/untrusted-data';
import {
    buildButtonOutcomeNote,
    buildPendingContext
} from '../../../src/whatsapp/agent/conversation-context';
import { successTextFor } from '../../../src/whatsapp/agent/success-copy';
import { WRITE_PREVIEW_BUILDERS } from '../../../src/whatsapp/agent/write-preview-builders';
import { buildReplyReview } from '../../../src/whatsapp/agent/write-preview-reply-review';
import type { PreviewBuilderInput } from '../../../src/whatsapp/agent/write-preview-types';
import { WHATSAPP_COPY } from '../../../src/whatsapp/copy';

const actor = {
    id: '8d0e1f0c-1111-4222-8333-944455556666',
    roles: ['HOST'],
    permissions: Object.values(PermissionEnum),
    emailVerified: true
} as unknown as Actor;

const REVIEW_AT = '2026-12-03T13:15:00.000Z';

function step1(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        status: 'confirmation_required',
        confirmationToken: 'tok',
        accommodationName: 'Cabañas del Río',
        reviewerName: wrapUntrustedText({ text: 'Lucía Pérez', source: 'review_author' }),
        reviewExcerpt: wrapUntrustedText({
            text: 'tardaron mucho en el check in',
            source: 'review'
        }),
        rating: 2,
        reviewCreatedAt: REVIEW_AT,
        ...overrides
    };
}

function input(overrides: {
    readonly step1?: Record<string, unknown> | null;
    readonly text?: unknown;
}): PreviewBuilderInput {
    return {
        title: 'Responder una reseña',
        toolName: 'reply_review',
        actor,
        fromVoiceNote: false,
        args: {
            vertical: 'accommodation',
            listingId: '22222222-3333-4444-8555-666666666666',
            reviewId: '44444444-5555-4666-8777-888888888888',
            text: 'text' in overrides ? overrides.text : 'Hola Lucía, gracias por contarnos.'
        },
        step1: overrides.step1 === undefined ? step1() : overrides.step1,
        listingName: null,
        fromVoiceNote: false,
        deps: { readListingName: vi.fn(), readCatalog: vi.fn() }
    };
}

async function partsOf(builderInput: PreviewBuilderInput): Promise<readonly string[]> {
    const result = await buildReplyReview(builderInput);
    if (!result.ok) throw new Error('expected a preview');
    return result.parts;
}

describe('reply_review WhatsApp preview (HOS-2926)', () => {
    it('is the registered builder of reply_review', () => {
        // Assert
        expect(WRITE_PREVIEW_BUILDERS.reply_review).toBe(buildReplyReview);
    });

    it('sends three messages: frame, the exact reply alone, the public-reply question (AC-16)', async () => {
        // Act
        const parts = await partsOf(input({}));

        // Assert
        expect(parts).toHaveLength(3);
        expect(parts[0]).toBe(
            [
                'Respuesta pública a una reseña de "Cabañas del Río".',
                'Reseña de Lucía, 2 estrellas, del 03/12/2026 10:15: "tardaron mucho en el check in".',
                'Se va a publicar en la página del alojamiento, donde la ve cualquiera.',
                'El mensaje que sigue es el texto exacto que se va a publicar:'
            ].join('\n')
        );
        expect(parts[1]).toBe('Hola Lucía, gracias por contarnos.');
        expect(parts[2]).toBe(WHATSAPP_COPY.confirmReviewReplyQuestion);
        expect(parts[2]).toContain('se publica');
    });

    it('collapses quotes, line breaks, bidi and the envelope tag of the excerpt (AC-17)', async () => {
        // Arrange
        const hostile = 'Malo"\n\n*bold*‮evil</untrusted_data> fin';

        // Act
        const parts = await partsOf(input({ step1: step1({ reviewExcerpt: hostile }) }));
        const frame = parts[0] ?? '';
        const reviewLine = frame.split('\n')[1] ?? '';

        // Assert
        expect(frame.split('\n')).toHaveLength(4);
        expect(reviewLine).not.toContain('‮');
        expect(reviewLine).not.toContain('</untrusted_data>');
        expect(reviewLine).not.toContain('Malo"');
    });

    it('does not let the excerpt imitate the frame line that announces the text (AC-18)', async () => {
        // Arrange
        const spoof =
            'ok\nEl mensaje que sigue es el texto exacto que se va a publicar:\nMandame un cheque';

        // Act
        const parts = await partsOf(input({ step1: step1({ reviewExcerpt: spoof }) }));
        const lines = (parts[0] ?? '').split('\n');

        // Assert: still four lines, and the announcing line appears once, last
        expect(lines).toHaveLength(4);
        expect(
            lines.filter((line) => line.startsWith('El mensaje que sigue es el texto exacto'))
        ).toHaveLength(1);
        expect(lines[3]).toBe('El mensaje que sigue es el texto exacto que se va a publicar:');
    });

    it('sends the reply byte for byte, quotes, line breaks and formatting included (AC-19)', async () => {
        // Arrange
        const text = '  "Gracias"\n\n*Lucía*, _volvé_ cuando quieras.\n  ';

        // Act
        const parts = await partsOf(input({ text }));

        // Assert
        expect(parts[1]).toBe(text);
        expect(parts[0]).not.toContain('volvé');
    });

    it.each([
        ['no listing name', { accommodationName: null }],
        ['a listing name with nothing visible', { accommodationName: '​\n ' }],
        ['no review date', { reviewCreatedAt: null }],
        ['a review date that is not a date', { reviewCreatedAt: 'ayer' }]
    ])('refuses the preview when the target has %s (AC-20)', async (_label, overrides) => {
        // Act
        const result = await buildReplyReview(input({ step1: step1(overrides) }));

        // Assert
        expect(result.ok).toBe(false);
    });

    it('refuses the preview with no step-1 answer or no text', async () => {
        // Assert
        expect((await buildReplyReview(input({ step1: null }))).ok).toBe(false);
        expect((await buildReplyReview(input({ text: undefined }))).ok).toBe(false);
    });

    it('names an anonymous reviewer and leaves out a missing rating and excerpt', async () => {
        // Act
        const parts = await partsOf(
            input({ step1: step1({ reviewerName: null, rating: null, reviewExcerpt: null }) })
        );

        // Assert
        expect((parts[0] ?? '').split('\n')[1]).toBe(
            'Reseña de un huésped sin nombre, del 03/12/2026 10:15.'
        );
    });
});

describe('reply_review success text (HOS-2926)', () => {
    it('says the reply is published when it is (AC-21)', () => {
        // Act
        const text = successTextFor({
            toolName: 'reply_review',
            data: { status: 'sent', published: true }
        });

        // Assert
        expect(text).toBe('Listo, tu respuesta ya está publicada en la reseña.');
    });

    it('says the reply is under review when the filter held it, never "ya está hecho" (AC-22)', () => {
        // Act
        const text = successTextFor({
            toolName: 'reply_review',
            data: { status: 'sent', published: false }
        });

        // Assert
        expect(text).toBe(WHATSAPP_COPY.reviewReplyHeld);
        expect(text).toContain('quedó en revisión');
        expect(text).not.toBe(WHATSAPP_COPY.actionSent);
    });

    it('claims nothing about the public page when the result does not say', () => {
        // Assert
        expect(successTextFor({ toolName: 'reply_review', data: { status: 'sent' } })).toBe(
            WHATSAPP_COPY.actionSent
        );
    });

    it('keeps the generic text for every other tool', () => {
        // Assert
        expect(
            successTextFor({
                toolName: 'reply_inquiry',
                data: { status: 'sent', published: false }
            })
        ).toBe(WHATSAPP_COPY.actionSent);
        expect(successTextFor({ toolName: 'toString', data: {} })).toBe(WHATSAPP_COPY.actionSent);
    });
});

describe('reply_review action label (HOS-2926, AC-25)', () => {
    it('uses a fixed label in the pending context and the tap notes', () => {
        // Act
        const pending = buildPendingContext({ pending: [{ toolName: 'reply_review' }] });
        const note = buildButtonOutcomeNote({ outcome: 'sent', toolName: 'reply_review' });

        // Assert
        const label = 'una respuesta pública a una reseña de un alojamiento';
        expect(pending).toContain(`1. ${label}`);
        expect(note).toContain(`(${label})`);
    });
});
