/**
 * HOS-55, U10.10: a change from a common plan to one for complexes or hotels is a new checkout even
 * when it lowers a limit in the same cycle. The amount of the current plan is never touched, and
 * nothing moves until the checkout is authorized. What happens to the listings is in
 * `apps/api/test/integration/billing/common-plan-change.integration.test.ts`.
 */
import { eq, promoRedemptions, providerLinks, subscriptions } from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { PublicationStatusEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateSubscription } from '../../../src/services/billing/subscription/activate-subscription.service.js';
import { cancelPendingAttempt } from '../../../src/services/billing/subscription/cancel-pending-attempt.service.js';
import { cancelSuccessionPredecessor } from '../../../src/services/billing/subscription/cancel-succession-predecessor.service.js';
import { expireAuthorizationWindows } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { previewPlanChange } from '../../../src/services/billing/subscription/preview-plan-change.service.js';
import { providerLinkCancellationSeen } from '../../../src/services/billing/subscription/provider-link-cancellation-seen.js';
import { createSuccessionCloser } from '../../../src/services/billing/subscription/succession-closer.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { seedDowngrade } from './support/downgrade-units-fixtures.js';
import {
    retirePlanChanges,
    seedCoveredPayment,
    seedPlanChangePromo,
    seedPlanChangePublications
} from './support/plan-change-fixtures.js';
import { scheduledChangesOf, seedScheduledChange } from './support/scheduled-change-fixtures.js';
import { successionClock } from './support/succession-fixtures.js';

const LISTINGS = 'max_accommodations';
const DAY = 86_400_000;
const NEXT_CHARGE = new Date('2026-11-01T13:00:00.000Z');

/** Successions closed by a test: closing clears the link the fixtures clean up by. */
const closed: { readonly predecessorId: string; readonly successorId: string }[] = [];

afterEach(async () => {
    vi.restoreAllMocks();
    for (const { predecessorId, successorId } of closed.splice(0))
        await getServiceTestDb()
            .update(subscriptions)
            .set({ succeedsId: predecessorId })
            .where(eq(subscriptions.id, successorId));
    await retirePlanChanges();
});
afterAll(closeServiceTestPool);

type Change = Parameters<typeof seedDowngrade>[0];

/** An owner of a common plan, paid until Nov 1, and the plan with one common listing it wants. */
async function seedLateral(change: Partial<Change> = {}, published = 0) {
    const lateral = await seedDowngrade({
        listings: 1,
        targetFamily: 'COMPLEX',
        nextChargeAt: NEXT_CHARGE,
        ...change
    });
    const { seeded, target } = lateral;
    const listings = await seedPlanChangePublications({
        userId: seeded.user.id,
        statuses: Array.from({ length: published }, () => PublicationStatusEnum.PUBLISHED)
    });
    const db = getServiceTestDb();
    const readCurrent = async () => {
        const [row] = await db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, seeded.predecessor.id));
        return row;
    };
    const successors = () =>
        db
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.succeedsId, seeded.predecessor.id))
            .orderBy(subscriptions.createdAt);
    /** Everything about the current plan an unfinished checkout must leave alone. */
    const snapshot = async () => ({
        // Every request stamps the version of the renewal deadlines it read (HOS-2174).
        subscription: {
            ...(await readCurrent()),
            renewalNoticeChargeAt: null,
            renewalNoticeDeadlineVersion: null,
            updatedAt: null
        },
        provider: (
            await seeded.fake.readAuthorization({ authorizationId: seeded.started.authorizationId })
        ).snapshot,
        queue: await scheduledChangesOf(seeded.predecessor.id)
    });
    const open = async (keepSelection?: Record<string, string[]>) => {
        const result = await lateral.ask(keepSelection);
        if (result.path !== 'SUCCESSION') throw new Error(`Got ${JSON.stringify(result)}`);
        return result;
    };
    const preview = () =>
        previewPlanChange(
            {
                userId: seeded.user.id,
                subscriptionId: seeded.predecessor.id,
                billingOptionId: target.billingOptionId
            },
            seeded.ports
        );
    return { ...lateral, listings, readCurrent, successors, snapshot, open, preview };
}

