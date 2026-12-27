// HOS-3539: the `turns-off` writers a payer reaches, over a real agreement. They turn the payer off
// without a coverage loss (the propagation records one per child) and without an "unknown vertical"
// error; a separate subscription of the same customer keeps recording its own loss.
import { type DrizzleClient, subscriptions } from '@repo/db';
import { VerticalEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { mirrorProviderCancellationOnGrace } from '../../../src/services/billing/notice/mirror-cancelled-on-grace.js';
import { writeArrearsSuspensionInTx } from '../../../src/services/billing/subscription/arrears-suspension-write.js';
import { writeChargebackSuspension } from '../../../src/services/billing/subscription/suspend-for-chargeback-write.js';
import { closeServiceTestPool } from './helpers.js';
import { seedAgreementRows, withAgreementReads } from './support/agreement-read-fixtures.js';
import {
    seedCoveragePlanVersion,
    seedCoverageSubscription,
    seedCoverageUser
} from './support/coverage-fixtures.js';

/** 23:30 of 2026-11-30 in Argentina, already December in UTC. */
const now = new Date('2026-12-01T02:30:00.000Z');
const clock = { now: () => now };

afterAll(closeServiceTestPool);

async function lossesOf(tx: DrizzleClient, userId: string) {
    const { rows } = await tx.execute(
        sql`SELECT vertical, lost_at FROM coverage_loss WHERE user_id = ${userId} ORDER BY vertical`
    );
    return rows.map((row) => ({
        vertical: row.vertical,
        lostAt: new Date(String(row.lost_at)).toISOString()
    }));
}

async function statusOf(tx: DrizzleClient, id: string) {
    const [row] = await tx
        .select({ status: subscriptions.status })
        .from(subscriptions)
        .where(sql`${subscriptions.id} = ${id}`);
    return row?.status;
}

async function seedCustomer(
    tx: DrizzleClient,
    input: { readonly status: 'ACTIVE' | 'GRACE_PERIOD'; readonly paymentMethod: 'CARD' | 'MANUAL' }
) {
    const { userId } = await seedCoverageUser(tx);
    const agreement = await seedAgreementRows(tx, {
        userId,
        paymentMethod: input.paymentMethod,
        payerStatus: input.status,
        lines: [{ vertical: VerticalEnum.ACCOMMODATION }, { vertical: VerticalEnum.EXPERIENCE }]
    });
    const separate = await seedCoverageSubscription(tx, {
        userId,
        vertical: VerticalEnum.VENUE,
        ...(await seedCoveragePlanVersion(tx, VerticalEnum.VENUE)),
        status: 'ACTIVE'
    });
    return { userId, payerId: agreement.payerId, separateId: separate.subscriptionId };
}

describe('HOS-3539 the writers that turn a payer off record no loss for it', () => {
    it.each([
        { method: 'CARD', origin: 'ACTIVE' },
        { method: 'CARD', origin: 'GRACE_PERIOD' },
        { method: 'MANUAL', origin: 'GRACE_PERIOD' }
    ] as const)('S6 on a $method payer from $origin', async ({ method, origin }) => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const seeded = await seedCustomer(tx, { status: origin, paymentMethod: method });

            // Act
            const written = await writeArrearsSuspensionInTx({
                tx,
                subscriptionId: seeded.payerId,
                now,
                ...(origin === 'ACTIVE' ? { origin, readAt: now } : { origin })
            });

            // Assert
            expect(written.kind).toBe('SUSPENDED');
            expect(await statusOf(tx, seeded.payerId)).toBe('SUSPENDED');
            expect(await lossesOf(tx, seeded.userId)).toEqual([]);
        });
    });

    it('S6 on the separate subscription of the same customer records its loss', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const seeded = await seedCustomer(tx, { status: 'ACTIVE', paymentMethod: 'CARD' });

            // Act
            await writeArrearsSuspensionInTx({
                tx,
                subscriptionId: seeded.separateId,
                origin: 'ACTIVE',
                now,
                readAt: now
            });

            // Assert
            expect(await lossesOf(tx, seeded.userId)).toEqual([
                { vertical: 'venue', lostAt: '2026-12-01T02:30:00.000Z' }
            ]);
        });
    });

    it('a chargeback suspension of the payer records only the losses of its children', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const seeded = await seedCustomer(tx, { status: 'ACTIVE', paymentMethod: 'CARD' });

            // Act
            const written = await writeChargebackSuspension({
                subscriptionId: seeded.payerId,
                origin: 'ACTIVE',
                now,
                readAt: now,
                clock,
                orphanhood: {} as never
            });

            // Assert
            expect(written.kind).toBe('SUSPENDED');
            expect(await statusOf(tx, seeded.payerId)).toBe('SUSPENDED');
            // HOS-3564: the children stop with their payer, one loss each; the payer adds none and
            // the separate venue subscription keeps its coverage.
            const lostAt = '2026-12-01T02:30:00.000Z';
            expect(await lossesOf(tx, seeded.userId)).toEqual([
                { vertical: 'accommodation', lostAt },
                { vertical: 'experience', lostAt }
            ]);
        });
    });

    it('a provider cancellation in grace records only the losses of the children it ends', async () => {
        await withAgreementReads(async (tx) => {
            // Arrange
            const seeded = await seedCustomer(tx, {
                status: 'GRACE_PERIOD',
                paymentMethod: 'CARD'
            });

            // Act
            const result = await mirrorProviderCancellationOnGrace(
                { subscriptionId: seeded.payerId, readAt: now },
                {
                    clock,
                    successionCloser: { closeSuccession: async () => undefined } as never,
                    coverageNotices: { emitCoverageChanged: async () => undefined }
                } as never
            );

            // Assert
            expect(result.outcome).toBe('CANCELLED');
            expect(await statusOf(tx, seeded.payerId)).toBe('CANCELLED');
            // HOS-3576: the children end with their payer, one loss each; the payer adds none and
            // the separate venue subscription keeps its coverage.
            const lostAt = '2026-12-01T02:30:00.000Z';
            expect(await lossesOf(tx, seeded.userId)).toEqual([
                { vertical: 'accommodation', lostAt },
                { vertical: 'experience', lostAt }
            ]);
        });
    });
});
