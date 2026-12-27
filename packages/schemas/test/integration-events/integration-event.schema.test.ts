/**
 * HOS-2780 PR 1: the integration event catalog, its strict `data` schemas, the
 * envelope's subject rules and the captured-tables list.
 */
import { describe, expect, it } from 'vitest';
import {
    INTEGRATION_CAPTURED_TABLE_NAMES,
    INTEGRATION_CAPTURED_TABLES,
    INTEGRATION_EVENT_DATA_SCHEMAS,
    INTEGRATION_EVENT_TYPES,
    INTEGRATION_PLAN_CHANGE_DIRECTIONS,
    IntegrationEventSchema,
    type IntegrationEventType,
    IntegrationPlanRefSchema,
    PaymentChargebackReversedDataSchema,
    SubscriptionPlanChangedDataSchema
} from '../../src/index.js';

const ID = '6f1c2b9e-1111-4222-8333-444455556666';
const OTHER_ID = '00000000-0000-0000-0000-000000000001';
const AT = '2026-12-04T15:02:11.000Z';

const PLAN = {
    planId: ID,
    planSlug: 'pro',
    planName: 'Pro',
    planVersionId: OTHER_ID,
    vertical: 'accommodation',
    billingCycle: 'annual',
    cycleMonths: 12,
    listAmountMinor: 1_200_000,
    monthlyListAmountMinor: 100_000,
    currency: 'ARS'
} as const;

const USER = {
    userId: ID,
    email: 'ana@example.com',
    displayName: 'Ana',
    firstName: 'Ana',
    lastName: null,
    phones: { mobile: '+5493442000000', whatsapp: null, work: null, home: null },
    city: 'Concepción del Uruguay',
    region: null,
    createdAt: AT
};

const LISTING = {
    listingId: ID,
    vertical: 'accommodation',
    ownerUserId: OTHER_ID,
    name: 'Casa del Río',
    slug: 'casa-del-rio',
    publicUrl: 'https://hospeda.com.ar/es/alojamientos/casa-del-rio/',
    city: null,
    destinationName: 'Colón',
    email: null,
    phone: null,
    whatsapp: null,
    status: 'PUBLISHED',
    previousStatus: 'DRAFT'
};

/** One valid `data` per type: the minimum a translator must be able to emit. */
const VALID_DATA: { readonly [K in IntegrationEventType]: Record<string, unknown> } = {
    'user.created': USER,
    'user.updated': USER,
    'listing.created': { ...LISTING, previousStatus: null },
    'listing.updated': LISTING,
    'listing.status_changed': LISTING,
    'trial.started': { trialId: ID, startedAt: AT, endsAt: AT },
    'trial.extended': { trialId: ID, endsAt: AT, previousEndsAt: AT },
    'trial.reopened': { trialId: ID, endsAt: AT, previousEndsAt: AT },
    'trial.ended': { trialId: ID, outcome: 'converted', endedAt: AT },
    'subscription.created': {
        subscriptionId: ID,
        class: 'PRINCIPAL',
        chainId: ID,
        succeedsSubscriptionId: null,
        plan: PLAN,
        addon: null,
        paymentMethod: 'CARD',
        status: 'PENDING_AUTHORIZATION'
    },
    'subscription.status_changed': {
        subscriptionId: ID,
        chainId: ID,
        from: 'ACTIVE',
        to: 'CANCEL_SCHEDULED',
        cancellationReason: 'TOO_EXPENSIVE',
        serviceEndsAt: AT
    },
    'subscription.plan_changed': {
        chainId: ID,
        direction: 'upgrade',
        fromSubscriptionId: ID,
        toSubscriptionId: OTHER_ID,
        from: PLAN,
        to: PLAN,
        effectiveAt: AT
    },
    'payment.credited': {
        creditId: ID,
        paymentId: null,
        manualPaymentId: OTHER_ID,
        source: 'manual',
        subscriptionId: ID,
        chainId: ID,
        subscriptionClass: 'PRINCIPAL',
        sequence: 1,
        kind: 'period',
        periodStart: AT,
        periodEnd: AT,
        creditedAt: AT,
        plan: PLAN,
        addonInstanceId: null,
        chargedAmountMinor: 100_000,
        currency: 'ARS'
    },
    'payment.released': {
        creditId: ID,
        subscriptionId: ID,
        chainId: ID,
        sequence: 2,
        reason: 'refund',
        releasedAt: AT
    },
    'payment.refunded': {
        creditId: null,
        paymentId: ID,
        manualPaymentId: null,
        refundId: null,
        subscriptionId: ID,
        chainId: ID,
        sequence: 1,
        kind: 'chargeback',
        amountMinor: 100_000,
        partial: false,
        executedAt: AT,
        currency: 'ARS'
    },
    'payment.chargeback_reversed': {
        creditId: ID,
        markId: ID,
        paymentId: ID,
        manualPaymentId: null,
        subscriptionId: ID,
        chainId: ID,
        sequence: 1,
        amountMinor: 100_000,
        reversedAt: AT,
        currency: 'ARS'
    },
    'account.closed': { userId: ID },
    'catalog.changed': { reason: 'price_set' },
    'agreement.version_changed': {
        agreementId: ID,
        subscriptionId: ID,
        fromVersionId: ID,
        toVersionId: OTHER_ID,
        previousAmountMinor: 2000,
        amountMinor: 1500,
        currency: 'ARS',
        effectiveAt: AT
    }
};

