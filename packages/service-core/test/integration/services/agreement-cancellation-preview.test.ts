import {
    coveredPeriods,
    type DrizzleClient,
    eq,
    setDb,
    subscriptionPauses,
    subscriptions
} from '@repo/db';
import { SubscriptionCancellationPreviewResponseSchema } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { cancelPausedSubscription } from '../../../src/services/billing/subscription/cancel-paused-subscription.service.ts';
import { resolvePausedCancellationEnd } from '../../../src/services/billing/subscription/cancel-paused-subscription-support.ts';
import { previewSubscriptionCancellation } from '../../../src/services/billing/subscription/cancellation-preview.ts';
import { agreementFixtureNow as now, seedAgreement } from './agreement-fixtures.ts';
import { closeServiceTestPool, getServiceTestDb, withServiceTestTransaction } from './helpers.ts';
import {
    orphanPorts,
    seedComplementCharge,
    seedOrphanInstance,
    seedPrincipal
} from './support/addon-orphan-fixtures.ts';

afterAll(closeServiceTestPool);

const owner = (id: string) => ({ id, roles: [], permissions: [] });

/** Runs a rolled-back test whose services open their own transaction inside the test's one. */
async function withServiceDb(run: (tx: DrizzleClient) => Promise<void>): Promise<void> {
    const db = getServiceTestDb();
    await withServiceTestTransaction(async (tx) => {
        setDb(tx);
        try {
            await run(tx);
        } finally {
            setDb(db);
        }
    });
}

const preview = (tx: DrizzleClient, input: { userId: string; subscriptionId: string }) =>
    previewSubscriptionCancellation(
        { actor: owner(input.userId), subscriptionId: input.subscriptionId },
        { clock: { now: () => now }, complements: orphanPorts(tx).ports }
    );

