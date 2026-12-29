import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rows: [] as unknown[], current: vi.fn(), write: vi.fn() }));
vi.mock('@repo/db', async (importOriginal) => {
    const chain = {
        from: () => chain,
        leftJoin: () => chain,
        where: () => chain,
        limit: async () => mocks.rows
    };
    return {
        ...(await importOriginal<typeof import('@repo/db')>()),
        getDb: () => ({ select: () => chain, update: mocks.write, insert: mocks.write })
    };
});
vi.mock('../../../../src/services/billing/deadlines/billing-deadlines.service.js', () => ({
    getCurrentBillingDeadlines: mocks.current
}));
vi.mock('@repo/schemas', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/schemas')>()),
    BillingDeadlineValuesSchema: { parse: (values: unknown) => values }
}));

import { peekCycleDeadlines } from '../../../../src/services/billing/subscription/plan-change-cycle-deadlines';

const NEXT = new Date('2027-01-13T12:00:00.000Z');
const read = () => peekCycleDeadlines({ subscriptionId: '00000000-0000-4000-8000-000000000001' });

describe('peekCycleDeadlines', () => {
    beforeEach(() => mocks.current.mockResolvedValue({ values: 'CURRENT' }));

    it('reads the version frozen for the cycle, writing nothing', async () => {
        mocks.rows = [
            { nextChargeAt: NEXT, noticeChargeAt: new Date(NEXT), storedValues: 'FROZEN' }
        ];
        expect(await read()).toEqual({ values: 'FROZEN' });
        expect(mocks.write).not.toHaveBeenCalled();
    });

    it.each([
        ['the version was frozen for another cycle', new Date('2026-12-13T12:00:00.000Z'), 'OLD'],
        ['no version was frozen', null, null]
    ])('reads the current version when %s', async (_label, noticeChargeAt, storedValues) => {
        mocks.rows = [{ nextChargeAt: NEXT, noticeChargeAt, storedValues }];
        expect(await read()).toEqual({ values: 'CURRENT' });
    });
});
