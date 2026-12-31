import { randomUUID } from 'node:crypto';
import {
    courtesyGrants,
    eq,
    getDb,
    idempotencyKeys,
    promoCodes,
    promoRedemptions,
    providerLinks,
    subscriptionPauses,
    subscriptions
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    NOW,
    retireSelfCancelRows,
    routeClock,
    routeFake,
    seedSelfState
} from './self-cancel-fixtures';

const clock = routeClock();
const fake = routeFake(clock);
let app: ReturnType<typeof initApp>;
const cleanup: Array<() => Promise<void>> = [];
async function listed(id: string, ownerId: string) {
    const response = await app.request('/api/v1/protected/billing-subscription/', {
        headers: actorHeaders({
            id: ownerId,
            role: 'USER',
            permissions: [PermissionEnum.BILLING_VIEW_OWN]
        })
    });
    expect(response.status).toBe(200);
    const body = await response.json();
    const row = body.data.subscriptions.find((item: { id: string }) => item.id === id);
    if (!row) throw new Error('Expected own subscription');
    return row;
}
beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock, paymentProvider: fake });
});
beforeEach(() => clock.set(NOW));
afterEach(async () => {
    for (const task of cleanup.splice(0).reverse()) await task();
    await retireSelfCancelRows();
});
afterAll(async () => {
    await retireSelfCancelRows();
    await testDb.teardown();
});