/** A subject that satisfies the contract rules of each type. */
function subjectFor(type: IntegrationEventType) {
    if (type === 'agreement.version_changed') return { userId: ID, vertical: null };
    if (type === 'catalog.changed') return { userId: null, vertical: 'venue' };
    if (type.startsWith('user.') || type === 'account.closed')
        return { userId: ID, vertical: null };
    return { userId: ID, vertical: 'accommodation' };
}

function envelope(type: IntegrationEventType, overrides: Record<string, unknown> = {}) {
    return {
        id: ID,
        seq: 18452,
        type,
        version: 1,
        occurredAt: AT,
        emittedAt: AT,
        historical: false,
        naturalKey: `${type}:${ID}`,
        subject: subjectFor(type),
        data: VALID_DATA[type],
        ...overrides
    };
}

describe('INTEGRATION_EVENT_TYPES', () => {
    it('holds all 19 contract types including agreement.version_changed, once each', () => {
        // Arrange / Act
        const unique = new Set(INTEGRATION_EVENT_TYPES);
        // Assert
        expect(INTEGRATION_EVENT_TYPES).toHaveLength(19);
        expect(unique.size).toBe(19);
        expect(INTEGRATION_EVENT_TYPES).toContain('agreement.version_changed');
        expect(INTEGRATION_EVENT_TYPES).toContain('catalog.changed');
        expect(INTEGRATION_EVENT_TYPES).toContain('payment.chargeback_reversed');
        expect(INTEGRATION_EVENT_TYPES).toContain('trial.reopened');
    });

    it('fits the 64-character type column of integration_event', () => {
        for (const type of INTEGRATION_EVENT_TYPES) expect(type.length).toBeLessThanOrEqual(64);
    });

    it('has exactly one data schema per type', () => {
        expect(Object.keys(INTEGRATION_EVENT_DATA_SCHEMAS).sort()).toEqual(
            [...INTEGRATION_EVENT_TYPES].sort()
        );
    });
});

