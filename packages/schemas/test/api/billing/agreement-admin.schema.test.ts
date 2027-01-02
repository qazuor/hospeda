import { describe, expect, it } from 'vitest';
import {
    AdminAgreementDetailResponseSchema,
    AdminAgreementEligibilityResponseSchema,
    AdminAgreementLineSchema,
    AdminAgreementLinkStateSchema,
    AdminAgreementListResponseSchema,
    AdminAgreementPreviewResponseSchema,
    AgreementCreateRequestSchema,
    AgreementCustomerLookupResponseSchema,
    AgreementEndInputSchema,
    AgreementProblemCodeSchema,
    AgreementVersionApplyInputSchema,
    AgreementVersionTermsSchema
} from '../../../src/api/billing/agreement-admin.schema';

const ID = '11111111-1111-4111-8111-111111111111';

const terms = {
    paymentMethod: 'CARD',
    cycle: 'monthly',
    amountMinor: 1_500_000,
    graceDays: 5,
    lines: [
        { vertical: 'accommodation', planVersionId: ID },
        { vertical: 'venue', planVersionId: ID }
    ],
    items: ['Setup help']
};
const create = {
    ...terms,
    customer: { kind: 'EXISTING', userId: ID },
    tradeName: 'Grupo del Río'
};
const newCustomer = {
    kind: 'NEW',
    email: 'ana@example.com',
    name: 'Ana Pérez',
    customerAsked: true
};

const paths = (result: { error?: { issues: readonly { path: PropertyKey[] }[] } }) =>
    result.error?.issues.map((issue) => issue.path.join('.'));

/** Both bodies carry the terms, so each terms rule is checked on both. */
const BODIES = [
    ['version', AgreementVersionTermsSchema, terms],
    ['create', AgreementCreateRequestSchema, create]
] as const;

describe('agreement admin request schemas (HOS-3348)', () => {
    describe.each(BODIES)('%s terms', (_name, schema, valid) => {
        const check = (patch: Record<string, unknown>) => schema.safeParse({ ...valid, ...patch });

        it('accepts valid terms unchanged', () => {
            expect(schema.parse(valid)).toEqual(valid);
        });

        it('rejects two lines of the same vertical', () => {
            const line = terms.lines[0];
            expect(paths(check({ lines: [line, line] }))).toEqual(['lines']);
        });

        it('lets an empty lines array through: it is a 422 of the service', () => {
            expect(check({ lines: [] }).success).toBe(true);
        });

        it('lets out of range amounts and long grace through: they are 422s too', () => {
            expect(check({ amountMinor: 0 }).success).toBe(true);
            expect(check({ graceDays: 400 }).success).toBe(true);
            expect(paths(check({ amountMinor: 10.5 }))).toEqual(['amountMinor']);
        });

        it('AC-1.8: graceDays is null only with MANUAL', () => {
            expect(check({ paymentMethod: 'MANUAL', graceDays: null }).success).toBe(true);
            expect(paths(check({ paymentMethod: 'MANUAL' }))).toEqual(['graceDays']);
            expect(paths(check({ graceDays: null }))).toEqual(['graceDays']);
        });

        it('AC-14.12: rejects 21 items, a blank item and one over 300 characters', () => {
            expect(check({ items: Array.from({ length: 20 }, () => 'x') }).success).toBe(true);
            expect(paths(check({ items: Array.from({ length: 21 }, () => 'x') }))).toEqual([
                'items'
            ]);
            expect(paths(check({ items: ['   '] }))).toEqual(['items.0']);
            expect(check({ items: ['x'.repeat(300)] }).success).toBe(true);
            expect(paths(check({ items: ['x'.repeat(301)] }))).toEqual(['items.0']);
        });

        it('rejects an unknown key at the root and inside a line', () => {
            expect(check({ currency: 'ARS' }).success).toBe(false);
            expect(check({ lines: [{ ...terms.lines[0], amountMinor: 1 }] }).success).toBe(false);
        });
    });

    it('keeps agreement-level fields out of a version', () => {
        expect(AgreementVersionTermsSchema.safeParse({ ...terms, tradeName: 'x' }).success).toBe(
            false
        );
    });

    describe('customer (D47)', () => {
        const check = (customer: unknown) =>
            AgreementCreateRequestSchema.safeParse({ ...create, customer });

        it('accepts a new customer and lowercases its email', () => {
            const result = check({ ...newCustomer, email: '  ANA@Example.COM ' });
            expect(result.data?.customer).toEqual(newCustomer);
        });

        it('requires the declaration that the customer asked', () => {
            const { customerAsked: _omitted, ...rest } = newCustomer;
            expect(paths(check(rest))).toEqual(['customer.customerAsked']);
            expect(paths(check({ ...rest, customerAsked: false }))).toEqual([
                'customer.customerAsked'
            ]);
        });

        it('never mixes the two kinds', () => {
            expect(check({ ...newCustomer, userId: ID }).success).toBe(false);
            expect(check({ kind: 'EXISTING', userId: ID, email: 'a@b.co' }).success).toBe(false);
        });
    });

    it('trims the trade name and bounds it with the notes', () => {
        const check = (patch: Record<string, unknown>) =>
            AgreementCreateRequestSchema.safeParse({ ...create, ...patch });
        expect(check({ tradeName: '  Río ' }).data?.tradeName).toBe('Río');
        expect(check({ tradeName: '  ' }).success).toBe(false);
        expect(check({ tradeName: 'x'.repeat(121) }).success).toBe(false);
        expect(check({ internalNotes: 'x'.repeat(2000) }).success).toBe(true);
        expect(check({ internalNotes: 'x'.repeat(2001) }).success).toBe(false);
    });

    it('closes the apply and end bodies', () => {
        expect(AgreementVersionApplyInputSchema.parse({})).toEqual({});
        expect(
            AgreementVersionApplyInputSchema.safeParse({ confirmResendOverAmountMinor: 1.5 })
                .success
        ).toBe(false);
        expect(AgreementVersionApplyInputSchema.safeParse({ force: true }).success).toBe(false);
        expect(AgreementEndInputSchema.safeParse({ mode: 'SCHEDULED' }).success).toBe(true);
        expect(AgreementEndInputSchema.safeParse({ mode: 'NOW' }).success).toBe(false);
    });
});

