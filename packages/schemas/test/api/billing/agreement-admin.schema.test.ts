import { describe, expect, it } from 'vitest';
import {
    AdminAgreementPreviewResponseSchema,
    AgreementCreateRequestSchema,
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