describe('IntegrationEventSchema', () => {
    it('requires an agreement customer and a null vertical, as specified by the contract', () => {
        expect(
            IntegrationEventSchema.safeParse(
                envelope('agreement.version_changed', { subject: { userId: null, vertical: null } })
            ).success
        ).toBe(false);
        expect(
            IntegrationEventSchema.safeParse(
                envelope('agreement.version_changed', {
                    subject: { userId: ID, vertical: 'venue' }
                })
            ).success
        ).toBe(false);
    });
    it.each([
        ['amountMinor', 0],
        ['amountMinor', -1],
        ['amountMinor', 1.5],
        ['previousAmountMinor', 0],
        ['previousAmountMinor', 1.5],
        ['currency', 'USD'],
        ['effectiveAt', 'not-a-date'],
        ['toVersionId', 'invalid']
    ])('rejects invalid agreement %s = %s', (key, value) => {
        expect(
            IntegrationEventSchema.safeParse(
                envelope('agreement.version_changed', {
                    data: { ...VALID_DATA['agreement.version_changed'], [key]: value }
                })
            ).success
        ).toBe(false);
    });
    it.each(INTEGRATION_EVENT_TYPES)('accepts a valid %s event', (type) => {
        // Act
        const result = IntegrationEventSchema.safeParse(envelope(type));
        // Assert
        expect(result.error?.issues ?? []).toEqual([]);
        expect(result.success).toBe(true);
    });

    it.each(INTEGRATION_EVENT_TYPES)('rejects an undeclared data field on %s (strict)', (type) => {
        const result = IntegrationEventSchema.safeParse(
            envelope(type, { data: { ...VALID_DATA[type], leaked: 'x' } })
        );
        expect(result.success).toBe(false);
        expect(
            result.error?.issues.some(
                (issue) => issue.path[0] === 'data' && issue.code === 'unrecognized_keys'
            )
        ).toBe(true);
    });

    it('rejects an undeclared envelope field', () => {
        expect(
            IntegrationEventSchema.safeParse(envelope('user.created', { extra: 1 })).success
        ).toBe(false);
    });

    it('rejects data of another type', () => {
        const result = IntegrationEventSchema.safeParse(
            envelope('trial.started', { data: VALID_DATA['trial.ended'] })
        );
        expect(result.success).toBe(false);
    });

    it('requires a vertical on trial, subscription and payment events', () => {
        for (const type of ['trial.started', 'subscription.created', 'payment.credited'] as const) {
            const result = IntegrationEventSchema.safeParse(
                envelope(type, { subject: { userId: ID, vertical: null } })
            );
            expect(result.success, type).toBe(false);
        }
    });

    it('AC-15.8: requires a vertical on subscription.plan_changed (never agreement)', () => {
        const result = IntegrationEventSchema.safeParse(
            envelope('subscription.plan_changed', { subject: { userId: ID, vertical: null } })
        );
        expect(result.success).toBe(false);
    });

    it('requires a null vertical on user events and a null user on catalog.changed', () => {
        expect(
            IntegrationEventSchema.safeParse(
                envelope('user.updated', { subject: { userId: ID, vertical: 'tourist' } })
            ).success
        ).toBe(false);
        expect(
            IntegrationEventSchema.safeParse(
                envelope('catalog.changed', { subject: { userId: ID, vertical: null } })
            ).success
        ).toBe(false);
        expect(
            IntegrationEventSchema.safeParse(
                envelope('catalog.changed', { subject: { userId: null, vertical: null } })
            ).success
        ).toBe(true);
    });

    it('rejects a non-UTC instant and a negative amount', () => {
        expect(
            IntegrationEventSchema.safeParse(
                envelope('trial.started', { occurredAt: '2026-12-04T12:00:00-03:00' })
            ).success
        ).toBe(false);
        expect(
            IntegrationEventSchema.safeParse(
                envelope('payment.refunded', {
                    data: { ...VALID_DATA['payment.refunded'], amountMinor: -1 }
                })
            ).success
        ).toBe(false);
    });

    it('never accepts a LAPIDA subscription class', () => {
        const result = IntegrationEventSchema.safeParse(
            envelope('subscription.created', {
                data: { ...VALID_DATA['subscription.created'], class: 'LAPIDA' }
            })
        );
        expect(result.success).toBe(false);
    });
});

