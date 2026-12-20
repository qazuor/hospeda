/**
 * Unit tests for the venue notice unsubscribe token (HOS-2267 6.5).
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    createVenueNotificationToken,
    verifyVenueNotificationToken
} from '../../../src/utils/venue-notifications/unsubscribe-token';

const SECRET = 'current-secret-current-secret-current';
const PREV = 'previous-secret-previous-secret-prev';
const ID = '3f1c7a52-9d0e-4b6a-8c11-5a2e7b9d4f01';

const forge = ({ payload, secret }: { payload: unknown; secret: string }): string => {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', secret).update(body).digest().toString('base64url');
    return `${body}.${sig}`;
};

describe('venue notification token', () => {
    it.each(['venue_event', 'venue_follow'] as const)('round-trips a %s token', (kind) => {
        // Arrange
        const token = createVenueNotificationToken({ id: ID, kind, secret: SECRET });
        // Act
        const result = verifyVenueNotificationToken({ token, secret: SECRET });
        // Assert
        expect(result).toEqual({ ok: true, id: ID, kind });
    });

    it('is stable: the same input gives the same token', () => {
        const a = createVenueNotificationToken({ id: ID, kind: 'venue_event', secret: SECRET });
        const b = createVenueNotificationToken({ id: ID, kind: 'venue_event', secret: SECRET });
        expect(a).toBe(b);
    });

    it('refuses a tampered payload (kind swapped, signature kept)', () => {
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_event', secret: SECRET });
        const [, sig] = token.split('.');
        const swapped = Buffer.from(JSON.stringify({ s: ID, k: 'venue_follow' }), 'utf8').toString(
            'base64url'
        );
        const result = verifyVenueNotificationToken({ token: `${swapped}.${sig}`, secret: SECRET });
        expect(result).toEqual({ ok: false, reason: 'bad_signature' });
    });

    it('refuses a tampered signature', () => {
        const token = createVenueNotificationToken({
            id: ID,
            kind: 'venue_follow',
            secret: SECRET
        });
        const tampered = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;
        const result = verifyVenueNotificationToken({ token: tampered, secret: SECRET });
        expect(result.ok).toBe(false);
    });

    it('refuses a token signed with another secret', () => {
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_follow', secret: PREV });
        const result = verifyVenueNotificationToken({ token, secret: SECRET });
        expect(result).toEqual({ ok: false, reason: 'bad_signature' });
    });

    it('refuses a validly signed token with an unknown kind', () => {
        const token = forge({ payload: { s: ID, k: 'newsletter' }, secret: SECRET });
        const result = verifyVenueNotificationToken({ token, secret: SECRET });
        expect(result).toEqual({ ok: false, reason: 'bad_payload' });
    });

    it('refuses a validly signed newsletter-shaped token (foreign family)', () => {
        const token = forge({ payload: { sid: ID, ch: 'email' }, secret: SECRET });
        const result = verifyVenueNotificationToken({ token, secret: SECRET });
        expect(result).toEqual({ ok: false, reason: 'bad_payload' });
    });

    it('refuses a validly signed token whose id is not a UUID', () => {
        const token = forge({ payload: { s: 'not-a-uuid', k: 'venue_event' }, secret: SECRET });
        const result = verifyVenueNotificationToken({ token, secret: SECRET });
        expect(result).toEqual({ ok: false, reason: 'bad_payload' });
    });

    it('accepts a token signed with the previous secret (key rotation)', () => {
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_event', secret: PREV });
        const result = verifyVenueNotificationToken({
            token,
            secret: SECRET,
            secretPrev: PREV
        });
        expect(result).toEqual({ ok: true, id: ID, kind: 'venue_event' });
    });

    it.each([
        ['empty', '', 'empty'],
        ['no dot', 'abcdef', 'malformed'],
        ['leading dot', '.abc', 'malformed'],
        ['trailing dot', 'abc.', 'malformed'],
        ['oversized', `${'a'.repeat(2000)}.b`, 'malformed']
    ])('refuses a %s token without throwing', (_name, token, reason) => {
        expect(verifyVenueNotificationToken({ token, secret: SECRET })).toEqual({
            ok: false,
            reason
        });
    });

    it('reports not_configured when no secret is available', () => {
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_event', secret: SECRET });
        const result = verifyVenueNotificationToken({
            token,
            secret: null,
            secretPrev: null
        });
        expect(result).toEqual({ ok: false, reason: 'not_configured' });
    });

    it('refuses to create a token without a secret or with a bad id', () => {
        expect(() =>
            createVenueNotificationToken({ id: ID, kind: 'venue_event', secret: '' })
        ).toThrow();
        expect(() =>
            createVenueNotificationToken({ id: 'x', kind: 'venue_event', secret: SECRET })
        ).toThrow();
    });
});
