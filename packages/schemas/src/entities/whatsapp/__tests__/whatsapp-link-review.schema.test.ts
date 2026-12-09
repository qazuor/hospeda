import { describe, expect, it } from 'vitest';
import {
    WhatsAppLinkReviewDetailSchema,
    WhatsAppLinkReviewListQuerySchema,
    WhatsAppLinkReviewResolveInputSchema,
    WhatsAppLinkReviewStatusSchema
} from '../whatsapp-link-review.schema.js';

/** Tests for the WhatsApp link review admin schemas (HOS-2939 spec 6.8). */

describe('WhatsAppLinkReviewListQuerySchema', () => {
    it('defaults to PENDING, page 1 and pageSize 20', () => {
        // Act
        const parsed = WhatsAppLinkReviewListQuerySchema.parse({});

        // Assert
        expect(parsed).toEqual({ status: 'PENDING', page: 1, pageSize: 20 });
    });

    it('coerces page and pageSize from query strings and rejects an unknown status', () => {
        expect(
            WhatsAppLinkReviewListQuerySchema.parse({ status: 'REVOKED', page: '2', pageSize: '5' })
        ).toEqual({ status: 'REVOKED', page: 2, pageSize: 5 });
        expect(WhatsAppLinkReviewListQuerySchema.safeParse({ status: 'OPEN' }).success).toBe(false);
        expect(WhatsAppLinkReviewListQuerySchema.safeParse({ pageSize: '101' }).success).toBe(
            false
        );
    });
});

describe('WhatsAppLinkReviewResolveInputSchema (AC-14)', () => {
    it.each([
        ['missing', {}],
        ['empty', { reason: '' }],
        ['shorter than 10 after trimming', { reason: '   short    ' }],
        ['longer than 500', { reason: 'x'.repeat(501) }]
    ])('rejects a reason that is %s', (_label, body) => {
        expect(WhatsAppLinkReviewResolveInputSchema.safeParse(body).success).toBe(false);
    });

    it('accepts and trims a reason of 10 to 500 characters', () => {
        const parsed = WhatsAppLinkReviewResolveInputSchema.parse({
            reason: '  Recycled number, confirmed by phone  '
        });
        expect(parsed.reason).toBe('Recycled number, confirmed by phone');
    });

    it('carries an i18n key as the error message', () => {
        const result = WhatsAppLinkReviewResolveInputSchema.safeParse({ reason: 'short' });
        expect(result.success).toBe(false);
        if (!result.success) {
            expect(result.error.issues[0]?.message).toBe('zodError.whatsappLinkReview.reason.min');
        }
    });
});

describe('WhatsAppLinkReviewDetailSchema', () => {
    it('parses a superseded request with no active link', () => {
        const result = WhatsAppLinkReviewDetailSchema.safeParse({
            id: '7f0984e3-c16b-459d-b5c2-ae49be8c4143',
            phoneE164: '+5493442000000',
            status: 'SUPERSEDED',
            requestedAt: '2026-12-09T12:00:00.000Z',
            resolvedAt: '2026-12-09T13:00:00.000Z',
            activeLinkLinkedAt: null,
            whatsappNoticePending: false,
            resolutionReason: null,
            resolvedBy: null,
            requesterNotifiedAt: null,
            activeLink: null,
            requesterAccount: null,
            canResolve: false
        });
        expect(result.success).toBe(true);
    });

    it('lists exactly the four statuses', () => {
        expect(WhatsAppLinkReviewStatusSchema.options).toEqual([
            'PENDING',
            'REVOKED',
            'REJECTED',
            'SUPERSEDED'
        ]);
    });
});