describe('ACUERDO events (HOS-2211, AC-15.1, AC-15.8)', () => {
    const AGREEMENT = {
        agreementId: ID,
        agreementVersionId: OTHER_ID,
        tradeName: 'Grupo del Río',
        amountMinor: 1500,
        currency: 'ARS',
        cycleMonths: 1,
        lines: [
            {
                vertical: 'accommodation',
                planId: ID,
                planName: 'Pro',
                planVersionId: OTHER_ID,
                complements: [{ slug: 'fotos', name: 'Fotos', quantity: 2 }]
            }
        ],
        items: ['Photo session']
    } as const;

    it('accepts subscription.created with class ACUERDO, null vertical, plan and addon', () => {
        const data = {
            ...VALID_DATA['subscription.created'],
            class: 'ACUERDO',
            plan: null,
            addon: null,
            agreement: AGREEMENT
        };
        const result = IntegrationEventSchema.safeParse(
            envelope('subscription.created', { subject: { userId: ID, vertical: null }, data })
        );
        expect(result.error?.issues ?? []).toEqual([]);
        expect(result.success).toBe(true);
    });

    it('requires the agreement block and null plan/addon for class ACUERDO', () => {
        const withPlan = {
            ...VALID_DATA['subscription.created'],
            class: 'ACUERDO',
            agreement: AGREEMENT
        };
        expect(
            IntegrationEventSchema.safeParse(
                envelope('subscription.created', {
                    subject: { userId: ID, vertical: null },
                    data: withPlan
                })
            ).success
        ).toBe(false);
        const withoutAgreement = {
            ...VALID_DATA['subscription.created'],
            class: 'ACUERDO',
            plan: null,
            addon: null
        };
        expect(
            IntegrationEventSchema.safeParse(
                envelope('subscription.created', {
                    subject: { userId: ID, vertical: null },
                    data: withoutAgreement
                })
            ).success
        ).toBe(false);
    });

    it('refuses an agreement block on a non-ACUERDO class', () => {
        expect(
            IntegrationEventSchema.safeParse(
                envelope('subscription.created', {
                    data: { ...VALID_DATA['subscription.created'], agreement: AGREEMENT }
                })
            ).success
        ).toBe(false);
    });

    it('requires addon to be null for class ACUERDO', () => {
        const data = {
            ...VALID_DATA['subscription.created'],
            class: 'ACUERDO',
            plan: null,
            addon: {
                addonId: ID,
                slug: 'fotos',
                name: 'Fotos',
                chargeKind: 'UNA_VEZ',
                cycle: null,
                priceMinor: 100
            },
            agreement: AGREEMENT
        };
        expect(
            IntegrationEventSchema.safeParse(
                envelope('subscription.created', { subject: { userId: ID, vertical: null }, data })
            ).success
        ).toBe(false);
    });

    it('rejects a non-positive agreement amount, cycle and complement quantity', () => {
        const cases: readonly Record<string, unknown>[] = [
            { amountMinor: 0 },
            { amountMinor: -1 },
            { amountMinor: 1.5 },
            { cycleMonths: 0 },
            { cycleMonths: -1 },
            {
                lines: [
                    {
                        ...AGREEMENT.lines[0],
                        complements: [{ slug: 'fotos', name: 'Fotos', quantity: 0 }]
                    }
                ]
            },
            {
                lines: [
                    {
                        ...AGREEMENT.lines[0],
                        complements: [{ slug: 'fotos', name: 'Fotos', quantity: -1 }]
                    }
                ]
            }
        ];
        for (const patch of cases) {
            const data = {
                ...VALID_DATA['subscription.created'],
                class: 'ACUERDO',
                plan: null,
                addon: null,
                agreement: { ...AGREEMENT, ...patch }
            };
            expect(
                IntegrationEventSchema.safeParse(
                    envelope('subscription.created', {
                        subject: { userId: ID, vertical: null },
                        data
                    })
                ).success,
                JSON.stringify(patch)
            ).toBe(false);
        }
    });

    it('keeps the agreement block, its lines and complements closed', () => {
        const cases: readonly Record<string, unknown>[] = [
            { agreement: { ...AGREEMENT, leaked: 1 } },
            { agreement: { ...AGREEMENT, lines: [{ ...AGREEMENT.lines[0], leaked: 1 }] } },
            {
                agreement: {
                    ...AGREEMENT,
                    lines: [
                        {
                            ...AGREEMENT.lines[0],
                            complements: [{ ...AGREEMENT.lines[0].complements[0], leaked: 1 }]
                        }
                    ]
                }
            }
        ];
        for (const patch of cases) {
            const data = {
                ...VALID_DATA['subscription.created'],
                class: 'ACUERDO',
                plan: null,
                addon: null,
                ...patch
            };
            expect(
                IntegrationEventSchema.safeParse(
                    envelope('subscription.created', {
                        subject: { userId: ID, vertical: null },
                        data
                    })
                ).success,
                JSON.stringify(patch)
            ).toBe(false);
        }
    });

    it('allows a null vertical on payment.credited only for subscriptionClass ACUERDO', () => {
        const agreement = {
            ...VALID_DATA['payment.credited'],
            subscriptionClass: 'ACUERDO',
            plan: null,
            addonInstanceId: null
        };
        expect(
            IntegrationEventSchema.safeParse(
                envelope('payment.credited', {
                    subject: { userId: ID, vertical: null },
                    data: agreement
                })
            ).success
        ).toBe(true);
        expect(
            IntegrationEventSchema.safeParse(
                envelope('payment.credited', {
                    subject: { userId: ID, vertical: null },
                    data: { ...agreement, plan: PLAN }
                })
            ).success
        ).toBe(false);
        expect(
            IntegrationEventSchema.safeParse(
                envelope('payment.credited', {
                    subject: { userId: ID, vertical: null },
                    data: { ...agreement, addonInstanceId: ID }
                })
            ).success
        ).toBe(false);
    });
});

