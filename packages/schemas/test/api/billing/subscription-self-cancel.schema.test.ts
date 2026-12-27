import { describe, expect, it } from 'vitest';
import {
    OwnSubscriptionsResponseSchema,
    SubscriptionCancellationParamsSchema,
    SubscriptionCancellationPreviewResponseSchema,
    SubscriptionCancellationRequestSchema
} from '../../../src/api/billing/subscription-self-cancel.schema.js';

describe('HOS-2714 pendingAuthorization on an own subscription', () => {
    const row = {
        id: '00000000-0000-4000-8000-000000000010',
        vertical: 'partner',
        status: 'PENDING_AUTHORIZATION',
        paymentMethod: 'CARD',
        serviceEndsAt: null,
        graceEndsAt: null,
        createdAt: '2026-11-10T12:00:00.000Z',
        paidAfterCancellation: null,
        pause: null,
        promo: null,
        succession: null,
        plan: { slug: 'silver', name: 'Silver', amount: 1000, currency: 'ARS', cycle: 'monthly' },
        nextCharge: null
    };
    const parse = (extra: Record<string, unknown>) =>
        OwnSubscriptionsResponseSchema.safeParse({
            subscriptions: [{ ...row, ...extra }],
            deferredCourtesies: []
        });

    it('accepts a row without the block, as every row did before', () => {
        expect(parse({}).success).toBe(true);
    });
    it('accepts every state with the stored link and the closing instant', () => {
        for (const state of ['open', 'expired', 'preparing', 'unavailable']) {
            const result = parse({
                pendingAuthorization: {
                    state,
                    cancellable: true,
                    checkoutUrl:
                        'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=a',
                    windowEndsAt: '2026-11-17T12:00:00.000Z'
                }
            });
            expect(result.success).toBe(true);
        }
    });
    it('accepts a withheld link', () => {
        expect(
            parse({
                pendingAuthorization: {
                    state: 'preparing',
                    cancellable: false,
                    checkoutUrl: null,
                    windowEndsAt: null
                }
            }).success
        ).toBe(true);
    });
    it('rejects a link that is not a URL', () => {
        expect(
            parse({
                pendingAuthorization: {
                    state: 'open',
                    cancellable: true,
                    checkoutUrl: 'not a url',
                    windowEndsAt: null
                }
            }).success
        ).toBe(false);
    });
    it('rejects an unknown state and a block without cancellable', () => {
        const base = { checkoutUrl: null, windowEndsAt: null };
        expect(
            parse({ pendingAuthorization: { ...base, state: 'weird', cancellable: true } }).success
        ).toBe(false);
        expect(parse({ pendingAuthorization: { ...base, state: 'open' } }).success).toBe(false);
    });
});

