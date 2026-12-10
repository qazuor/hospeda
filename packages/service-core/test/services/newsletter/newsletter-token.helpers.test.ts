/**
 * Unit tests for newsletter HMAC token helpers (SPEC-101 T-101-10).
 *
 * Pure function tests — no DB, no env, no mocks. Each suite covers the
 * acceptance criteria from the task spec:
 *   - happy paths (round-trip)
 *   - tampered payload / signature
 *   - TTL: valid, expired, future-issued
 *   - unsubscribe token determinism
 *   - HOSPEDA_NEWSLETTER_HMAC_SECRET_PREV rotation fallback
 */

import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
    generateScheduleOptOutToken,
    generateUnsubscribeToken,
    generateVerificationToken,
    InvalidTokenError,
    TokenExpiredError,
    verifyScheduleOptOutToken,
    verifyUnsubscribeToken,
    verifyVerificationToken
} from '../../../src/services/newsletter/newsletter-token.helpers.js';

const SECRET = 'a'.repeat(32);
const PREV_SECRET = 'b'.repeat(32);
const SUBSCRIBER_ID = '11111111-1111-1111-1111-111111111111';

describe('newsletter token helpers', () => {
    describe('per-template opt-out', () => {
        const input = {
            subscriberId: '34285f50-b17d-4f15-bf3d-e0931ae78101',
            scheduleId: 'ca6b18f5-b23d-4b21-866c-8ec89c673bf0',
            channel: 'email' as const,
            secret: 'fixture-old'
        };

        it('holds decoded JSON as unknown until the scoped payload is checked', () => {
            const source = readFileSync(
                new URL(
                    '../../../src/services/newsletter/newsletter-token.helpers.ts',
                    import.meta.url
                ),
                'utf8'
            );
            expect(source.split('export function verifyScheduleOptOutToken')[1]).toMatch(
                /const \w+: unknown = JSON\.parse\(/
            );
        });

        it('is stable, supports rotation, and never verifies as global', () => {
            const token = generateScheduleOptOutToken(input);
            const verify = { token, secret: 'fixture-new', secretPrev: input.secret };

            expect(generateScheduleOptOutToken(input)).toBe(token);
            expect(verifyScheduleOptOutToken(verify)).toEqual({
                subscriberId: input.subscriberId,
                scheduleId: input.scheduleId,
                channel: 'email'
            });
            expect(() => verifyUnsubscribeToken(verify)).toThrow(InvalidTokenError);
            expect(() => verifyScheduleOptOutToken({ token, secret: verify.secret })).toThrow(
                InvalidTokenError
            );
        });

        it('accepts an old global token only at the global verifier', () => {
            const token = generateUnsubscribeToken(input);

            expect(verifyUnsubscribeToken({ token, secret: input.secret })).toEqual({
                subscriberId: input.subscriberId,
                channel: 'email'
            });
            expect(() => verifyScheduleOptOutToken({ token, secret: input.secret })).toThrow(
                InvalidTokenError
            );
        });

        it.each([
            { scp: 'global', sch: input.scheduleId },
            { scp: null, sch: input.scheduleId },
            { scp: 'schedule_optout', sch: 'invalid' }
        ])('rejects scoped payload %j even with a valid signature', (fields) => {
            const payload = Buffer.from(
                JSON.stringify({ sid: input.subscriberId, ch: input.channel, ...fields })
            ).toString('base64url');
            const token = `${payload}.${createHmac('sha256', input.secret).update(payload).digest('base64url')}`;

            expect(() => verifyScheduleOptOutToken({ token, secret: input.secret })).toThrow(
                InvalidTokenError
            );
            expect(() => verifyUnsubscribeToken({ token, secret: input.secret })).toThrow(
                InvalidTokenError
            );
        });
    });
    // --------------------------------------------------------------------
    // Verification token
    // --------------------------------------------------------------------

    describe('generateVerificationToken / verifyVerificationToken', () => {
        it('round-trips a valid token', () => {
            const issuedAt = new Date('2026-05-12T12:00:00Z');
            const token = generateVerificationToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                issuedAt,
                secret: SECRET
            });

            const payload = verifyVerificationToken({
                token,
                secret: SECRET,
                now: new Date('2026-05-12T13:00:00Z')
            });

            expect(payload.subscriberId).toBe(SUBSCRIBER_ID);
            expect(payload.channel).toBe('email');
        });

        it('rejects a token issued more than ttlHours ago', () => {
            const issuedAt = new Date('2026-05-09T12:00:00Z');
            const token = generateVerificationToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                issuedAt,
                secret: SECRET
            });

            // 73 hours later -> expired (default TTL is 72h).
            expect(() =>
                verifyVerificationToken({
                    token,
                    secret: SECRET,
                    now: new Date('2026-05-12T13:00:00Z')
                })
            ).toThrow(TokenExpiredError);
        });

        it('respects a custom ttlHours window', () => {
            const issuedAt = new Date('2026-05-12T10:00:00Z');
            const token = generateVerificationToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                issuedAt,
                secret: SECRET
            });

            // ttl=1h, 2h elapsed -> expired
            expect(() =>
                verifyVerificationToken({
                    token,
                    secret: SECRET,
                    now: new Date('2026-05-12T12:00:00Z'),
                    ttlHours: 1
                })
            ).toThrow(TokenExpiredError);
        });

        it('rejects a token whose signature does not match the secret', () => {
            const token = generateVerificationToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: SECRET
            });

            expect(() => verifyVerificationToken({ token, secret: 'a-different-secret' })).toThrow(
                InvalidTokenError
            );
        });

        it('rejects a tampered payload segment', () => {
            const token = generateVerificationToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: SECRET
            });

            const [, sig] = token.split('.');
            const tampered = `${Buffer.from('{"sid":"x","ch":"email","iat":1}', 'utf8').toString(
                'base64url'
            )}.${sig}`;

            expect(() => verifyVerificationToken({ token: tampered, secret: SECRET })).toThrow(
                InvalidTokenError
            );
        });

        it('rejects a malformed token (no dot separator)', () => {
            expect(() =>
                verifyVerificationToken({ token: 'no-dot-separator', secret: SECRET })
            ).toThrow(InvalidTokenError);
            expect(() => verifyVerificationToken({ token: '', secret: SECRET })).toThrow(
                InvalidTokenError
            );
        });

        it('rejects a token whose iat is more than a minute in the future', () => {
            const issuedAt = new Date('2026-05-12T13:00:00Z');
            const token = generateVerificationToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                issuedAt,
                secret: SECRET
            });

            // Clock 10 minutes behind issuance -> reject as invalid (not expired).
            expect(() =>
                verifyVerificationToken({
                    token,
                    secret: SECRET,
                    now: new Date('2026-05-12T12:50:00Z')
                })
            ).toThrow(InvalidTokenError);
        });

        it('accepts a token signed with the previous secret during rotation', () => {
            const token = generateVerificationToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: PREV_SECRET
            });

            const payload = verifyVerificationToken({
                token,
                secret: SECRET,
                secretPrev: PREV_SECRET
            });
            expect(payload.subscriberId).toBe(SUBSCRIBER_ID);
        });

        it('throws when the secret is empty at generation time', () => {
            expect(() =>
                generateVerificationToken({
                    subscriberId: SUBSCRIBER_ID,
                    channel: 'email',
                    secret: ''
                })
            ).toThrow(InvalidTokenError);
        });
    });

    // --------------------------------------------------------------------
    // Unsubscribe token
    // --------------------------------------------------------------------

    describe('generateUnsubscribeToken / verifyUnsubscribeToken', () => {
        it('round-trips a valid token', () => {
            const token = generateUnsubscribeToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: SECRET
            });
            const payload = verifyUnsubscribeToken({ token, secret: SECRET });
            expect(payload.subscriberId).toBe(SUBSCRIBER_ID);
            expect(payload.channel).toBe('email');
        });

        it('is deterministic: same input produces the same token', () => {
            const t1 = generateUnsubscribeToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: SECRET
            });
            const t2 = generateUnsubscribeToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: SECRET
            });
            expect(t1).toBe(t2);
        });

        it('changes with the secret (rotated secret invalidates old tokens)', () => {
            const t1 = generateUnsubscribeToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: SECRET
            });
            const t2 = generateUnsubscribeToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: PREV_SECRET
            });
            expect(t1).not.toBe(t2);
        });

        it('accepts a token signed with the previous secret during rotation', () => {
            const token = generateUnsubscribeToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: PREV_SECRET
            });
            const payload = verifyUnsubscribeToken({
                token,
                secret: SECRET,
                secretPrev: PREV_SECRET
            });
            expect(payload.subscriberId).toBe(SUBSCRIBER_ID);
        });

        it('rejects a tampered token', () => {
            const token = generateUnsubscribeToken({
                subscriberId: SUBSCRIBER_ID,
                channel: 'email',
                secret: SECRET
            });
            const [payload] = token.split('.');
            const tampered = `${payload}.AAAA`; // garbage signature

            expect(() => verifyUnsubscribeToken({ token: tampered, secret: SECRET })).toThrow(
                InvalidTokenError
            );
        });

        it('rejects an unknown channel in the payload', () => {
            // Manually craft a token with an invalid channel to make sure the
            // channel guard fires.
            const fakePayload = Buffer.from(
                JSON.stringify({ sid: SUBSCRIBER_ID, ch: 'sms' }),
                'utf8'
            ).toString('base64url');
            const { createHmac } = require('node:crypto') as typeof import('node:crypto');
            const sig = createHmac('sha256', SECRET).update(fakePayload).digest('base64url');
            const token = `${fakePayload}.${sig}`;

            expect(() => verifyUnsubscribeToken({ token, secret: SECRET })).toThrow(
                InvalidTokenError
            );
        });
    });
});
