/** AC-17.3: the preview says that private plans keep what a version removes or lowers. */
import { describe, expect, it, vi } from 'vitest';
import { buildConfirmation } from '../../../src/services/plan-catalog/plan-publication.confirmation.js';

vi.mock('../../../src/services/plan-catalog/plan-publication.reader.js', () => ({
    loadEffects: async () => ({ entitlements: [], limits: [{ key: 'photos', value: 10 }] })
}));
vi.mock('../../../src/services/plan-catalog/propagate-additions-to-private-plans.js', () => ({
    previewAdditionsToPrivatePlans: async () => ({
        affectedPlans: [],
        additions: [],
        agreementsToNotify: 0
    })
}));

/** A client whose only read is the one looking for private plans of this origin. */
const clientWith = (rows: readonly { id: string }[]) =>
    ({ select: () => ({ from: () => ({ where: () => ({ limit: async () => rows }) }) }) }) as never;

const confirm = ({ value, privatePlans }: { value: number; privatePlans: number }) =>
    buildConfirmation({
        client: clientWith(privatePlans ? [{ id: 'private' }] : []),
        context: {
            planId: 'plan',
            vertical: 'accommodation',
            role: null,
            previous: { id: 'previous' },
            content: { entitlements: [], limits: [{ key: 'photos', value }], sellable: true }
        } as never,
        prices: [],
        countAnchoredCustomers: async () => 0
    });

describe('buildConfirmation private plans that keep their values', () => {
    it('says so when something is lowered and a private plan is based on this one', async () => {
        const result = await confirm({ value: 5, privatePlans: 1 });

        expect(result.privatePlansKeepTheirValues).toBe(true);
    });

    it.each([
        ['nothing is lowered', 10, 1],
        ['no private plan is based on this one', 5, 0]
    ])('says nothing when %s', async (_name, value, privatePlans) => {
        const result = await confirm({ value, privatePlans });

        expect(result).not.toHaveProperty('privatePlansKeepTheirValues');
    });
});