type Lateral = Awaited<ReturnType<typeof seedLateral>>;

/** Authorizes the checkout and closes the old plan, as the webhook does. */
async function complete({ seeded }: Lateral, subscriptionId: string) {
    const [link] = await getServiceTestDb()
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, subscriptionId));
    await seeded.fake.approve({ authorizationId: link?.providerId ?? '' });
    const ports = {
        ...seeded.ports,
        successionCloser: createSuccessionCloser({ clock: successionClock })
    };
    expect((await activateSubscription(subscriptionId, ports)).activated).toBe(true);
    const settled = await cancelSuccessionPredecessor(
        { successorSubscriptionId: subscriptionId },
        { ...ports, cancellationSeen: providerLinkCancellationSeen }
    );
    closed.push({ predecessorId: seeded.predecessor.id, successorId: subscriptionId });
    expect(settled.outcome).toBe('CANCELLED');
}

/** The checkout nobody finished: its window ends, or the owner cancels it. */
const UNFINISHED = [
    {
        how: 'expires',
        leave: async ({ seeded }: Lateral, subscriptionId: string) => {
            await getServiceTestDb()
                .update(subscriptions)
                .set({ authorizationWindowEndsAt: new Date(successionClock.now().getTime() - 1) })
                .where(eq(subscriptions.id, subscriptionId));
            await expireAuthorizationWindows(1000, { ...seeded.ports, clock: successionClock });
        }
    },
    {
        how: 'is cancelled by the owner',
        leave: async ({ seeded }: Lateral, subscriptionId: string) => {
            await cancelPendingAttempt(
                { subscriptionId, userId: seeded.user.id },
                {
                    ...seeded.ports,
                    beforeCancelNotice: { beforeCancel: async () => 'SENT' as const }
                }
            );
        }
    }
] as const;

describe('which changes are immediate', () => {
    it.each(
        (['COMPLEX', 'HOTEL'] as const).flatMap((targetFamily) =>
            (['UP', 'DOWN'] as const).map((direction) => ({ targetFamily, direction }))
        )
    )('$direction to $targetFamily opens a checkout (AC-14.7)', async (row) => {
        const lateral = await seedLateral({ targetFamily: row.targetFamily });
        const { seeded, target, mutate } = lateral;
        seeded.verticals.setChangeDirection({
            fromPlanVersionId: seeded.planVersionId,
            toPlanVersionId: target.planVersionId,
            direction: row.direction
        });
        const before = await lateral.snapshot();

        const result = await lateral.open();

        expect(result.fromCommonPlan).toBe(true);
        expect(result.checkoutUrl).toBeTruthy();
        expect(mutate).not.toHaveBeenCalled();
        expect(await lateral.snapshot()).toEqual(before);
        expect(before.queue).toEqual([]);
    });

    it('between common plans the downgrade still waits, with one call to the provider (AC-14.15)', async () => {
        const lateral = await seedLateral({ targetFamily: 'SINGLE' });
        const authorize = vi.spyOn(lateral.seeded.fake, 'authorize');

        const result = await lateral.ask();

        expect(result).toMatchObject({ path: 'DOWNGRADE', effectiveAt: NEXT_CHARGE });
        expect(result).not.toHaveProperty('fromCommonPlan');
        expect(lateral.mutate).toHaveBeenCalledTimes(1);
        expect(authorize).not.toHaveBeenCalled();
        expect(await lateral.successors()).toEqual([]);
        expect(await lateral.preview()).not.toHaveProperty('listings');
    });

    it('between common plans another cycle says nothing new', async () => {
        const lateral = await seedLateral({ targetFamily: 'SINGLE', sourceCycle: 'annual' }, 2);

        expect(await lateral.preview()).not.toHaveProperty('fromCommonPlan');
        expect(await lateral.preview()).not.toHaveProperty('listings');
        expect(await lateral.open()).not.toHaveProperty('fromCommonPlan');
    });
});

