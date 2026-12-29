import { beforeEach, describe, expect, it, vi } from 'vitest';

const { isUnclaimed, readLocale } = vi.hoisted(() => ({
    isUnclaimed: vi.fn(),
    readLocale: vi.fn()
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    accountClaimModel: { isUnclaimed },
    partnerApplicationModel: { readAccountLocaleByUserId: readLocale }
}));

import { readAgreementNoticeRecipient } from '../../../../src/services/billing/agreement/agreement-notice-recipient.ts';

const CUSTOMER = '00000000-0000-4000-8000-000000000001';
const AGREEMENT = '00000000-0000-4000-8000-0000000000a1';

/** A transaction whose only query answers the given customer rows. */
function txReturning(rows: readonly unknown[]) {
    const node: Promise<readonly unknown[]> & Record<string, unknown> = Object.assign(
        Promise.resolve(rows),
        {} as Record<string, unknown>
    );
    for (const method of ['from', 'innerJoin', 'where', 'limit']) node[method] = () => node;
    return { select: () => node } as never;
}

describe('HOS-3368 readAgreementNoticeRecipient', () => {
    beforeEach(() => {
        isUnclaimed.mockReset().mockResolvedValue(false);
        readLocale.mockReset().mockResolvedValue('es');
    });

    it.each([
        ['pt', true],
        ['en', false]
    ] as const)('answers the account email, its language (%s) and unclaimed = %s', async (locale, accountUnclaimed) => {
        const tx = txReturning([{ userId: CUSTOMER, email: 'customer@example.test' }]);
        isUnclaimed.mockResolvedValue(accountUnclaimed);
        readLocale.mockResolvedValue(locale);

        const recipient = await readAgreementNoticeRecipient({ tx, agreementId: AGREEMENT });

        expect(recipient).toEqual({
            userId: CUSTOMER,
            email: 'customer@example.test',
            locale,
            accountUnclaimed
        });
        // The shared predicate, asked on the transaction that enqueues the mail.
        expect(isUnclaimed).toHaveBeenCalledWith({ userId: CUSTOMER }, tx);
        expect(readLocale).toHaveBeenCalledWith({ tx, userId: CUSTOMER });
    });

    it.each([
        ['an unknown agreement', []],
        ['a customer without email', [{ userId: CUSTOMER, email: '' }]]
    ])('answers null for %s', async (_name, rows) => {
        await expect(
            readAgreementNoticeRecipient({ tx: txReturning(rows), agreementId: AGREEMENT })
        ).resolves.toBeNull();
        expect(isUnclaimed).not.toHaveBeenCalled();
    });
});
