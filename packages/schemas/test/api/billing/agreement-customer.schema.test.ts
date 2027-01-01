import { describe, expect, it } from 'vitest';
import {
    AgreementAuthorizeBlockReasonSchema,
    AgreementAuthorizeInputSchema,
    AgreementAuthorizeResponseSchema,
    AgreementLinkAuthorizeInputSchema,
    AgreementLinkAuthorizeResponseSchema,
    AgreementLinkResolveResponseSchema,
    AgreementLinkTokenInputSchema,
    AgreementsMineResponseSchema
} from '../../../src/api/billing/agreement-customer.schema.js';

const uuid = () => crypto.randomUUID();

function validLine() {
    return { vertical: 'accommodation', planName: 'Plan Host', complements: [] };
}

function validAgreement(overrides: Record<string, unknown> = {}) {
    return {
        agreementId: uuid(),
        status: 'OFFERED',
        tradeName: 'Hotel Central',
        version: {
            versionId: uuid(),
            paymentMethod: 'CARD',
            amountMinor: 100000,
            currency: 'ARS',
            cycle: 'monthly',
            lines: [validLine()],
            items: ['Desayuno incluido']
        },
        pendingVersion: null,
        payer: null,
        openInstallment: null,
        howToPay: null,
        authorize: { allowed: true },
        responseState: 'READY',
        responseExpiresAt: '2026-01-15T00:00:00.000Z',
        interestRecorded: false,
        adjustmentRequests: [],
        existingTitles: [],
        canRespond: true,
        installmentLapsed: false,
        welcome: null,
        ...overrides
    };
}

function validResolveSummary() {
    return {
        customerTradeName: 'Hotel Central',
        lines: [validLine()],
        items: ['Desayuno incluido'],
        amountMinor: 100000,
        currency: 'ARS',
        cycle: 'monthly',
        linkExpiresAt: '2026-01-15T00:00:00.000Z'
    };
}

function populatedPendingVersion() {
    return { amountMinor: 90000, status: 'APPLYING' };
}

function populatedPayer() {
    return {
        subscriptionId: uuid(),
        status: 'ACTIVE',
        nextChargeAt: '2026-02-01T00:00:00.000Z',
        graceEndsAt: null,
        serviceEndsAt: null,
        declaredPayerEmailMasked: 'j***@g***.com',
        checkoutPending: false,
        rejectionCause: null
    };
}

function populatedOpenInstallment() {
    return {
        amountMinor: 50000,
        periodStart: '2026-01-01T00:00:00.000Z',
        dueAt: '2026-01-11T00:00:00.000Z',
        lastPayableDay: '2026-01-10',
        first: true
    };
}

/** An agreement with every optional nested object present, so a stray key in each is caught. */
function fullAgreement() {
    return validAgreement({
        pendingVersion: populatedPendingVersion(),
        payer: populatedPayer(),
        openInstallment: populatedOpenInstallment(),
        howToPay: 'Transferencia',
        authorize: {
            allowed: false,
            reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
            previousAgreementId: uuid(),
            availableAfter: '2026-02-01T00:00:00.000Z',
            blockingVerticals: ['accommodation']
        }
    });
}

