import { describe, expect, it } from 'vitest';
import {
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
                AgreementLinkResolveResponseSchema.safeParse({ state, ...validResolveSummary() })
                    .success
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

    it('allows at most two agreements', () => {
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [validAgreement(), validAgreement()]
            }).success
        ).toBe(true);
        expect(
            AgreementsMineResponseSchema.safeParse({
                agreements: [validAgreement(), validAgreement(), validAgreement()]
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
});