describe('TEST:B8b:25 Mi Suscripción pause, promo and succession reads', () => {
    it.each([
        ['CUSTOMER_REQUEST', {}],
        // HOS-4115: a free plan also says from when it can be changed, at its next charge.
        ['COURTESY', { planChangeFrom: '2026-11-15T12:00:00.000Z' }]
    ] as const)('lists PAUSED by %s with its open pause and no invented next charge', async (reason, extra) => {
        const seeded = await seedSelfState('PAUSED');
        const expectedEndAt = new Date('2026-11-14T12:00:00.000Z');
        const [pause] = await getDb()
            .insert(subscriptionPauses)
            .values({
                subscriptionId: seeded.subscriptionId,
                reason,
                startsAt: NOW,
                expectedEndAt,
                requestedMonths: 1
            })
            .returning({ id: subscriptionPauses.id });
        if (!pause) throw new Error('Expected pause');
        cleanup.push(async () => {
            await getDb().delete(subscriptionPauses).where(eq(subscriptionPauses.id, pause.id));
            await getDb()
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, seeded.subscriptionId));
        });
        const row = await listed(seeded.subscriptionId, seeded.ownerId);
        expect(row).toMatchObject({
            status: 'PAUSED',
            nextCharge: null
        });
        expect(row.pause).toEqual({
            reason,
            expectedEndAt: expectedEndAt.toISOString(),
            ...extra
        });
    });

    it('marks a live redeemed discount for its owner', async () => {
        const seeded = await seedSelfState('ACTIVE');
        const [code] = await getDb()
            .insert(promoCodes)
            .values({
                code: `HOS1580-${crypto.randomUUID()}`,
                effectKind: 'DISCOUNT',
                discountKind: 'PERCENTAGE',
                value: 20,
                allVerticals: true,
                verticals: null,
                stackable: false,
                usableWithAnotherActive: false,
                durationKind: 'N_CHARGES',
                durationCharges: 3
            })
            .returning({ id: promoCodes.id });
        if (!code) throw new Error('Expected promo code');
        const [redemption] = await getDb()
            .insert(promoRedemptions)
            .values({
                promoCodeId: code.id,
                userId: seeded.ownerId,
                subscriptionId: seeded.subscriptionId,
                redeemedAt: new Date(NOW.getTime() - 86400000),
                remainingCharges: 3
            })
            .returning({ id: promoRedemptions.id });
        if (!redemption) throw new Error('Expected promo redemption');
        cleanup.push(async () => {
            await getDb().delete(promoRedemptions).where(eq(promoRedemptions.id, redemption.id));
            await getDb().delete(promoCodes).where(eq(promoCodes.id, code.id));
            await getDb()
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, seeded.subscriptionId));
        });
        expect((await listed(seeded.subscriptionId, seeded.ownerId)).promo).toEqual({
            endsAt: null
        });
    });

    it('reads current courtesy months from the stored grant and returns zero when absent', async () => {
        const seeded = await seedSelfState('ACTIVE');
        expect((await listed(seeded.subscriptionId, seeded.ownerId)).liveCourtesyMonths).toBe(0);
        const [grant] = await getDb()
            .insert(courtesyGrants)
            .values({
                beneficiaryUserId: seeded.ownerId,
                grantedBy: seeded.ownerId,
                subscriptionId: seeded.subscriptionId,
                months: 3,
                startsAt: NOW,
                endsAt: new Date('2027-01-05T12:00:00.000Z'),
                reason: 'HOS-1580 live courtesy route read'
            })
            .returning({ id: courtesyGrants.id });
        if (!grant) throw new Error('Expected grant');
        cleanup.push(async () => {
            await getDb().delete(courtesyGrants).where(eq(courtesyGrants.id, grant.id));
            await getDb()
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, seeded.subscriptionId));
        });
        expect((await listed(seeded.subscriptionId, seeded.ownerId)).liveCourtesyMonths).toBe(3);
    });

    it('marks an open successor checkout on the predecessor only', async () => {
        const seeded = await seedSelfState('ACTIVE');
        const [origin] = await getDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, seeded.subscriptionId));
        if (!origin) throw new Error('Expected predecessor');
        const checkoutDeadline = new Date('2026-11-10T12:00:00.000Z');
        const [successor] = await getDb()
            .insert(subscriptions)
            .values({
                userId: seeded.ownerId,
                vertical: origin.vertical,
                planVersionId: origin.planVersionId,
                billingOptionId: origin.billingOptionId,
                paymentMethod: 'CARD',
                class: 'PRINCIPAL',
                status: 'PENDING_AUTHORIZATION',
                succeedsId: origin.id,
                authorizationWindowDeadlineVersion: 1,
                authorizationWindowEndsAt: checkoutDeadline
            })
            .returning({ id: subscriptions.id });
        if (!successor) throw new Error('Expected successor');
        // HOS-2351: an open succession has no predecessor pointer; it is read from succeeds_id.
        cleanup.push(async () => {
            await getDb()
                .update(subscriptions)
                .set({ status: 'CANCELLED' })
                .where(eq(subscriptions.id, origin.id));
            await getDb().delete(subscriptions).where(eq(subscriptions.id, successor.id));
        });
        expect((await listed(origin.id, seeded.ownerId)).succession).toEqual({
            checkoutOpen: true,
            checkoutDeadline: checkoutDeadline.toISOString(),
            successorId: successor.id,
            checkoutUrl: null,
            target: expect.objectContaining({ currency: 'ARS', cycle: expect.any(String) })
        });
        // HOS-2344: an applied creation key and its provider link make the checkout resumable.
        const checkoutUrl =
            'https://www.mercadopago.com.ar/subscriptions/checkout?preapproval_id=p-2344';
        await getDb()
            .insert(providerLinks)
            .values({
                subscriptionId: successor.id,
                provider: 'MERCADO_PAGO',
                providerId: `p-2344-${successor.id}`
            });
        await getDb()
            .insert(idempotencyKeys)
            .values({
                key: randomUUID(),
                operation: 'PREAPPROVAL_CREATE',
                subjectId: successor.id,
                completedAt: NOW,
                result: { applied: true, authorizationId: `p-2344-${successor.id}`, checkoutUrl }
            });
        cleanup.push(async () => {
            await getDb()
                .delete(idempotencyKeys)
                .where(eq(idempotencyKeys.subjectId, successor.id));
            await getDb()
                .delete(providerLinks)
                .where(eq(providerLinks.subscriptionId, successor.id));
        });
        expect((await listed(origin.id, seeded.ownerId)).succession).toMatchObject({
            successorId: successor.id,
            checkoutUrl
        });
        await getDb()
            .update(subscriptions)
            .set({ authorizationWindowEndsAt: null, authorizationWindowDeadlineVersion: null })
            .where(eq(subscriptions.id, successor.id));
        expect((await listed(origin.id, seeded.ownerId)).succession).toEqual({
            checkoutOpen: true,
            checkoutDeadline: null,
            successorId: successor.id,
            checkoutUrl,
            target: expect.objectContaining({ currency: 'ARS', cycle: expect.any(String) })
        });
        await getDb()
            .update(subscriptions)
            .set({ status: 'ABANDONED' })
            .where(eq(subscriptions.id, successor.id));
        expect((await listed(origin.id, seeded.ownerId)).succession).toBeNull();
    });
});
