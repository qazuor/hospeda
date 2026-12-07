/**
 * Token lookup (HOS-2765): the query must bind hash, receipt, revocation and expiry,
 * and the receipt read must be scoped to the token's user.
 */
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rows: [] as unknown[], where: vi.fn(), readOwn: vi.fn() }));
vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        receiptAccessTokens: {
            userId: 'userId',
            tokenHash: 'tokenHash',
            receiptId: 'receiptId',
            revokedAt: 'revokedAt',
            expiresAt: 'expiresAt'
        },
        and: (...parts: unknown[]) => ({ and: parts }),
        eq: (a: unknown, b: unknown) => ({ eq: [a, b] }),
        gt: (a: unknown, b: unknown) => ({ gt: [a, b] }),
        isNull: (a: unknown) => ({ isNull: a }),
        getDb: () => ({
            select: () => ({
                from: () => ({
                    where: (clause: unknown) => {
                        mocks.where(clause);
                        return { limit: async () => mocks.rows };
                    }
                })
            })
        })
    };
});
vi.mock('../../src/services/payment-receipt/receipt-read', () => ({
    readOwnReceipt: mocks.readOwn
}));

import { readReceiptByAccessToken } from '../../src/services/payment-receipt/receipt-token-read';

describe('readReceiptByAccessToken', () => {
    it('returns null without reading the receipt when no live token row matches', async () => {
        mocks.rows = [];
        const result = await readReceiptByAccessToken({ receiptId: 'r1', token: 't'.repeat(43) });
        expect(result).toBeNull();
        expect(mocks.readOwn).not.toHaveBeenCalled();
    });

    it('binds hash, receipt, revocation and expiry in the one query', async () => {
        mocks.rows = [];
        await readReceiptByAccessToken({ receiptId: 'r1', token: 't'.repeat(43) });
        const clause = JSON.stringify(mocks.where.mock.calls.at(-1)?.[0]);
        expect(clause).toContain('"tokenHash"');
        expect(clause).toContain('"receiptId","r1"');
        expect(clause).toContain('isNull');
        expect(clause).toContain('"gt"');
    });

    it("reads the receipt scoped to the token's user", async () => {
        mocks.rows = [{ userId: 'u1' }];
        mocks.readOwn.mockResolvedValue({ id: 'r1' });
        const result = await readReceiptByAccessToken({ receiptId: 'r1', token: 't'.repeat(43) });
        expect(result).toEqual({ id: 'r1' });
        expect(mocks.readOwn).toHaveBeenCalledWith({ receiptId: 'r1', userId: 'u1' });
    });
});
