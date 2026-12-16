/**
 * @file review-confirmation.test.ts
 * @description The confirmation of a submitted venue/experience review follows the status the API
 * persisted (HOS-3116), and never promises visibility the API did not confirm.
 */
import { describe, expect, it } from 'vitest';
import {
    getReviewConfirmationText,
    readReviewConfirmation,
    resolveReviewConfirmation
} from '../../src/lib/review-confirmation';

const t = (key: string, fallback?: string) => fallback ?? key;

describe('resolveReviewConfirmation', () => {
    it.each([
        [{ moderationState: 'APPROVED' }, 'published'],
        [{ moderationState: 'PENDING' }, 'pending'],
        [{ moderationState: 'REJECTED' }, 'pending'],
        [{}, 'pending'],
        [null, 'pending'],
        ['APPROVED', 'pending']
    ])('%j -> %s', (data, expected) => {
        expect(resolveReviewConfirmation({ data })).toBe(expected);
    });
});

describe('readReviewConfirmation', () => {
    it('reads the persisted status from the response body', async () => {
        const response = new Response(JSON.stringify({ data: { moderationState: 'APPROVED' } }));

        await expect(readReviewConfirmation({ response })).resolves.toBe('published');
    });

    it('falls back to pending when the body is not JSON', async () => {
        await expect(readReviewConfirmation({ response: new Response('nope') })).resolves.toBe(
            'pending'
        );
    });
});

describe('getReviewConfirmationText', () => {
    it('uses the published keys for a published review', () => {
        const text = getReviewConfirmationText({ confirmation: 'published', t: (key) => key });

        expect(text).toEqual({
            title: 'review.venueSidebar.publishedTitle',
            banner: 'review.venueSidebar.publishedBanner',
            notice: 'review.form.venue.publishedNotice'
        });
    });

    it('uses the pending keys and fallbacks for a held review', () => {
        const text = getReviewConfirmationText({ confirmation: 'pending', t });

        expect(text.title).toBe('Reseña en revisión');
        expect(text.notice).toMatch(/pendiente de aprobación/);
    });
});
