/**
 * HOS-2780 PR 3: the pure helpers of the billing translators (spec 7.5): the
 * succession chain, the credit `sequence` and the `PlanRef`.
 */
import { describe, expect, it } from 'vitest';
import {
    buildPlanRef,
    creditSequence,
    IntegrationFactUndecidedError,
    resolveSubscriptionChain
} from '../../../../src/services/integration';
import { ANNUAL, MONTHLY, MONTHLY_REF } from './billing-test-kit';

const A = 'a0000000-0000-4000-8000-00000000000a';
const B = 'b0000000-0000-4000-8000-00000000000b';
const C = 'c0000000-0000-4000-8000-00000000000c';
const CUT = 'd0000000-0000-4000-8000-00000000000d';

const principal = (id: string, links: { succeedsId?: string; succeededById?: string } = {}) => ({
    id,
    class: 'PRINCIPAL',
    succeedsId: links.succeedsId ?? null,
    succeededById: links.succeededById ?? null
});

describe('resolveSubscriptionChain', () => {
    it('a lone subscription is its own chain', () => {
        expect(resolveSubscriptionChain({ startId: A, rows: [principal(A)] })).toEqual({
            rootId: A,
            memberIds: [A]
        });
    });

    it('follows succeeds_id back to the root while a succession is open', () => {
        // Arrange: B succeeds A (S2), not closed yet.
        const rows = [principal(A), principal(B, { succeedsId: A })];

        // Act / Assert
        expect(resolveSubscriptionChain({ startId: B, rows })).toEqual({
            rootId: A,
            memberIds: [A, B]
        });
    });

    it('follows succeeded_by_id once S18 closed the succession and cleared succeeds_id', () => {
        // Arrange: A → B → C closed (succeeds_id cleared on every successor).
        const rows = [
            principal(A, { succeededById: B }),
            principal(B, { succeededById: C }),
            principal(C)
        ];

        // Act / Assert
        expect(resolveSubscriptionChain({ startId: C, rows })).toEqual({
            rootId: A,
            memberIds: [A, B, C]
        });
    });

    it('keeps a cut successor in the chain and still resolves the root', () => {
        // Arrange: CUT was abandoned (keeps succeeds_id = A); B closed the succession.
        const rows = [
            principal(A, { succeededById: B }),
            principal(B),
            principal(CUT, { succeedsId: A })
        ];

        // Act
        const chain = resolveSubscriptionChain({ startId: B, rows });

        // Assert
        expect(chain.rootId).toBe(A);
        expect(chain.memberIds).toEqual([A, B, CUT]);
    });

    it('a COMPLEMENTO is its own chain', () => {
        const rows = [{ ...principal(C), class: 'COMPLEMENTO' }, principal(A)];
        expect(resolveSubscriptionChain({ startId: C, rows })).toEqual({
            rootId: C,
            memberIds: [C]
        });
    });

    it('ends the walk on a cycle', () => {
        const rows = [principal(A, { succeedsId: B }), principal(B, { succeedsId: A })];
        expect(resolveSubscriptionChain({ startId: A, rows }).rootId).toBe(B);
    });
});

describe('creditSequence (spec 7.5)', () => {
    const d = (iso: string) => new Date(iso);

    it('the first credit of a chain is 1', () => {
        expect(
            creditSequence({ periodStart: d('2027-01-01T03:00:00Z'), chainPeriodStarts: [] })
        ).toBe(1);
    });

    it('ranks distinct period starts, so a re-credited start keeps its rank', () => {
        const chainPeriodStarts = [
            d('2027-01-01T03:00:00Z'),
            d('2027-02-01T03:00:00Z'),
            d('2027-02-01T03:00:00Z')
        ];
        expect(creditSequence({ periodStart: d('2027-02-01T03:00:00Z'), chainPeriodStarts })).toBe(
            2
        );
    });

    it('does not count a start committed later that falls after this one', () => {
        const chainPeriodStarts = [d('2027-01-01T03:00:00Z'), d('2027-03-01T03:00:00Z')];
        expect(creditSequence({ periodStart: d('2027-01-01T03:00:00Z'), chainPeriodStarts })).toBe(
            1
        );
    });
});

describe('buildPlanRef', () => {
    it('carries list prices and the cycle months', () => {
        expect(buildPlanRef({ option: MONTHLY })).toEqual(MONTHLY_REF);
    });

    it('divides the list amount by the cycle months, rounded to the centavo', () => {
        expect(buildPlanRef({ option: { ...ANNUAL, amount: 1000001 } })).toMatchObject({
            billingCycle: 'annual',
            cycleMonths: 12,
            listAmountMinor: 1000001,
            monthlyListAmountMinor: 83333
        });
    });

    it('refuses a cycle the catalog does not know', () => {
        expect(() => buildPlanRef({ option: { ...MONTHLY, cycle: 'weekly' } })).toThrow(
            IntegrationFactUndecidedError
        );
    });
});