describe('PaymentChargebackReversedDataSchema', () => {
    const data = VALID_DATA['payment.chargeback_reversed'];

    it('requires creditId, placed first like payment.refunded, and accepts null', () => {
        expect(Object.keys(PaymentChargebackReversedDataSchema.shape)[0]).toBe('creditId');
        expect(
            PaymentChargebackReversedDataSchema.safeParse({ ...data, creditId: null }).success
        ).toBe(true);
        const { creditId: _omitted, ...withoutCreditId } = data;
        expect(PaymentChargebackReversedDataSchema.safeParse(withoutCreditId).success).toBe(false);
        expect(
            PaymentChargebackReversedDataSchema.safeParse({ ...data, creditId: 'not-a-uuid' })
                .success
        ).toBe(false);
    });
});

describe('payments without a covered period (addendum, owner decision 2026-12-05)', () => {
    const NO_CREDIT = { creditId: null, subscriptionId: null, chainId: null, sequence: null };

    it.each([
        'payment.refunded',
        'payment.chargeback_reversed'
    ] as const)('%s accepts creditId, subscriptionId, chainId and sequence all null', (type) => {
        const result = IntegrationEventSchema.safeParse(
            envelope(type, { data: { ...VALID_DATA[type], ...NO_CREDIT } })
        );
        expect(result.error?.issues ?? []).toEqual([]);
    });

    it.each([
        'payment.refunded',
        'payment.chargeback_reversed'
    ] as const)('%s still requires the four keys and a positive sequence', (type) => {
        const { sequence: _omitted, ...withoutSequence } = VALID_DATA[type];
        expect(
            IntegrationEventSchema.safeParse(envelope(type, { data: withoutSequence })).success
        ).toBe(false);
        expect(
            IntegrationEventSchema.safeParse(
                envelope(type, { data: { ...VALID_DATA[type], sequence: 0 } })
            ).success
        ).toBe(false);
    });

    it.each([
        'payment.refunded',
        'payment.chargeback_reversed'
    ] as const)('%s accepts a null vertical whether or not it names a subscription', (type) => {
        // Arrange
        const subject = { userId: ID, vertical: null };

        // Act
        const withoutSubscription = IntegrationEventSchema.safeParse(
            envelope(type, { subject, data: { ...VALID_DATA[type], ...NO_CREDIT } })
        );
        const withSubscription = IntegrationEventSchema.safeParse(envelope(type, { subject }));

        // Assert — these events carry no class, so the envelope cannot tell a
        // payer from a mistake: the schema accepts null and the translators keep
        // the rule (AC-15.8).
        expect(withoutSubscription.error?.issues ?? []).toEqual([]);
        expect(withSubscription.error?.issues ?? []).toEqual([]);
    });

    it('keeps a null vertical invalid for payment.credited and valid for payment.released', () => {
        expect(
            IntegrationEventSchema.safeParse(
                envelope('payment.credited', {
                    subject: { userId: ID, vertical: null },
                    data: { ...VALID_DATA['payment.credited'], subscriptionId: null }
                })
            ).success
        ).toBe(false);
        expect(
            IntegrationEventSchema.safeParse(
                envelope('payment.released', { subject: { userId: ID, vertical: null } })
            ).success
        ).toBe(true);
    });

    it('never allows a null user on a payment without subscription', () => {
        const result = IntegrationEventSchema.safeParse(
            envelope('payment.refunded', {
                subject: { userId: null, vertical: null },
                data: { ...VALID_DATA['payment.refunded'], ...NO_CREDIT }
            })
        );
        expect(result.success).toBe(false);
    });
});