describe('self cancellation schemas', () => {
    describe('HOS-2064 declined signups', () => {
        const entry = {
            subscriptionId: '00000000-0000-4000-8000-000000000002',
            vertical: 'accommodation',
            billingOptionId: '00000000-0000-4000-8000-000000000003',
            declaredPayerEmail: 'payer@example.test',
            declinedAt: '2026-11-10T12:00:00.000Z',
            plan: { slug: 'basic', name: 'Basic' }
        };
        it('S1 defaults declinedSignups to an empty list when absent', () => {
            // Arrange
            const response = { subscriptions: [], deferredCourtesies: [] };
            // Act
            const result = OwnSubscriptionsResponseSchema.parse(response);
            // Assert
            expect(result.declinedSignups).toEqual([]);
        });
        it('S2 parses a declined signup entry', () => {
            // Arrange
            const response = {
                subscriptions: [],
                deferredCourtesies: [],
                declinedSignups: [entry]
            };
            // Act
            const result = OwnSubscriptionsResponseSchema.safeParse(response);
            // Assert
            expect(result.success).toBe(true);
            if (result.success) expect(result.data.declinedSignups).toEqual([entry]);
        });
        it('HOS-2193 defaults expiredDeclinedSignups to an empty list when absent', () => {
            // Arrange
            const response = { subscriptions: [], deferredCourtesies: [] };
            // Act
            const result = OwnSubscriptionsResponseSchema.parse(response);
            // Assert
            expect(result.expiredDeclinedSignups).toEqual([]);
        });
        it('HOS-2193 parses an expired declined signup entry', () => {
            // Arrange
            const expired = {
                subscriptionId: entry.subscriptionId,
                vertical: 'venue',
                declinedAt: '2026-11-01T12:00:00.000Z',
                plan: { slug: 'basic', name: 'Basic' }
            };
            // Act
            const result = OwnSubscriptionsResponseSchema.safeParse({
                subscriptions: [],
                deferredCourtesies: [],
                expiredDeclinedSignups: [expired]
            });
            // Assert
            expect(result.success).toBe(true);
            if (result.success) expect(result.data.expiredDeclinedSignups).toEqual([expired]);
        });
        it('HOS-2193 rejects an expired declined signup without a plan', () => {
            // Act
            const result = OwnSubscriptionsResponseSchema.safeParse({
                subscriptions: [],
                deferredCourtesies: [],
                expiredDeclinedSignups: [
                    {
                        subscriptionId: entry.subscriptionId,
                        vertical: 'venue',
                        declinedAt: '2026-11-01T12:00:00.000Z'
                    }
                ]
            });
            // Assert
            expect(result.success).toBe(false);
        });
        it('S3 rejects a declined signup without billingOptionId', () => {
            // Arrange
            const { billingOptionId: _billingOptionId, ...invalidEntry } = entry;
            // Act
            const result = OwnSubscriptionsResponseSchema.safeParse({
                subscriptions: [],
                deferredCourtesies: [],
                declinedSignups: [invalidEntry]
            });
            // Assert
            expect(result.success).toBe(false);
        });
    });
    it('TEST:1878:21 accepts an empty body or a valid closed cancellation reason only', () => {
        expect(SubscriptionCancellationRequestSchema.safeParse({}).success).toBe(true);
        expect(
            SubscriptionCancellationRequestSchema.safeParse({ expectedStatus: 'SUSPENDED' }).success
        ).toBe(true);
        expect(
            SubscriptionCancellationRequestSchema.safeParse({ expectedStatus: 'CANCELLED' }).success
        ).toBe(false);
        expect(SubscriptionCancellationRequestSchema.safeParse({ reason: 'OTHER' }).success).toBe(
            true
        );
        expect(SubscriptionCancellationRequestSchema.safeParse({ reason: 'INVALID' }).success).toBe(
            false
        );
        expect(SubscriptionCancellationRequestSchema.safeParse({ extra: true }).success).toBe(
            false
        );
    });
    const ownSubscriptions = { subscriptions: [], deferredCourtesies: [] };
    const ownRow = {
        id: '00000000-0000-4000-8000-000000000001',
        vertical: 'accommodation',
        status: 'CANCEL_SCHEDULED',
        paymentMethod: 'CARD',
        serviceEndsAt: new Date().toISOString(),
        graceEndsAt: null,
        createdAt: new Date().toISOString(),
        plan: {
            slug: 'owner-basico',
            name: 'Basic',
            amount: 10000,
            currency: 'ARS',
            cycle: 'monthly'
        },
        nextCharge: null,
        pause: null,
        promo: null,
        succession: null
    };
    it('requires paidAfterCancellation and accepts null or the addon outcome', () => {
        expect(
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                subscriptions: [{ ...ownRow, paidAfterCancellation: null }]
            }).success
        ).toBe(true);
        expect(
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                subscriptions: [{ ...ownRow, paidAfterCancellation: { recurringAddonsCut: true } }]
            }).success
        ).toBe(true);
        expect(
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                subscriptions: [ownRow]
            }).success
        ).toBe(false);
    });
    it('accepts a paused owner row with pause, promo and open checkout fields', () => {
        expect(
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                subscriptions: [
                    {
                        ...ownRow,
                        status: 'PAUSED',
                        paidAfterCancellation: null,
                        pause: {
                            reason: 'CUSTOMER_REQUEST',
                            expectedEndAt: '2026-11-05T12:00:00.000Z'
                        },
                        promo: { endsAt: null },
                        succession: { checkoutOpen: true }
                    }
                ]
            }).success
        ).toBe(true);
    });
    it('accepts additive current courtesy and individual checkout deadline, including absence', () => {
        const base = { ...ownRow, paidAfterCancellation: null };
        const parse = (row: Record<string, unknown>) =>
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                subscriptions: [row]
            }).success;
        expect(parse(base)).toBe(true);
        expect(
            parse({
                ...base,
                liveCourtesyMonths: 3,
                succession: {
                    checkoutOpen: true,
                    checkoutDeadline: '2026-11-10T12:00:00.000Z'
                }
            })
        ).toBe(true);
        expect(parse({ ...base, liveCourtesyMonths: -1 })).toBe(false);
        expect(
            parse({ ...base, succession: { checkoutOpen: true, checkoutDeadline: 'invalid' } })
        ).toBe(false);
        // HOS-2344: the successor to cancel and its resumable checkout.
        const successorId = '00000000-0000-4000-8000-000000002344';
        expect(
            parse({
                ...base,
                succession: {
                    checkoutOpen: true,
                    successorId,
                    checkoutUrl: 'https://www.mercadopago.com.ar/subscriptions/checkout?x=1'
                }
            })
        ).toBe(true);
        expect(
            parse({ ...base, succession: { checkoutOpen: true, successorId, checkoutUrl: null } })
        ).toBe(true);
        expect(parse({ ...base, succession: { checkoutOpen: true, successorId: 'nope' } })).toBe(
            false
        );
        expect(
            parse({ ...base, succession: { checkoutOpen: true, checkoutUrl: 'not a url' } })
        ).toBe(false);
    });
    it('accepts an empty or populated deferred courtesy list', () => {
        expect(OwnSubscriptionsResponseSchema.safeParse(ownSubscriptions).success).toBe(true);
        expect(
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                deferredCourtesies: [
                    {
                        courtesyGrantId: '00000000-0000-4000-8000-000000000001',
                        vertical: 'accommodation',
                        balanceMonths: 3
                    }
                ]
            }).success
        ).toBe(true);
    });
    it.each([-1, 1.5])('rejects an invalid balanceMonths value %s', (balanceMonths) => {
        expect(
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                deferredCourtesies: [
                    {
                        courtesyGrantId: '00000000-0000-4000-8000-000000000001',
                        vertical: 'accommodation',
                        balanceMonths
                    }
                ]
            }).success
        ).toBe(false);
    });
    it('rejects a non-uuid courtesyGrantId', () => {
        expect(
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                deferredCourtesies: [
                    { courtesyGrantId: 'invalid', vertical: 'accommodation', balanceMonths: 3 }
                ]
            }).success
        ).toBe(false);
    });
    describe('TEST:1755:3 own subscription plan and next charge contract', () => {
        const validRow = { ...ownRow, paidAfterCancellation: null };
        const parseRow = (row: Record<string, unknown>) =>
            OwnSubscriptionsResponseSchema.safeParse({
                ...ownSubscriptions,
                subscriptions: [row]
            }).success;

        it('accepts a valid next charge', () => {
            expect(
                parseRow({
                    ...validRow,
                    nextCharge: {
                        at: '2026-10-15T12:00:00.000Z',
                        amount: 8000,
                        currency: 'ARS'
                    }
                })
            ).toBe(true);
        });

        it('rejects a missing plan', () => {
            const { plan: _plan, ...row } = validRow;
            expect(parseRow(row)).toBe(false);
        });

        it.each([1.5, -1])('rejects invalid plan amount %s', (amount) => {
            expect(parseRow({ ...validRow, plan: { ...ownRow.plan, amount } })).toBe(false);
        });

        it('rejects unsupported plan currency and cycle', () => {
            expect(parseRow({ ...validRow, plan: { ...ownRow.plan, currency: 'USD' } })).toBe(
                false
            );
            expect(parseRow({ ...validRow, plan: { ...ownRow.plan, cycle: 'weekly' } })).toBe(
                false
            );
        });

        it('rejects a non-datetime next charge', () => {
            expect(
                parseRow({
                    ...validRow,
                    nextCharge: { at: 'tomorrow', amount: 8000, currency: 'ARS' }
                })
            ).toBe(false);
        });
    });
    it('accepts every preview origin', () => {
        const base = {
            subscriptionId: '00000000-0000-4000-8000-000000000001',
            vertical: 'ACCOMMODATION',
            paymentMethod: 'CARD' as const,
            addons: []
        };
        for (const value of [
            { ...base, origin: 'ACTIVE', serviceEndsAt: new Date().toISOString() },
            { ...base, origin: 'GRACE_PERIOD', graceEndsAt: new Date().toISOString() },
            { ...base, origin: 'SUSPENDED' },
            { ...base, origin: 'CANCEL_SCHEDULED', serviceEndsAt: new Date().toISOString() },
            {
                ...base,
                origin: 'PAUSED',
                serviceEndsAt: new Date().toISOString(),
                basis: 'NOW',
                courtesyMonthsLost: 2
            }
        ])
            expect(SubscriptionCancellationPreviewResponseSchema.safeParse(value).success).toBe(
                true
            );
    });
    it('accepts an agreement payer without a vertical in every origin (HOS-3568)', () => {
        const at = new Date().toISOString();
        const payer = {
            subscriptionId: '00000000-0000-4000-8000-000000000001',
            vertical: null,
            agreementId: '00000000-0000-4000-8000-000000000002',
            paymentMethod: 'MANUAL' as const,
            addons: []
        };
        for (const value of [
            { ...payer, origin: 'ACTIVE', serviceEndsAt: at },
            { ...payer, origin: 'GRACE_PERIOD', graceEndsAt: at },
            { ...payer, origin: 'SUSPENDED' },
            { ...payer, origin: 'CANCEL_SCHEDULED', serviceEndsAt: at }
        ]) {
            expect(SubscriptionCancellationPreviewResponseSchema.parse(value)).toEqual(value);
            const { vertical: _vertical, ...absent } = value;
            expect(SubscriptionCancellationPreviewResponseSchema.safeParse(absent).success).toBe(
                false
            );
            expect(
                SubscriptionCancellationPreviewResponseSchema.safeParse({
                    ...value,
                    agreementId: 'not-a-uuid'
                }).success
            ).toBe(false);
        }
    });
    it('rejects incomplete paused previews, unknown addon effects and malformed ids (AC:B8b:25)', () => {
        expect(
            SubscriptionCancellationPreviewResponseSchema.safeParse({ origin: 'PAUSED' }).success
        ).toBe(false);
        expect(
            SubscriptionCancellationPreviewResponseSchema.safeParse({
                subscriptionId: '00000000-0000-4000-8000-000000000001',
                vertical: 'X',
                paymentMethod: 'CARD',
                origin: 'SUSPENDED',
                addons: [
                    {
                        addonInstanceId: '00000000-0000-4000-8000-000000000002',
                        name: 'x',
                        price: 1,
                        currency: 'ARS',
                        cycle: 'monthly',
                        whenOff: 'LATER'
                    }
                ]
            }).success
        ).toBe(false);
        expect(
            SubscriptionCancellationParamsSchema.safeParse({ subscriptionId: 'nope' }).success
        ).toBe(false);
    });
});