describe('cancellation preview of an agreement payer (HOS-3568, AC-7.1, AC-7.9)', () => {
    it.each([
        { cycle: 'monthly', start: '2026-12-10T15:00:00Z', end: '2027-01-10T15:00:00.000Z' },
        { cycle: 'annual', start: '2026-12-10T15:00:00Z', end: '2027-12-10T15:00:00.000Z' },
        // 02:00Z is 23:00 of Jan 30 in Argentina: the month is clamped without moving that hour.
        { cycle: 'monthly', start: '2027-01-31T02:00:00Z', end: '2027-02-28T02:00:00.000Z' }
    ] as const)('ends a $cycle agreement paid from $start at $end', async ({
        cycle,
        start,
        end
    }) => {
        await withServiceDb(async (tx) => {
            const f = await seedAgreement({ tx, cycle });
            const periodStart = new Date(start);
            const older = new Date(periodStart.getTime() - 40 * 86_400_000);
            const charge = (coveredPeriodStart: Date) =>
                seedComplementCharge(tx, { subscriptionId: f.payerId, coveredPeriodStart });
            // The latest period decides, whatever the order they were credited in.
            await charge(periodStart);
            await charge(older);
            // A refunded, later period is released and no longer counts.
            const released = new Date(periodStart.getTime() + 5 * 86_400_000);
            await charge(released);
            await tx
                .update(coveredPeriods)
                .set({ releasedAt: now })
                .where(eq(coveredPeriods.periodStart, released));
            const result = await preview(tx, { userId: f.userId, subscriptionId: f.payerId });
            expect(result).toEqual({
                subscriptionId: f.payerId,
                vertical: null,
                agreementId: f.agreementId,
                paymentMethod: 'CARD',
                origin: 'ACTIVE',
                serviceEndsAt: end,
                addons: []
            });
            expect(SubscriptionCancellationPreviewResponseSchema.parse(result)).toEqual(result);
        });
    });

    it.each([
        'CARD',
        'MANUAL'
    ] as const)('ends a %s agreement now without a credited period', async (paymentMethod) => {
        await withServiceDb(async (tx) => {
            const f = await seedAgreement({ tx, paymentMethod });
            const result = await preview(tx, { userId: f.userId, subscriptionId: f.payerId });
            expect(result).toMatchObject({
                paymentMethod,
                origin: 'ACTIVE',
                serviceEndsAt: now.toISOString()
            });
        });
    });

    it('ends now in grace and suspended, and keeps the date already scheduled', async () => {
        await withServiceDb(async (tx) => {
            const grace = await seedAgreement({ tx, state: 'GRACE' });
            const suspended = await seedAgreement({ tx, state: 'SUSPENDED' });
            const scheduled = await seedAgreement({ tx, state: 'CANCEL_SCHEDULED' });
            const read = (f: typeof grace) =>
                preview(tx, { userId: f.userId, subscriptionId: f.payerId });
            // A credited period never postpones a direct cancellation (S49 is immediate).
            await seedComplementCharge(tx, {
                subscriptionId: suspended.payerId,
                coveredPeriodStart: now
            });
            const inGrace = await read(grace);
            expect(inGrace).toMatchObject({ origin: 'GRACE_PERIOD', vertical: null });
            expect(inGrace).not.toHaveProperty('serviceEndsAt');
            const inSuspension = await read(suspended);
            expect(inSuspension).toMatchObject({ origin: 'SUSPENDED', vertical: null });
            expect(inSuspension).not.toHaveProperty('serviceEndsAt');
            expect(await read(scheduled)).toMatchObject({
                origin: 'CANCEL_SCHEDULED',
                serviceEndsAt: new Date(now.getTime() + 86_400_000).toISOString()
            });
        });
    });

    it('lists no add-on of another subscription of the customer, which still previews its own', async () => {
        await withServiceDb(async (tx) => {
            const f = await seedAgreement({ tx });
            const other = await seedPrincipal(tx, {
                userId: f.userId,
                vertical: 'accommodation',
                status: 'SUSPENDED'
            });
            const { instanceId } = await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['accommodation'],
                status: 'ACTIVE',
                targetId: other.subscriptionId
            });
            await seedOrphanInstance(tx, {
                ownerId: f.userId,
                scopeType: 'VERTICAL_SUBSCRIPTION',
                compatibleVerticals: ['venue'],
                status: 'ACTIVE',
                targetId: f.payerId
            });
            const payer = await preview(tx, { userId: f.userId, subscriptionId: f.payerId });
            expect(payer.addons).toEqual([]);
            const ordinary = await preview(tx, {
                userId: f.userId,
                subscriptionId: other.subscriptionId
            });
            expect(ordinary.vertical).toBe('accommodation');
            expect(ordinary).not.toHaveProperty('agreementId');
            expect(ordinary.addons.map((addon) => addon.addonInstanceId)).toEqual([instanceId]);
        });
    });

    it('sends a child to its payer, and tells a stranger nothing', async () => {
        await withServiceDb(async (tx) => {
            const f = await seedAgreement({ tx });
            const [childId] = f.childIds;
            if (!childId) throw new Error('Missing child');
            await expect(
                preview(tx, { userId: f.userId, subscriptionId: childId })
            ).rejects.toMatchObject({
                reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
                details: { payerSubscriptionId: f.payerId }
            });
            for (const subscriptionId of [childId, f.payerId])
                await expect(
                    preview(tx, { userId: crypto.randomUUID(), subscriptionId })
                ).rejects.toMatchObject({ reason: 'SUBSCRIPTION_NOT_FOUND' });
        });
    });

    it('refuses a paused payer in the preview, in the act and in their shared date', async () => {
        await withServiceDb(async (tx) => {
            const f = await seedAgreement({ tx });
            const [payer] = await tx
                .update(subscriptions)
                .set({ status: 'PAUSED' })
                .where(eq(subscriptions.id, f.payerId))
                .returning();
            if (!payer) throw new Error('Missing payer');
            await tx
                .insert(subscriptionPauses)
                .values({ subscriptionId: f.payerId, reason: 'CUSTOMER_REQUEST', startsAt: now });
            const refused = { reason: 'CANCELLATION_STATE_NOT_ALLOWED' };
            await expect(
                preview(tx, { userId: f.userId, subscriptionId: f.payerId })
            ).rejects.toMatchObject(refused);
            await expect(
                resolvePausedCancellationEnd({ tx, subscription: payer, now })
            ).rejects.toMatchObject(refused);
            await expect(
                cancelPausedSubscription({ actor: owner(f.userId), subscriptionId: f.payerId }, {
                    clock: { now: () => now }
                } as never)
            ).rejects.toMatchObject({ reason: 'CANCELLATION_NOT_PRINCIPAL' });
        });
    });
});