describe('AdminAgreementPreviewResponseSchema (HOS-3348)', () => {
    const preview = {
        valid: false,
        problems: [
            { code: 'AGREEMENT_CUSTOMER_EXISTS', vertical: null, params: { userId: ID } },
            { code: 'AGREEMENT_LINE_NOT_CURRENT', vertical: 'venue' }
        ],
        warnings: [
            {
                reason: 'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
                row: {
                    kind: 'SUBSCRIPTION',
                    id: ID,
                    vertical: 'venue',
                    status: 'ACTIVE',
                    paymentMethod: 'CARD'
                },
                serviceEndsAt: null
            }
        ],
        blocking: [
            {
                kind: 'PERMANENT_GRANT',
                id: ID,
                vertical: 'venue',
                status: 'ACTIVE',
                paymentMethod: null
            }
        ]
    };

    it('carries every problem and blocking row', () => {
        expect(AdminAgreementPreviewResponseSchema.parse(preview)).toEqual(preview);
    });

    it('is closed and knows only the listed codes', () => {
        expect(
            AdminAgreementPreviewResponseSchema.safeParse({
                ...preview,
                blocking: [{ ...preview.blocking[0], email: 'a@b.co' }]
            }).success
        ).toBe(false);
        expect(AgreementProblemCodeSchema.safeParse('PREVIOUS_ATTEMPT_CLOSING').success).toBe(
            false
        );
        expect(AgreementProblemCodeSchema.options).toHaveLength(13);
    });
});

const pagination = {
    page: 1,
    pageSize: 20,
    total: 1,
    totalPages: 1,
    hasNextPage: false,
    hasPreviousPage: false
};

const detailVersion = {
    versionId: ID,
    versionNumber: 1,
    changeKind: 'INITIAL',
    status: 'ACTIVE',
    paymentMethod: 'CARD',
    amountMinor: 150000,
    currency: 'ARS',
    cycle: 'monthly',
    graceDays: 5,
    lines: [
        {
            vertical: 'accommodation',
            planId: ID,
            planVersionId: ID,
            planName: 'Pro',
            complements: [{ addonVersionId: ID, slug: 'fotos', name: 'Fotos', quantity: 2 }]
        }
    ],
    items: ['Photo session'],
    activatedAt: '2026-12-26T12:00:00.000Z',
    closedAt: null,
    createdAt: '2026-12-26T11:00:00.000Z'
};

