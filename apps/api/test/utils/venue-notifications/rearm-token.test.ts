/**
 * Unit tests for the «Avisame para la próxima fecha» token (HOS-2267 OQ-6): signed, expiring,
 * and never interchangeable with the unsubscribe token.
 */
import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
    createVenueEventRearmToken,
    createVenueNotificationToken,
    verifyVenueEventRearmToken,
    verifyVenueNotificationToken
} from '../../../src/utils/venue-notifications/unsubscribe-token';

const SECRET = 'current-secret-current-secret-current';
const PREV = 'previous-secret-previous-secret-prev';
const ID = '3f1c7a52-9d0e-4b6a-8c11-5a2e7b9d4f01';
const EXPIRES = new Date('2027-01-01T01:00:00Z');
const BEFORE = new Date('2026-12-31T12:00:00Z');

const forge = ({ payload, secret }: { payload: unknown; secret: string }): string => {
    const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
    const sig = createHmac('sha256', secret).update(body).digest().toString('base64url');
    return `${body}.${sig}`;
};

describe('venue event re-arm token', () => {
    it('round-trips the subscription id and its expiry', () => {
        const token = createVenueEventRearmToken({ id: ID, expiresAt: EXPIRES, secret: SECRET });

        const result = verifyVenueEventRearmToken({ token, now: BEFORE, secret: SECRET });

        expect(result).toEqual({ ok: true, id: ID, expiresAt: EXPIRES });
    });

    it('stops working at the expiry instant, not one second before', () => {
        const token = createVenueEventRearmToken({ id: ID, expiresAt: EXPIRES, secret: SECRET });

        const justBefore = verifyVenueEventRearmToken({
            token,
            now: new Date(EXPIRES.getTime() - 1000),
            secret: SECRET
        });
        const atExpiry = verifyVenueEventRearmToken({ token, now: EXPIRES, secret: SECRET });

        expect(justBefore.ok).toBe(true);
        expect(atExpiry).toEqual({ ok: false, reason: 'expired' });
    });

    it('refuses an expiry moved forward without re-signing', () => {
        const token = createVenueEventRearmToken({ id: ID, expiresAt: EXPIRES, secret: SECRET });
        const [, sig] = token.split('.');
        const forged = Buffer.from(
            JSON.stringify({ s: ID, k: 'venue_event_rearm', x: EXPIRES.getTime() / 1000 + 9999 }),
            'utf8'
        ).toString('base64url');

        const result = verifyVenueEventRearmToken({
            token: `${forged}.${sig}`,
            now: BEFORE,
            secret: SECRET
        });

        expect(result).toEqual({ ok: false, reason: 'bad_signature' });
    });

    it('verifies with the previous secret during a key rotation', () => {
        const token = createVenueEventRearmToken({ id: ID, expiresAt: EXPIRES, secret: PREV });

        const result = verifyVenueEventRearmToken({
            token,
            now: BEFORE,
            secret: SECRET,
            secretPrev: PREV
        });

        expect(result.ok).toBe(true);
    });

    it('is refused by the unsubscribe verifier, so it can never unsubscribe anything', () => {
        const token = createVenueEventRearmToken({ id: ID, expiresAt: EXPIRES, secret: SECRET });

        expect(verifyVenueNotificationToken({ token, secret: SECRET })).toEqual({
            ok: false,
            reason: 'bad_payload'
        });
    });

    it('refuses an unsubscribe token (no expiry, other kind)', () => {
        const token = createVenueNotificationToken({ id: ID, kind: 'venue_event', secret: SECRET });

        expect(verifyVenueEventRearmToken({ token, now: BEFORE, secret: SECRET })).toEqual({
            ok: false,
            reason: 'bad_payload'
        });
    });

    it.each([
        ['no expiry', { s: ID, k: 'venue_event_rearm' }],
        ['a non numeric expiry', { s: ID, k: 'venue_event_rearm', x: 'soon' }],
        ['a non uuid id', { s: 'nope', k: 'venue_event_rearm', x: 4_000_000_000 }]
    ])('refuses a correctly signed token with %s', (_label, payload) => {
        const token = forge({ payload, secret: SECRET });

        expect(verifyVenueEventRearmToken({ token, now: BEFORE, secret: SECRET })).toEqual({
            ok: false,
            reason: 'bad_payload'
        });
    });

    it('refuses to mint a token for a non-uuid id or without a secret', () => {
        expect(() =>
            createVenueEventRearmToken({ id: 'x', expiresAt: EXPIRES, secret: SECRET })
        ).toThrow();
        expect(() =>
            createVenueEventRearmToken({ id: ID, expiresAt: EXPIRES, secret: null })
        ).toThrow();
    });
});
