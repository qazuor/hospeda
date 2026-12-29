/** HOS-3580 (AC-6.6): a declined agreement is ONE notice with its trade name, never one per line. */
import { eq, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    countOverdueForUser,
    readOwnDeclinedSignupNotices,
    readOwnDeclinedSignupsForPage
} from '../../../src/services/billing/subscription/declined-signup-notices';
import { closeServiceTestPool } from './helpers';
import {
    agreementCreatedAt,
    seedAgreementPayer,
    seedAgreementRows,
    withAgreementReads
} from './support/agreement-read-fixtures';
import { seedCoverageUser } from './support/coverage-fixtures';

const now = new Date('2026-12-21T02:30:00.000Z');
const yesterday = new Date('2026-12-20T02:30:00.000Z');
/** Outside the seven days a declined signup is shown. */
const longAgo = new Date('2026-12-01T02:30:00.000Z');
const everyVertical = Object.values(VerticalEnum);

afterAll(closeServiceTestPool);

describe('the notices of a declined agreement', () => {
    it.each([
        yesterday,
        longAgo
    ])('five lines declined on %s are one notice, on no vertical and with no checkout', async (declinedAt) => {
        await withAgreementReads(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { payerId, children } = await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus: 'OFFERED',
                payerUpdatedAt: declinedAt,
                lines: everyVertical.map((vertical) => ({ vertical, updatedAt: declinedAt }))
            });

            const page = await readOwnDeclinedSignupsForPage({ userId, now });

            expect(children).toHaveLength(5);
            // The exact shape: no vertical, no plan, no billing option to check out with.
            expect(page).toEqual({
                retry: [],
                expired: [],
                agreement: { subscriptionId: payerId, tradeName: 'Agreement reads', declinedAt }
            });
            expect(await readOwnDeclinedSignupNotices({ userId, now })).toEqual([]);
            expect(await countOverdueForUser({ userId, now })).toBe(1);
        });
    });

    it('names the last declined attempt when there were several', async () => {
        await withAgreementReads(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const { versionId, payerId } = await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus: 'OFFERED',
                payerUpdatedAt: yesterday,
                lines: [{ vertical: VerticalEnum.VENUE }]
            });
            const declinedPayer = (updatedAt: Date) =>
                seedAgreementPayer(tx, {
                    userId,
                    versionId,
                    paymentMethod: 'CARD',
                    status: 'CHARGE_DECLINED',
                    updatedAt
                });
            const older = await declinedPayer(longAgo);
            const last = await declinedPayer(yesterday);
            for (const [id, day] of [
                [older, 2],
                [last, 3]
            ] as const) {
                await tx
                    .update(subscriptions)
                    .set({
                        createdAt: new Date(agreementCreatedAt.getTime() + day * 86_400_000)
                    })
                    .where(eq(subscriptions.id, id));
            }

            const { agreement } = await readOwnDeclinedSignupsForPage({ userId, now });

            expect(new Set([payerId, older, last]).size).toBe(3);
            expect(agreement?.subscriptionId).toBe(last);
        });
    });

    it.each([
        'ENDED',
        'WITHDRAWN'
    ] as const)('an agreement already %s raises none', async (agreementStatus) => {
        await withAgreementReads(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus,
                payerUpdatedAt: yesterday,
                lines: [{ vertical: VerticalEnum.VENUE, updatedAt: yesterday }]
            });

            expect(await readOwnDeclinedSignupsForPage({ userId, now })).toEqual({
                retry: [],
                expired: [],
                agreement: null
            });
        });
    });

    it('is told to its owner only', async () => {
        await withAgreementReads(async (tx) => {
            const { userId } = await seedCoverageUser(tx);
            const other = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus: 'OFFERED',
                lines: [{ vertical: VerticalEnum.VENUE }]
            });

            const page = await readOwnDeclinedSignupsForPage({ userId: other.userId, now });

            expect(page.agreement).toBeNull();
        });
    });
});