describe('SubscriptionPlanChangedDataSchema', () => {
    const data = VALID_DATA['subscription.plan_changed'];

    it('accepts upgrade, downgrade, cycle_change and plan_migration (v1 addendum) and nothing else', () => {
        expect(INTEGRATION_PLAN_CHANGE_DIRECTIONS).toEqual([
            'upgrade',
            'downgrade',
            'cycle_change',
            'plan_migration'
        ]);
        for (const direction of INTEGRATION_PLAN_CHANGE_DIRECTIONS) {
            expect(
                SubscriptionPlanChangedDataSchema.safeParse({ ...data, direction }).success
            ).toBe(true);
        }
        expect(
            SubscriptionPlanChangedDataSchema.safeParse({ ...data, direction: 'lateral' }).success
        ).toBe(false);
    });
});

describe('IntegrationPlanRefSchema', () => {
    it('keeps billingCycle open for future cycles and requires cycleMonths', () => {
        expect(
            IntegrationPlanRefSchema.safeParse({ ...PLAN, billingCycle: 'biennial' }).success
        ).toBe(true);
        const { cycleMonths: _omitted, ...withoutMonths } = PLAN;
        expect(IntegrationPlanRefSchema.safeParse(withoutMonths).success).toBe(false);
    });
});

describe('INTEGRATION_CAPTURED_TABLES', () => {
    it('lists the 14 captured tables of spec section 7.3', () => {
        expect([...INTEGRATION_CAPTURED_TABLE_NAMES].sort()).toEqual(
            [
                'accommodations',
                'addon_product',
                'billing_option',
                'covered_period',
                'experiences',
                'partners',
                'plan_version',
                'reconciliation_mark',
                'reconciliation_mark_payment',
                'refund',
                'subscription',
                'trial',
                'users',
                'venues'
            ].sort()
        );
    });

    it.each(
        INTEGRATION_CAPTURED_TABLE_NAMES
    )('%s: id first, no duplicates, no column both key and watched', (table) => {
        const { keys, watched } = INTEGRATION_CAPTURED_TABLES[table];
        const all: readonly string[] = [...keys, ...watched];
        expect(keys[0]).toBe('id');
        expect(new Set(all).size).toBe(all.length);
        for (const column of all) expect(column).toMatch(/^[a-z][a-z0-9_]*$/);
    });
});