describe('the choice of the common listing that stays (AC-14.9)', () => {
    it('offers the published ones, oldest first, and stores the chosen one', async () => {
        const lateral = await seedLateral({}, 10);

        expect(await lateral.preview()).toMatchObject({
            outcome: 'SUCCESSION',
            fromCommonPlan: true,
            listings: {
                limitKey: LISTINGS,
                targetLimit: 1,
                units: lateral.listings.map((id) => ({ id })),
                selected: []
            }
        });

        const chosen = { [LISTINGS]: [lateral.listings[4]!] };
        await lateral.open(chosen);

        expect(await lateral.successors()).toMatchObject([
            { status: 'PENDING_AUTHORIZATION', keepSelection: chosen }
        ]);
    });

    it('refuses a bad choice before any row, checkout or provider call', async () => {
        const lateral = await seedLateral({}, 3);
        const { fake } = lateral.seeded;
        const before = await lateral.snapshot();
        const calls = [
            vi.spyOn(fake, 'authorize'),
            vi.spyOn(fake, 'cancel'),
            vi.spyOn(fake, 'readAuthorization')
        ];

        for (const [selection, reason] of [
            [lateral.listings.slice(0, 2), 'OVER_LIMIT'],
            [[crypto.randomUUID()], 'NOT_FOUND']
        ] as const)
            expect(await lateral.ask({ [LISTINGS]: [...selection] })).toEqual({
                path: 'REJECTED',
                reason: 'KEEP_SELECTION_INVALID',
                details: { limitKey: LISTINGS, reason }
            });

        for (const call of calls) expect(call).not.toHaveBeenCalled();
        expect(lateral.mutate).not.toHaveBeenCalled();
        expect(await lateral.successors()).toEqual([]);
        expect(await lateral.snapshot()).toEqual(before);
    });

    it('asked again after the provider refused it, an empty choice clears the first one', async () => {
        const lateral = await seedLateral({}, 3);
        vi.spyOn(lateral.seeded.fake, 'authorize').mockRejectedValueOnce(
            new PaymentProviderError({
                code: 'REJECTED',
                capability: 'authorize',
                message: 'payer_email is required'
            })
        );
        await expect(lateral.ask({ [LISTINGS]: [lateral.listings[2]!] })).rejects.toMatchObject({
            code: 'REJECTED'
        });

        await lateral.open({});

        const successors = await lateral.successors();
        expect(successors).toHaveLength(1);
        expect(successors[0]?.keepSelection).toBeNull();
    });
});

describe('a checkout nobody finishes (AC-14.10, AC-14.11)', () => {
    it.each(UNFINISHED)('that $how leaves everything as it was', async ({ leave }) => {
        const lateral = await seedLateral({}, 3);
        const before = await lateral.snapshot();
        const { subscriptionId } = await lateral.open({ [LISTINGS]: [lateral.listings[2]!] });

        await leave(lateral, subscriptionId);

        expect((await lateral.successors())[0]?.status).toBe('ABANDONED');
        expect(await lateral.snapshot()).toEqual(before);
        expect(lateral.mutate).not.toHaveBeenCalled();
        // The discarded choice does not come back, neither on screen nor in the next checkout.
        expect(await lateral.preview()).toMatchObject({ listings: { selected: [] } });
        const again = await lateral.open();
        const next = (await lateral.successors()).find(({ id }) => id === again.subscriptionId);
        expect(next?.keepSelection).toBeNull();
    });

    it.each(UNFINISHED)('that $how keeps the scheduled downgrade on its date', async (row) => {
        const lateral = await seedLateral();
        await seedScheduledChange({
            subscriptionId: lateral.seeded.predecessor.id,
            effectiveAt: NEXT_CHARGE
        });
        const before = await lateral.snapshot();
        expect(before.queue).toHaveLength(1);

        const { subscriptionId } = await lateral.open();
        expect(await lateral.snapshot()).toEqual(before);
        await row.leave(lateral, subscriptionId);

        expect(await lateral.snapshot()).toEqual(before);
    });

    it('once authorized, the scheduled downgrade is dropped', async () => {
        const lateral = await seedLateral();
        await seedScheduledChange({
            subscriptionId: lateral.seeded.predecessor.id,
            effectiveAt: NEXT_CHARGE
        });
        const { subscriptionId } = await lateral.open();

        await complete(lateral, subscriptionId);

        expect(await scheduledChangesOf(lateral.seeded.predecessor.id)).toEqual([]);
        expect(await lateral.readCurrent()).toMatchObject({ status: 'CANCELLED' });
        expect(lateral.mutate).not.toHaveBeenCalled();
    });
});