describe('admin agreement response schemas (HOS-3467)', () => {
    it.each([
        'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT',
        'OFFER_EXPIRED'
    ])('accepts %s as the panel end reason', (endReason) => {
        expect(AdminAgreementDetailResponseSchema.shape.endReason.parse(endReason)).toBe(endReason);
    });
    it('AdminAgreementListResponseSchema accepts a list and rejects an extra key', () => {
        const valid = {
            items: [
                {
                    agreementId: ID,
                    tradeName: 'Grupo del Río',
                    customer: { userId: ID, email: 'ana@example.com', displayName: 'Ana' },
                    status: 'ACTIVE',
                    currentVersion: {
                        versionId: ID,
                        status: 'ACTIVE',
                        paymentMethod: 'CARD',
                        amountMinor: 150000,
                        cycle: 'monthly',
                        verticals: ['accommodation', 'venue']
                    },
                    payerStatus: 'ACTIVE',
                    createdAt: '2026-12-26T12:00:00.000Z'
                }
            ],
            pagination
        };
        expect(AdminAgreementListResponseSchema.parse(valid)).toEqual(valid);
        expect(
            AdminAgreementListResponseSchema.safeParse({
                ...valid,
                items: [{ ...valid.items[0], token: 'secret' }]
            }).success
        ).toBe(false);
        expect(AdminAgreementListResponseSchema.safeParse({ ...valid, extra: 1 }).success).toBe(
            false
        );
    });

    it('AdminAgreementDetailResponseSchema accepts a detail and rejects an extra key', () => {
        const valid = {
            agreementId: ID,
            tradeName: 'Grupo del Río',
            customer: {
                userId: ID,
                email: 'ana@example.com',
                displayName: 'Ana',
                claimed: true,
                hasPartnerProfile: false,
                accountLocale: 'es'
            },
            status: 'ACTIVE',
            endReason: null,
            endedAt: null,
            internalNotes: null,
            responseHistory: {
                states: [],
                adjustments: [],
                warnings: [],
                problems: [],
                hasMore: false
            },
            versions: [detailVersion],
            payer: {
                subscriptionId: ID,
                status: 'ACTIVE',
                nextChargeAt: null,
                graceEndsAt: null,
                serviceEndsAt: null,
                endsIfScheduledAt: null
            },
            openInstallment: null,
            children: [],
            link: {
                state: 'NONE',
                locale: null,
                expiresAt: null,
                consumedAt: null,
                revokeReason: null
            },
            openMarks: []
        };
        expect(AdminAgreementDetailResponseSchema.parse(valid)).toEqual(valid);
        expect(
            AdminAgreementDetailResponseSchema.safeParse({
                ...valid,
                versions: [{ ...detailVersion, leaked: true }]
            }).success
        ).toBe(false);
        expect(
            AdminAgreementDetailResponseSchema.safeParse({
                ...valid,
                endReason: 'NOT_A_REASON'
            }).success
        ).toBe(false);
    });

    it('AdminAgreementEligibilityResponseSchema accepts eligibility and rejects an extra key', () => {
        const valid = {
            accountLocale: 'es',
            claimed: true,
            hasPartnerProfile: false,
            warnings: [],
            blocking: [],
            currentAgreement: null,
            publicationBlock: null
        };
        expect(AdminAgreementEligibilityResponseSchema.parse(valid)).toEqual(valid);
        expect(
            AdminAgreementEligibilityResponseSchema.safeParse({ ...valid, extra: 1 }).success
        ).toBe(false);
    });

    it('AgreementCustomerLookupResponseSchema parses both outcomes and stays closed', () => {
        expect(AgreementCustomerLookupResponseSchema.parse({ found: false })).toEqual({
            found: false
        });
        const found = {
            found: true,
            userId: ID,
            displayName: 'Ana',
            claimed: true,
            available: true
        };
        expect(AgreementCustomerLookupResponseSchema.parse(found)).toEqual(found);
        expect(
            AgreementCustomerLookupResponseSchema.safeParse({ ...found, extra: 1 }).success
        ).toBe(false);
        expect(
            AgreementCustomerLookupResponseSchema.safeParse({ found: false, userId: ID }).success
        ).toBe(false);
    });

    it('keeps the list item customer and currentVersion closed', () => {
        const item = {
            agreementId: ID,
            tradeName: 'Grupo del Río',
            customer: { userId: ID, email: 'ana@example.com', displayName: 'Ana' },
            status: 'ACTIVE',
            currentVersion: {
                versionId: ID,
                status: 'ACTIVE',
                paymentMethod: 'CARD',
                amountMinor: 150000,
                cycle: 'monthly',
                verticals: ['accommodation']
            },
            payerStatus: 'ACTIVE',
            createdAt: '2026-12-26T12:00:00.000Z'
        };
        expect(
            AdminAgreementListResponseSchema.safeParse({
                items: [{ ...item, customer: { ...item.customer, leaked: 1 } }],
                pagination
            }).success
        ).toBe(false);
        expect(
            AdminAgreementListResponseSchema.safeParse({
                items: [{ ...item, currentVersion: { ...item.currentVersion, leaked: 1 } }],
                pagination
            }).success
        ).toBe(false);
    });

    it('keeps the detail root and every nested object closed', () => {
        const detail = {
            agreementId: ID,
            tradeName: 'Grupo del Río',
            customer: {
                userId: ID,
                email: 'ana@example.com',
                displayName: 'Ana',
                claimed: true,
                hasPartnerProfile: false,
                accountLocale: 'es'
            },
            status: 'ACTIVE',
            endReason: null,
            endedAt: null,
            internalNotes: null,
            responseHistory: {
                states: [
                    {
                        versionId: ID,
                        interestedAt: null,
                        waitingForTitles: true,
                        responseExpiresAt: null
                    }
                ],
                adjustments: [
                    { id: ID, versionId: ID, message: 'x', createdAt: '2027-03-01T03:00:00.000Z' }
                ],
                problems: [],
                warnings: [],
                hasMore: false
            },
            versions: [detailVersion],
            payer: {
                subscriptionId: ID,
                status: 'ACTIVE',
                nextChargeAt: null,
                graceEndsAt: null,
                serviceEndsAt: null,
                endsIfScheduledAt: null
            },
            openInstallment: {
                manualPaymentId: ID,
                amountMinor: 150000,
                periodStart: '2027-03-01T03:00:00.000Z',
                dueAt: '2027-03-11T03:00:00.000Z',
                lastPayableDay: '2027-03-10',
                first: false
            },
            children: [
                {
                    subscriptionId: ID,
                    vertical: 'accommodation',
                    status: 'ACTIVE',
                    misaligned: false,
                    openMarkId: null
                }
            ],
            link: {
                state: 'NONE',
                locale: null,
                expiresAt: null,
                consumedAt: null,
                revokeReason: null
            },
            openMarks: []
        };
        expect(AdminAgreementDetailResponseSchema.safeParse(detail).success).toBe(true);
        const cases = [
            { ...detail, leaked: 1 },
            { ...detail, openInstallment: { ...detail.openInstallment, leaked: 1 } },
            { ...detail, customer: { ...detail.customer, leaked: 1 } },
            { ...detail, payer: { ...detail.payer, leaked: 1 } },
            { ...detail, responseHistory: { ...detail.responseHistory, leaked: 1 } },
            {
                ...detail,
                responseHistory: {
                    ...detail.responseHistory,
                    states: [{ ...detail.responseHistory.states[0], leaked: 1 }]
                }
            },
            {
                ...detail,
                responseHistory: {
                    ...detail.responseHistory,
                    adjustments: [{ ...detail.responseHistory.adjustments[0], leaked: 1 }]
                }
            },
            { ...detail, children: [{ ...detail.children[0], leaked: 1 }] },
            { ...detail, link: { ...detail.link, leaked: 1 } },
            {
                ...detail,
                openMarks: [{ markId: ID, reason: 'x', subscriptionId: ID, leaked: 1 }]
            }
        ];
        for (const mutated of cases) {
            expect(
                AdminAgreementDetailResponseSchema.safeParse(mutated).success,
                JSON.stringify(mutated)
            ).toBe(false);
        }
    });

    it('keeps the eligibility currentAgreement closed', () => {
        const valid = {
            accountLocale: 'es',
            claimed: true,
            hasPartnerProfile: false,
            warnings: [],
            blocking: [],
            currentAgreement: null,
            publicationBlock: null
        };
        expect(
            AdminAgreementEligibilityResponseSchema.safeParse({
                ...valid,
                currentAgreement: {
                    agreementId: ID,
                    status: 'OFFERED',
                    payerStatus: null,
                    serviceEndsAt: null,
                    leaked: 1
                }
            }).success
        ).toBe(false);
    });

    it('keeps the line, complement and link state schemas closed', () => {
        const line = {
            vertical: 'accommodation',
            planId: ID,
            planVersionId: ID,
            planName: 'Pro',
            complements: []
        };
        expect(AdminAgreementLineSchema.safeParse({ ...line, leaked: 1 }).success).toBe(false);
        expect(
            AdminAgreementLineSchema.safeParse({
                ...line,
                complements: [{ addonVersionId: ID, slug: 'x', name: 'X', quantity: 1, leaked: 1 }]
            }).success
        ).toBe(false);
        expect(
            AdminAgreementLinkStateSchema.safeParse({
                state: 'NONE',
                locale: null,
                expiresAt: null,
                consumedAt: null,
                revokeReason: null,
                leaked: 1
            }).success
        ).toBe(false);
    });
});
