import { beforeEach, describe, expect, it, vi } from 'vitest';

const getDb = vi.hoisted(() => vi.fn());
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    getDb
}));

import { resolveChargesStopped } from '../../../../src/services/billing/subscription/charges-stopped';

// Which rows count is covered against the database in `charges-stopped.test.ts` (integration).
describe('P-017 resolveChargesStopped fails closed', () => {
    beforeEach(() => vi.clearAllMocks());

    it.each([
        ['no owner', { userId: null, vertical: 'accommodation' }],
        ['no vertical', { userId: 'user', vertical: null }]
    ])('answers no without reading when there is %s', async (_label, input) => {
        expect(await resolveChargesStopped(input)).toBe(false);
        expect(getDb).not.toHaveBeenCalled();
    });

    it('answers no instead of throwing when the read fails', async () => {
        getDb.mockImplementation(() => {
            throw new Error('database down');
        });
        await expect(
            resolveChargesStopped({ userId: 'user', vertical: 'accommodation' })
        ).resolves.toBe(false);
    });
});
