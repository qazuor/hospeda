/**
 * HOS-3353 (AC-3.3, AC-3.17, AC-3.18) — the agreement payer reuse decision, in S1's
 * order: in-flight key and expired window refuse first, then reuse / replace / recreate.
 */

import { describe, expect, it } from 'vitest';
import {
    isCheckoutPending,
    maskPayerEmail,
    requiresPayerEmail,
    resolveAgreementPayerReuse
} from '../../../../src/services/billing/agreement/resolve-agreement-payer-reuse';

const NOW = new Date('2026-11-19T12:00:00.000Z');
const WINDOW_OPEN = new Date('2026-11-19T18:00:00.000Z');
const WINDOW_CLOSED = new Date('2026-11-19T11:00:00.000Z');
const CHECKOUT_URL = 'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=pre-1';
const APPLIED = { authorizationId: 'pre-1', applied: true, checkoutUrl: CHECKOUT_URL };
const NOT_APPLIED = { authorizationId: 'pre-1', applied: false };
const REJECTED = { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' };
const THROTTLED = { outcome: 'THROTTLED_BY_PROVIDER', code: 'RATE_LIMITED' };

const payer = (overrides: Record<string, unknown> = {}) => ({
    id: 'payer-1',
    status: 'PENDING_AUTHORIZATION',
    paymentMethod: 'CARD',
    declaredPayerEmail: null,
    authorizationWindowEndsAt: WINDOW_OPEN,
    ...overrides
});

const key = (overrides: Record<string, unknown> = {}) => ({
    key: 'k-1',
    completedAt: NOW,
    result: APPLIED,
    ...overrides
});

const providerLink = { providerId: 'pre-1' };

describe('resolveAgreementPayerReuse (HOS-3353)', () => {
    it('refuses an unfinished creation key with PREVIOUS_ATTEMPT_IN_PROGRESS', () => {
        for (const newestCreateKey of [null, key({ completedAt: null, result: null })]) {
            expect(() =>
                resolveAgreementPayerReuse({
                    payer: payer(),
                    newestCreateKey,
                    providerLink,
                    now: NOW
                })
            ).toThrowError(expect.objectContaining({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' }));
        }
    });

    it('refuses an expired window with COMMITMENT_TAKEN, from its exact last instant', () => {
        for (const windowEndsAt of [WINDOW_CLOSED, NOW, null]) {
            expect(() =>
                resolveAgreementPayerReuse({
                    payer: payer({ authorizationWindowEndsAt: windowEndsAt }),
                    newestCreateKey: key(),
                    providerLink,
                    now: NOW
                })
            ).toThrowError(expect.objectContaining({ reason: 'COMMITMENT_TAKEN' }));
        }
    });

    it('answers PREVIOUS_ATTEMPT_IN_PROGRESS first when the key is open and the window expired', () => {
        // The order of the two refusals: an unanswered creation is never told as a taken one.
        for (const newestCreateKey of [null, key({ completedAt: null, result: null })]) {
            for (const windowEndsAt of [WINDOW_CLOSED, null]) {
                expect(() =>
                    resolveAgreementPayerReuse({
                        payer: payer({ authorizationWindowEndsAt: windowEndsAt }),
                        newestCreateKey,
                        providerLink: null,
                        now: NOW
                    })
                ).toThrowError(expect.objectContaining({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' }));
            }
        }
    });

    it('reuses an applied creation with no email or the same email', () => {
        for (const payerEmail of [undefined, 'john.doe@gmail.com']) {
            expect(
                resolveAgreementPayerReuse({
                    payer: payer({ declaredPayerEmail: 'john.doe@gmail.com' }),
                    newestCreateKey: key(),
                    providerLink,
                    payerEmail,
                    now: NOW
                })
            ).toEqual({ kind: 'REUSE', checkoutUrl: CHECKOUT_URL });
        }
    });

    it('compares emails trimmed and case-insensitively', () => {
        const decision = resolveAgreementPayerReuse({
            payer: payer({ declaredPayerEmail: 'john.doe@gmail.com' }),
            newestCreateKey: key(),
            providerLink,
            payerEmail: '  John.Doe@GMAIL.com ',
            now: NOW
        });
        expect(decision).toEqual({ kind: 'REUSE', checkoutUrl: CHECKOUT_URL });
    });

    it('normalizes the declared email too, and reuses when none was declared', () => {
        for (const declaredPayerEmail of [' John.Doe@Gmail.com ', null]) {
            expect(
                resolveAgreementPayerReuse({
                    payer: payer({ declaredPayerEmail }),
                    newestCreateKey: key(),
                    providerLink,
                    payerEmail: 'john.doe@gmail.com',
                    now: NOW
                })
            ).toEqual({ kind: 'REUSE', checkoutUrl: CHECKOUT_URL });
        }
    });

    it('refuses a not-applied creation that has no provider link', () => {
        expect(() =>
            resolveAgreementPayerReuse({
                payer: payer(),
                newestCreateKey: key({ result: NOT_APPLIED }),
                providerLink: null,
                now: NOW
            })
        ).toThrowError(expect.objectContaining({ reason: 'COMMITMENT_TAKEN' }));
    });

    it('replaces an applied creation with a different email', () => {
        expect(
            resolveAgreementPayerReuse({
                payer: payer({ declaredPayerEmail: 'alice@example.test' }),
                newestCreateKey: key(),
                providerLink,
                payerEmail: 'bob@example.test',
                now: NOW
            })
        ).toEqual({ kind: 'REPLACE', cause: 'PAYER_EMAIL_CHANGED' });
    });

    it('replaces a not-applied creation whatever the email', () => {
        for (const payerEmail of [undefined, 'bob@example.test']) {
            expect(
                resolveAgreementPayerReuse({
                    payer: payer(),
                    newestCreateKey: key({ result: NOT_APPLIED }),
                    providerLink,
                    payerEmail,
                    now: NOW
                })
            ).toEqual({ kind: 'REPLACE', cause: 'CREATION_NOT_APPLIED' });
        }
    });

    it('re-mints after a rejected or throttled creation', () => {
        for (const result of [REJECTED, THROTTLED]) {
            expect(
                resolveAgreementPayerReuse({
                    payer: payer(),
                    newestCreateKey: key({ result }),
                    providerLink: null,
                    now: NOW
                })
            ).toEqual({ kind: 'RECREATE' });
        }
    });

    it('refuses an unparsable result with COMMITMENT_TAKEN', () => {
        expect(() =>
            resolveAgreementPayerReuse({
                payer: payer(),
                newestCreateKey: key({ result: { unexpected: true } }),
                providerLink,
                now: NOW
            })
        ).toThrowError(expect.objectContaining({ reason: 'COMMITMENT_TAKEN' }));
    });
});

describe('requiresPayerEmail (HOS-3353)', () => {
    it('may be omitted only with an applied creation and an open window', () => {
        expect(requiresPayerEmail({ payer: payer(), key: key(), now: NOW })).toBe(false);
    });

    it('is required while the key is unfinished, refused, absent or the window closed', () => {
        for (const [keyInput, windowEndsAt] of [
            [key({ completedAt: null, result: null }), WINDOW_OPEN],
            [key({ result: REJECTED }), WINDOW_OPEN],
            [key({ completedAt: null }), WINDOW_OPEN],
            [null, WINDOW_OPEN],
            [key(), WINDOW_CLOSED],
            [key(), NOW],
            [key(), null]
        ] as const) {
            expect(
                requiresPayerEmail({
                    payer: payer({ authorizationWindowEndsAt: windowEndsAt }),
                    key: keyInput,
                    now: NOW
                })
            ).toBe(true);
        }
    });
});

describe('isCheckoutPending (HOS-3353)', () => {
    it('is true for a CARD pending payer with an applied creation and an open window', () => {
        expect(isCheckoutPending({ payer: payer(), key: key(), now: NOW })).toBe(true);
    });

    it('is false for another status, a manual payer, a refusal or a closed window', () => {
        for (const [payerInput, keyInput] of [
            [payer({ status: 'ACTIVE' }), key()],
            [payer({ paymentMethod: 'MANUAL' }), key()],
            [payer(), key({ result: REJECTED })],
            [payer(), key({ completedAt: null })],
            [payer(), null],
            [payer({ authorizationWindowEndsAt: WINDOW_CLOSED }), key()],
            [payer({ authorizationWindowEndsAt: NOW }), key()],
            [payer({ authorizationWindowEndsAt: null }), key()]
        ] as const) {
            expect(isCheckoutPending({ payer: payerInput, key: keyInput, now: NOW })).toBe(false);
        }
    });
});

describe('maskPayerEmail (HOS-3353)', () => {
    it('keeps the first character of the local part and the domain', () => {
        expect(maskPayerEmail('jdoe@gmail.com')).toBe('j***@g***.com');
    });

    it('never shows more of a malformed address', () => {
        expect(maskPayerEmail('no-at-sign')).toBe('***');
        expect(maskPayerEmail('@gmail.com')).toBe('***');
        expect(maskPayerEmail('jdoe@localhost')).toBe('j***@***');
        expect(maskPayerEmail('jdoe@.com')).toBe('j***@***');
        expect(maskPayerEmail('"a@secret"@gmail.com')).toBe('"***@g***.com');
    });
});
