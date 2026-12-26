import { describe, expect, it } from 'vitest';
import {
    CreatePrivatePlanRequestSchema,
    PRIVATE_PLAN_COMPLEMENT_REFUSALS,
    PublishPrivatePlanVersionRequestSchema
} from '../../../src/api/billing/private-plan.schema';

const ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

const content = {
    entitlements: [{ key: 'publish_venue' }, { key: 'respond_reviews', planQuota: 3 }],
    limits: [{ key: 'max_photos_per_venue', value: 10 }],
    inheritsTouristVip: false,
    complements: [{ addonVersionId: ID, quantity: 2 }]
};
const createBody = {
    vertical: 'venue',
    name: 'Group',
    slug: 'group-a',
    basePlanVersionId: ID,
    ...content
};

const FORBIDDEN_FIELDS = [
    'trialDays',
    'allowsPause',
    'graceDays',
    'paymentMethods',
    'originPlanId',
    'rank',
    'sellable',
    'trialQuota',
    'visibility',
    'role',
    'pricingOrder'
];

const unrecognized = (result: {
    error?: { issues: readonly { code: string; path: PropertyKey[] }[] };
}) => result.error?.issues.map((issue) => [issue.code, issue.path]);

describe('private plan request bodies (HOS-2211)', () => {
    it('accepts both closed bodies', () => {
        expect(CreatePrivatePlanRequestSchema.parse(createBody)).toEqual(createBody);
        expect(PublishPrivatePlanVersionRequestSchema.parse(content)).toEqual(content);
    });

    it.each(FORBIDDEN_FIELDS)('AC-2.7: rejects %s on both writes', (field) => {
        const refusal = [['unrecognized_keys', []]];

        expect(
            unrecognized(CreatePrivatePlanRequestSchema.safeParse({ ...createBody, [field]: 1 }))
        ).toEqual(refusal);
        expect(
            unrecognized(
                PublishPrivatePlanVersionRequestSchema.safeParse({ ...content, [field]: 1 })
            )
        ).toEqual(refusal);
    });

    it.each(['slug', 'name', 'description', 'vertical'])('rejects %s on a new version', (field) => {
        expect(
            PublishPrivatePlanVersionRequestSchema.safeParse({ ...content, [field]: 'x' }).success
        ).toBe(false);
    });

    it.each([
        ['entitlements', { key: 'publish_venue', trialQuota: 1 }],
        ['limits', { key: 'max_photos_per_venue', value: 1, extra: 1 }],
        ['complements', { addonVersionId: OTHER_ID, quantity: 1, price: 1 }]
    ])('rejects an unknown field inside %s', (list, item) => {
        const result = CreatePrivatePlanRequestSchema.safeParse({ ...createBody, [list]: [item] });

        expect(unrecognized(result)).toEqual([['unrecognized_keys', [list, 0]]]);
    });

    it.each([
        ['entitlements', [{ key: 'a' }, { key: 'a', planQuota: 1 }]],
        [
            'limits',
            [
                { key: 'a', value: 1 },
                { key: 'a', value: 2 }
            ]
        ],
        [
            'complements',
            [
                { addonVersionId: ID, quantity: 1 },
                { addonVersionId: ID, quantity: 2 }
            ]
        ]
    ])('rejects a repeated entry in %s', (list, items) => {
        const result = CreatePrivatePlanRequestSchema.safeParse({ ...createBody, [list]: items });

        expect(result.error?.issues.map((issue) => issue.message)).toEqual([
            `zodError.billing.privatePlan.${list}.duplicate`
        ]);
    });

    it.each([
        'entitlements',
        'limits',
        'inheritsTouristVip',
        'complements'
    ])('requires %s', (field) => {
        const body = Object.fromEntries(
            Object.entries(createBody).filter(([key]) => key !== field)
        );

        expect(CreatePrivatePlanRequestSchema.safeParse(body).success).toBe(false);
    });

    it('leaves negative values to the service and refuses a zero quantity', () => {
        const negative = {
            ...createBody,
            limits: [{ key: 'max_photos_per_venue', value: -1 }]
        };
        const zero = { ...createBody, complements: [{ addonVersionId: ID, quantity: 0 }] };

        expect(CreatePrivatePlanRequestSchema.safeParse(negative).success).toBe(true);
        expect(CreatePrivatePlanRequestSchema.safeParse(zero).success).toBe(false);
    });

    it('closes the complement refusals in the spec order', () => {
        expect(PRIVATE_PLAN_COMPLEMENT_REFUSALS).toEqual([
            'USER_SCOPE',
            'VERTICAL_NOT_COMPATIBLE',
            'NOT_ON_SALE',
            'QUANTITY_NOT_ALLOWED',
            'MISSING_CAPABILITY',
            'NEEDS_EVENT'
        ]);
    });
});