describe('agreement customer schemas', () => {
    it('rejects an extra key at every level of AgreementsMineResponseSchema', () => {
        expect(
            AgreementsMineResponseSchema.safeParse({ agreements: [validAgreement()] }).success
        ).toBe(true);
        // Top level
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [validAgreement()],
                extra: true
            }).success
        ).toBe(false);
        // Agreement level
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [validAgreement({ extra: true })]
            }).success
        ).toBe(false);
        // Version level
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [
                    validAgreement({ version: { ...validAgreement().version, extra: true } })
                ]
            }).success
        ).toBe(false);
        // Line level
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [
                    validAgreement({
                        version: {
                            ...validAgreement().version,
                            lines: [{ ...validLine(), extra: true }]
                        }
                    })
                ]
            }).success
        ).toBe(false);
        // Complement level
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [
                    validAgreement({
                        version: {
                            ...validAgreement().version,
                            lines: [
                                {
                                    vertical: 'accommodation',
                                    planName: 'Plan Host',
                                    complements: [
                                        { slug: 'addon', name: 'Addon', quantity: 1, extra: true }
                                    ]
                                }
                            ]
                        }
                    })
                ]
            }).success
        ).toBe(false);
    });

    it('rejects an extra key at every level of the resolve variants', () => {
        for (const state of ['AUTHORIZABLE', 'CHECKOUT_PENDING', 'BLOCKED']) {
            const summary = validResolveSummary();
            expect(
                AgreementLinkResolveResponseSchema.safeParse({ state, ...summary }).success
            ).toBe(true);
            expect(
                AgreementLinkResolveResponseSchema.safeParse({ state, ...summary, extra: true })
                    .success
            ).toBe(false);
        }
        const manual = {
            ...validResolveSummary(),
            dueAt: '2026-01-11T00:00:00.000Z',
            lastPayableDay: '2026-01-10',
            howToPay: null
        };
        expect(
            AgreementLinkResolveResponseSchema.safeParse({ state: 'MANUAL_PAYMENT_DUE', ...manual })
                .success
        ).toBe(true);
        expect(
            AgreementLinkResolveResponseSchema.safeParse({
                state: 'MANUAL_PAYMENT_DUE',
                ...manual,
                extra: true
            }).success
        ).toBe(false);
    });

    it('accepts exactly the four resolve states and rejects any other', () => {
        for (const state of ['AUTHORIZABLE', 'CHECKOUT_PENDING', 'BLOCKED']) {
            expect(
                AgreementLinkResolveResponseSchema.safeParse({
                    state,
                    ...validResolveSummary()
                }).success
            ).toBe(true);
        }
        expect(
            AgreementLinkResolveResponseSchema.safeParse({
                state: 'MANUAL_PAYMENT_DUE',
                ...validResolveSummary(),
                dueAt: '2026-01-11T00:00:00.000Z',
                lastPayableDay: '2026-01-10',
                howToPay: 'Transferencia'
            }).success
        ).toBe(true);
        expect(
            AgreementLinkResolveResponseSchema.safeParse({
                state: 'EXPIRED',
                ...validResolveSummary()
            }).success
        ).toBe(false);
    });

    it('carries withdrawn offers still closing next to the live two', () => {
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [validAgreement(), validAgreement()]
            }).success
        ).toBe(true);
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [
                    validAgreement({ status: 'ACTIVE', responseState: null }),
                    validAgreement(),
                    validAgreement({ status: 'WITHDRAWN', responseState: 'CLOSING' })
                ]
            }).success
        ).toBe(true);
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [validAgreement({ status: 'ENDED' })]
            }).success
        ).toBe(false);
    });

    it('rejects 21 items', () => {
        const items = Array.from({ length: 21 }, (_, i) => `item ${i}`);
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [validAgreement({ version: { ...validAgreement().version, items } })]
            }).success
        ).toBe(false);
    });

    it('carries no email in the public responses', () => {
        const withEmail = {
            ...validResolveSummary(),
            lines: [
                {
                    ...validLine(),
                    complements: [
                        { slug: 'addon', name: 'Addon', quantity: 1, payerEmail: 'x@y.z' }
                    ]
                }
            ]
        };
        for (const state of ['AUTHORIZABLE', 'CHECKOUT_PENDING', 'BLOCKED']) {
            expect(
                AgreementLinkResolveResponseSchema.safeParse({ state, ...withEmail }).success
            ).toBe(false);
        }
        const linkAuthorize = {
            checkoutUrl: 'https://mp.com/checkout',
            reused: false,
            payerEmail: 'x@y.z'
        };
        expect(AgreementLinkAuthorizeResponseSchema.safeParse(linkAuthorize).success).toBe(false);
    });

    it('closes the authorize response and input bodies', () => {
        expect(
            AgreementLinkAuthorizeResponseSchema.safeParse({
                checkoutUrl: 'https://mp.com/checkout',
                reused: false
            }).success
        ).toBe(true);
        expect(
            AgreementAuthorizeResponseSchema.safeParse({
                payerSubscriptionId: uuid(),
                checkoutUrl: 'https://mp.com/checkout',
                reused: false,
                declaredPayerEmailMasked: 'j***@g***.com'
            }).success
        ).toBe(true);
        expect(
            AgreementAuthorizeResponseSchema.safeParse({
                payerSubscriptionId: uuid(),
                checkoutUrl: 'https://mp.com/checkout',
                reused: false,
                declaredPayerEmailMasked: null
            }).success
        ).toBe(true);

        expect(AgreementLinkTokenInputSchema.safeParse({ token: 'abc' }).success).toBe(true);
        expect(AgreementLinkTokenInputSchema.safeParse({ token: 'abc', extra: 1 }).success).toBe(
            false
        );
        expect(AgreementLinkAuthorizeInputSchema.safeParse({ token: 'abc' }).success).toBe(true);
        expect(
            AgreementLinkAuthorizeInputSchema.safeParse({
                token: 'abc',
                payerEmail: 'payer@example.test'
            }).success
        ).toBe(true);
        expect(
            AgreementLinkAuthorizeInputSchema.safeParse({ token: 'abc', payerEmail: 'nope' })
                .success
        ).toBe(false);
        expect(
            AgreementAuthorizeInputSchema.safeParse({
                versionId: uuid(),
                payerEmail: 'payer@example.test'
            }).success
        ).toBe(true);
        expect(AgreementAuthorizeInputSchema.safeParse({ versionId: uuid() }).success).toBe(true);
        expect(AgreementAuthorizeInputSchema.safeParse({ versionId: 'nope' }).success).toBe(false);
    });

    it('rejects an extra key in each nested object of a fully populated agreement', () => {
        const base = () => fullAgreement();
        const rejectsWith = (build: () => Record<string, unknown>) =>
            AgreementsMineResponseSchema.safeParse({ agreements: [build()] }).success;

        // pendingVersion
        expect(
            rejectsWith(() => ({
                ...base(),
                pendingVersion: { ...populatedPendingVersion(), extra: 1 }
            }))
        ).toBe(false);
        // payer
        expect(rejectsWith(() => ({ ...base(), payer: { ...populatedPayer(), extra: 1 } }))).toBe(
            false
        );
        // openInstallment
        expect(
            rejectsWith(() => ({
                ...base(),
                openInstallment: { ...populatedOpenInstallment(), extra: 1 }
            }))
        ).toBe(false);
        // authorize, allowed: false branch
        expect(
            rejectsWith(() => ({
                ...base(),
                authorize: {
                    allowed: false,
                    reason: 'AGREEMENT_PREVIOUS_NOT_ENDED',
                    extra: 1
                }
            }))
        ).toBe(false);
        // authorize, allowed: true branch
        expect(
            rejectsWith(() => ({
                ...base(),
                authorize: { allowed: true, extra: 1 }
            }))
        ).toBe(false);
    });

    it('closes the block reasons to the six spec values, without PREVIOUS_ATTEMPT_CLOSING', () => {
        expect(AgreementAuthorizeBlockReasonSchema.options).toEqual([
            'AGREEMENT_PREVIOUS_NOT_ENDED',
            'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
            'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
            'AGREEMENT_AMOUNT_OUT_OF_RANGE',
            'AGREEMENT_TOURIST_VIP_REDUNDANT',
            'NEW_PAID_SIGNUPS_FROZEN'
        ]);
        expect(
            AgreementAuthorizeBlockReasonSchema.safeParse('PREVIOUS_ATTEMPT_CLOSING').success
        ).toBe(false);
    });

    it('BLOCKED requires offered terms but rejects billing reasons', () => {
        const summary = validResolveSummary();
        expect(
            AgreementLinkResolveResponseSchema.safeParse({
                state: 'BLOCKED',
                ...summary,
                reason: 'AGREEMENT_PREVIOUS_NOT_ENDED'
            }).success
        ).toBe(false);
        expect(
            AgreementLinkResolveResponseSchema.safeParse({ state: 'BLOCKED', ...summary }).success
        ).toBe(true);
        expect(AgreementLinkResolveResponseSchema.safeParse({ state: 'BLOCKED' }).success).toBe(
            false
        );
    });

    it('rejects an extra key in AgreementAuthorizeResponseSchema', () => {
        const valid = {
            payerSubscriptionId: uuid(),
            checkoutUrl: 'https://mp.com/checkout',
            reused: false,
            declaredPayerEmailMasked: 'j***@g***.com'
        };
        expect(AgreementAuthorizeResponseSchema.safeParse(valid).success).toBe(true);
        expect(AgreementAuthorizeResponseSchema.safeParse({ ...valid, extra: 1 }).success).toBe(
            false
        );
    });
});
