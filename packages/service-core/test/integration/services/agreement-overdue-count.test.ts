// HOS-3409 (AC-3.21, AC-12.53): an agreement is one overdue payment at most, never one per line, and
// a MANUAL one is none here (its open installment has its own pending item, D42).
import { type DrizzleClient, eq, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import {
    countOverdueForUser,
    readOwnDeclinedSignupsForPage
} from '../../../src/services/billing/subscription/declined-signup-notices.js';
import { closeServiceTestPool } from './helpers.js';
import {
    seedAgreementPayer,
    seedAgreementRows,
    withAgreementReads
} from './support/agreement-read-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';

/** 23:30 of 2026-12-20 in Argentina, already the 21st in UTC. */
const now = new Date('2026-12-21T02:30:00.000Z');
const yesterday = new Date('2026-12-20T02:30:00.000Z');
/** Outside the seven days a declined signup is shown. */
const longAgo = new Date('2026-12-01T02:30:00.000Z');
const everyVertical = Object.values(VerticalEnum).map((vertical) => ({ vertical }));

afterAll(closeServiceTestPool);

async function seedSeparate(
    tx: DrizzleClient,
    input: {
        readonly userId: string;
        readonly vertical: VerticalEnum;
        readonly status: string;
        readonly paymentMethod?: 'CARD' | 'MANUAL';
    }
): Promise<string> {
    // An active row of CARD moved to the state under test.
    const { subscriptionId } = await seedCoverageSubscription(tx, {
        ...input,
        ...(await seedCoveragePlanVersion(tx, input.vertical)),
        status: 'ACTIVE'
    });
    await tx
        .update(subscriptions)
        .set({
            status: input.status,
            paymentMethod: input.paymentMethod ?? 'CARD',
            ...(input.status === 'GRACE_PERIOD'
                ? { graceStartedAt: yesterday, graceEndsAt: now }
                : {}),
            updatedAt: yesterday
        })
        .where(eq(subscriptions.id, subscriptionId));
    return subscriptionId;
}

const overdue = (userId: string) => countOverdueForUser({ userId, now });

describe('HOS-3409 grace periods', () => {
    it.each([
        { paymentMethod: 'CARD', expected: 1 },
        { paymentMethod: 'MANUAL', expected: 0 }
    ] as const)('a $paymentMethod agreement of five lines in grace counts $expected', async (row) => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const { children } = await seedAgreementRows(tx, {
                userId,
                paymentMethod: row.paymentMethod,
                payerStatus: 'GRACE_PERIOD',
                lines: everyVertical
            });

            // Act & Assert
            expect(children).toHaveLength(5);
            expect(await overdue(userId)).toBe(row.expected);
        });
    });

    it.each([
        { agreement: 'CARD', separate: 'CARD', expected: 2 },
        { agreement: 'MANUAL', separate: 'CARD', expected: 1 },
        { agreement: 'MANUAL', separate: 'MANUAL', expected: 1 }
    ] as const)('a $agreement agreement plus a separate $separate subscription, both in grace: $expected', async (row) => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                paymentMethod: row.agreement,
                payerStatus: 'GRACE_PERIOD',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }]
            });
            await seedSeparate(tx, {
                userId,
                vertical: VerticalEnum.VENUE,
                status: 'GRACE_PERIOD',
                paymentMethod: row.separate
            });

            // Act & Assert
            expect(await overdue(userId)).toBe(row.expected);
        });
    });
});

describe('HOS-3409 declined first charges', () => {
    it('declined children raise no notice on any surface; their ended agreement counts nothing', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus: 'ENDED',
                payerUpdatedAt: yesterday,
                lines: [
                    { vertical: VerticalEnum.ACCOMMODATION, updatedAt: yesterday },
                    { vertical: VerticalEnum.VENUE, updatedAt: longAgo }
                ]
            });

            // Act & Assert
            expect(await readOwnDeclinedSignupsForPage({ userId, now })).toEqual({
                retry: [],
                expired: [],
                agreement: null
            });
            expect(await overdue(userId)).toBe(0);
        });
    });

    it.each([
        { agreementStatus: 'OFFERED', updatedAt: yesterday, expected: 1 },
        { agreementStatus: 'OFFERED', updatedAt: longAgo, expected: 1 },
        { agreementStatus: 'ENDED', updatedAt: yesterday, expected: 0 },
        { agreementStatus: 'WITHDRAWN', updatedAt: yesterday, expected: 0 }
    ] as const)('a declined payer whose agreement is $agreementStatus (declined $updatedAt) counts $expected', async ({
        agreementStatus,
        updatedAt,
        expected
    }) => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus,
                payerUpdatedAt: updatedAt,
                lines: [{ vertical: VerticalEnum.ACCOMMODATION, updatedAt }]
            });

            // Act & Assert
            expect(await overdue(userId)).toBe(expected);
        });
    });

    it('two declined attempts at the same offered agreement count once, for its owner only', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            const other = await seedCoverageUser(tx);
            const { versionId } = await seedAgreementRows(tx, {
                userId,
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus: 'OFFERED',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }, { vertical: VerticalEnum.VENUE }]
            });
            await seedAgreementPayer(tx, {
                userId,
                versionId,
                paymentMethod: 'CARD',
                status: 'CHARGE_DECLINED'
            });

            // Act & Assert
            expect(await overdue(userId)).toBe(1);
            expect(await overdue(other.userId)).toBe(0);
        });
    });

    it('a MANUAL payer never counts, not even declined with its agreement offered', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                paymentMethod: 'MANUAL',
                payerStatus: 'CHARGE_DECLINED',
                agreementStatus: 'OFFERED',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }]
            });

            // Act & Assert
            expect(await overdue(userId)).toBe(0);
        });
    });

    it('an offered agreement that was only abandoned counts nothing', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'ABANDONED',
                agreementStatus: 'OFFERED',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }]
            });

            // Act & Assert
            expect(await overdue(userId)).toBe(0);
        });
    });

    it('a separate declined signup keeps its notice next to an agreement in another vertical', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.ACCOMMODATION }]
            });
            const declinedId = await seedSeparate(tx, {
                userId,
                vertical: VerticalEnum.VENUE,
                status: 'CHARGE_DECLINED'
            });

            // Act
            const { retry } = await readOwnDeclinedSignupsForPage({ userId, now });

            // Assert
            expect(retry.map(({ subscriptionId }) => subscriptionId)).toEqual([declinedId]);
            expect(await overdue(userId)).toBe(1);
        });
    });

    it('a live child keeps silencing an older declined signup of its own vertical', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const { userId } = await seedCoverageUser(tx);
            await seedSeparate(tx, {
                userId,
                vertical: VerticalEnum.VENUE,
                status: 'CHARGE_DECLINED'
            });
            const before = await overdue(userId);
            await seedAgreementRows(tx, {
                userId,
                payerStatus: 'ACTIVE',
                lines: [{ vertical: VerticalEnum.VENUE }]
            });

            // Act & Assert
            expect(before).toBe(1);
            expect(await overdue(userId)).toBe(0);
        });
    });
});