describe('the days in favor (AC-14.7, AC-14.12)', () => {
    it.each([
        // 250000 * 21/31 unused, at 500000/31 a day: ceil(10.5).
        { sourceCycle: 'monthly', paidMinor: 250_000, creditDays: 11 },
        // 12000000 * 355/365 unused, at 500000/31 a day: ceil(723.6).
        { sourceCycle: 'annual', paidMinor: 12_000_000, creditDays: 724 }
    ] as const)('from a $sourceCycle plan: the answer is what the provider is asked', async (row) => {
        const lateral = await seedLateral({
            sourceCycle: row.sourceCycle,
            nextChargeAt:
                row.sourceCycle === 'annual' ? new Date('2027-10-01T13:00:00.000Z') : NEXT_CHARGE
        });
        await seedCoveredPayment({
            subscriptionId: lateral.seeded.predecessor.id,
            amountMinor: row.paidMinor
        });
        const authorize = vi.spyOn(lateral.seeded.fake, 'authorize');

        const result = await lateral.open();

        expect(result.creditDays).toBe(row.creditDays);
        const [successor] = await lateral.successors();
        expect(successor?.firstChargeAt).toEqual(result.firstChargeAt);
        expect(authorize).toHaveBeenCalledTimes(1);
        const [asked] = authorize.mock.calls[0] ?? [];
        expect(new Date(asked?.firstChargeAt ?? 0)).toEqual(result.firstChargeAt);
        expect(asked?.amount.amountMinor).toBe(lateral.target.amountMinor);
        expect(asked).not.toHaveProperty('freePeriodDays');
        expect(
            Math.round((result.firstChargeAt.getTime() - successionClock.now().getTime()) / DAY)
        ).toBe(row.creditDays);
    });
});

describe('when the change is not offered (AC-14.13)', () => {
    it('in grace', async () => {
        const lateral = await seedLateral({ status: 'GRACE_PERIOD' });

        expect(await lateral.ask()).toEqual({ path: 'REJECTED', reason: 'GRACE_PERIOD' });
        expect(await lateral.successors()).toEqual([]);
    });

    it('too close to the next charge, and nothing is queued instead', async () => {
        const nextChargeAt = new Date(successionClock.now().getTime() + 3_600_000);
        const lateral = await seedLateral({ nextChargeAt });
        await seedCoveredPayment({
            subscriptionId: lateral.seeded.predecessor.id,
            amountMinor: 250_000
        });
        const authorize = vi.spyOn(lateral.seeded.fake, 'authorize');

        expect(await lateral.ask()).toEqual({
            path: 'REJECTED',
            reason: 'CHANGE_WINDOW_TOO_SHORT',
            availableFrom: nextChargeAt
        });
        expect(await lateral.preview()).toEqual({
            outcome: 'UNAVAILABLE',
            fromCommonPlan: true,
            availableFrom: nextChargeAt
        });
        expect(await lateral.successors()).toEqual([]);
        expect(await scheduledChangesOf(lateral.seeded.predecessor.id)).toEqual([]);
        expect(authorize).not.toHaveBeenCalled();
        expect(lateral.mutate).not.toHaveBeenCalled();
    });
});

it('the promotion stays with the old plan, and the new one is at its list price (AC-14.14)', async () => {
    const lateral = await seedLateral();
    const promo = await seedPlanChangePromo({
        subscriptionId: lateral.seeded.predecessor.id,
        userId: lateral.seeded.user.id
    });
    const authorize = vi.spyOn(lateral.seeded.fake, 'authorize');

    const { subscriptionId } = await lateral.open();
    await complete(lateral, subscriptionId);

    expect(authorize.mock.calls[0]?.[0].amount.amountMinor).toBe(lateral.target.amountMinor);
    const redemptions = await getServiceTestDb()
        .select()
        .from(promoRedemptions)
        .where(eq(promoRedemptions.userId, lateral.seeded.user.id));
    expect(redemptions).toMatchObject([
        { id: promo.id, subscriptionId: lateral.seeded.predecessor.id }
    ]);
});
