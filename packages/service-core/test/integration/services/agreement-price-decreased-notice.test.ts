// HOS-3376 (A4.3): one mail per price decrease of an agreement, to the account of its customer.
import { and, emailOutbox, eq, users } from '@repo/db';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { enqueueAgreementPriceDecreasedNotice } from '../../../src/services/billing/agreement/agreement-price-decreased-notice.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    linkedAgreement,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';
import { seedDecrease } from './support/agreement-version-fixtures.js';

afterEach(retireAgreements);
afterAll(closeServiceTestPool);

const template = 'billing.agreement-price-decreased';

/** An agreement of three lines whose price has just gone down. */
async function decreased() {
    const f = await linkedAgreement({ lines: threeLines, amountMinor: 9_000 });
    const versionId = await seedDecrease({
        agreement: f,
        amountMinor: 6_000,
        status: 'ACTIVE',
        createdAt: f.clock.now()
    });
    const enqueue = (extra: { readonly versionId?: string; readonly fromChargeAt?: null } = {}) =>
        getServiceTestDb().transaction((tx) =>
            enqueueAgreementPriceDecreasedNotice({
                tx,
                agreementId: f.agreementId,
                versionId,
                oldAmountMinor: 9_000,
                newAmountMinor: 6_000,
                // 23:30 of January 31 in Argentina, already February 1 in UTC.
                fromChargeAt: new Date('2027-02-01T02:30:00.000Z'),
                ...extra
            })
        );
    const mails = () =>
        getServiceTestDb()
            .select()
            .from(emailOutbox)
            .where(
                and(eq(emailOutbox.recipientUserId, f.userId), eq(emailOutbox.template, template))
            );
    return { f, versionId, enqueue, mails };
}

describe('AC-8.1 the price decrease mail', () => {
    it('is written once per version, however many acts promote it', async () => {
        // Arrange
        const { f, enqueue, mails } = await decreased();

        // Act
        const results = [await enqueue(), await enqueue()];

        // Assert
        expect(results).toEqual([{ enqueued: true }, { enqueued: false }]);
        const rows = await mails();
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({ recipientEmail: `${f.userId}@example.test` });
        expect(rows[0]?.payload).toEqual({
            agreementId: f.agreementId,
            locale: 'es',
            agreement: {
                tradeName: 'Integration agreement',
                lines: ['accommodation', 'partner', 'venue'].map((vertical) => ({
                    vertical,
                    planName: 'Private plan'
                }))
            },
            accountUnclaimed: false,
            oldAmountMinor: 9_000,
            newAmountMinor: 6_000,
            fromChargeOn: '2027-01-31'
        });
    });

    it('a second decrease of the same agreement is another mail', async () => {
        const { f, versionId, enqueue, mails } = await decreased();
        await enqueue();
        const next = await seedDecrease({
            agreement: f,
            amountMinor: 5_000,
            status: 'ACTIVE',
            createdAt: f.clock.now(),
            replaces: versionId,
            versionNumber: 3
        });
        expect(await enqueue({ versionId: next })).toEqual({ enqueued: true });
        expect(await mails()).toHaveLength(2);
    });

    it('carries no date when the next charge is not known', async () => {
        const { enqueue, mails } = await decreased();
        await enqueue({ fromChargeAt: null });
        expect((await mails())[0]?.payload).toMatchObject({ fromChargeOn: null });
    });

    it('says the account is unclaimed, and speaks its language', async () => {
        // Arrange
        const { f, enqueue, mails } = await decreased();
        await markUnclaimedInEnglish(f.userId);

        // Act
        await enqueue();

        // Assert
        expect((await mails())[0]?.payload).toMatchObject({ accountUnclaimed: true, locale: 'en' });
    });

    it('refuses a version of another agreement', async () => {
        const [mine, other] = [await decreased(), await decreased()];
        await expect(mine.enqueue({ versionId: other.versionId })).rejects.toThrow(
            'does not belong to the agreement'
        );
        expect(await mine.mails()).toEqual([]);
    });
});

/** The customer staff created and who never activated the account. */
async function markUnclaimedInEnglish(userId: string) {
    await getServiceTestDb()
        .update(users)
        .set({ provisionedAt: new Date(), settings: { language: 'en' } as never })
        .where(eq(users.id, userId));
}
