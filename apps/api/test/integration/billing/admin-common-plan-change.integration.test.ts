/**
 * The administrative plan change from a common plan to one for complexes or hotels (HOS-55,
 * U10.10b): when each option applies, what it leaves over and what is stored for the successor.
 */
import {
    coveredPeriods,
    eq,
    getDb,
    payments,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import {
    AdminSubscriptionPlanChangeOptionsResponseSchema,
    LimitKeyEnum,
    PermissionEnum,
    SubscriptionPlanChangePreviewResponseSchema
} from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { actorHeaders } from '../billing-subscription/revocation-route-fixtures';
import { commonListings, seedUnits } from '../listing-publication/unit-publication.helpers';
import {
    clock,
    DAY,
    ownerWithCrossing,
    providerRequests,
    request,
    setUpCrossings
} from './succession-crossing.helpers';
import { seedPlan } from './unit-downgrade.helpers';

const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;
const TARGET = { [LISTINGS]: 1, [COMPLEX]: 2 };

setUpCrossings(() => undefined);

/** An owner of three common listings and the administrator acting on the subscription. */
async function seed({ lateral = true } = {}) {
    const owner = await ownerWithCrossing(TARGET, { lateral });
    const listings = await commonListings(owner.ownerId, 3);
    const base = `/api/v1/admin/billing-subscription/${owner.predecessorId}`;
    const headers = (permissions = [PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN]) =>
        actorHeaders({
            id: crypto.randomUUID(),
            role: 'ADMIN',
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, ...permissions]
        });
    const options = async () => {
        const response = await request(`${base}/plan-change-options`, { headers: headers() });
        expect(response.status, await response.clone().text()).toBe(200);
        return AdminSubscriptionPlanChangeOptionsResponseSchema.parse((await response.json()).data)
            .options;
    };
    /** The option of the destination the owner fixtures ask for. */
    const target = async () => {
        const [option] = (await options()).filter(
            (entry) => !entry.current && entry.timing === 'IMMEDIATE'
        );
        if (!option) throw new Error('No immediate destination');
        return option.billingOptionId;
    };
    const preview = (billingOptionId: string, init = headers()) =>
        request(`${base}/plan-change-preview?billingOptionId=${billingOptionId}`, {
            headers: init
        });
    const post = (billingOptionId: string, keepSelection?: Record<string, string[]>) =>
        request(`${base}/plan-change`, {
            method: 'POST',
            headers: { ...headers(), 'content-type': 'application/json' },
            body: JSON.stringify({
                billingOptionId,
                expectedStatus: 'ACTIVE',
                confirmed: true,
                ...(keepSelection ? { keepSelection } : {})
            })
        });
    const successors = () =>
        getDb()
            .select({ keepSelection: subscriptions.keepSelection })
            .from(subscriptions)
            .where(eq(subscriptions.succeedsId, owner.predecessorId));
    return { ...owner, listings, headers, options, target, preview, post, successors };
}

describe('administrative change from a common plan to complexes or hotels (HOS-4488)', () => {
    it('says a downgrade to complexes or hotels is immediate and a common one waits', async () => {
        const { options } = await seed();
        const hotel = await seedPlan(
            { [LISTINGS]: 1 },
            { family: 'HOTEL', cycle: 'monthly', sellable: true }
        );
        const common = await seedPlan(
            { [LISTINGS]: 1 },
            { family: 'SINGLE', cycle: 'monthly', sellable: true }
        );

        const offered = await options();

        const of = (billingOptionId: string) =>
            offered.find((option) => option.billingOptionId === billingOptionId);
        expect(of(hotel.billingOptionId)).toMatchObject({ direction: 'DOWN', timing: 'IMMEDIATE' });
        expect(of(common.billingOptionId)).toMatchObject({
            direction: 'DOWN',
            timing: 'PERIOD_END'
        });
        expect(offered.find((option) => option.current)?.timing).toBeNull();
    });

    it('says a downgrade that changes the cycle is immediate', async () => {
        const { options } = await seed({ lateral: false });

        const offered = await options();

        expect(offered.filter((option) => !option.current && option.direction === 'DOWN')).toEqual([
            expect.objectContaining({ cycle: 'annual', timing: 'IMMEDIATE' })
        ]);
    });

    it('says a downgrade between plans for complexes waits', async () => {
        // The plan held here is one for complexes, not a common one.
        const { options } = await seed({ lateral: false });
        const lower = await seedPlan(
            { [LISTINGS]: 1, [COMPLEX]: 2 },
            { family: 'COMPLEX', cycle: 'monthly', sellable: true }
        );

        const offered = await options();

        expect(
            offered.find((option) => option.billingOptionId === lower.billingOptionId)
        ).toMatchObject({ direction: 'DOWN', timing: 'PERIOD_END' });
    });

    it('queues a downgrade without a choice and stores none, not an empty list', async () => {
        const { post, ownerId, predecessorId } = await seed({ lateral: false });
        await seedUnits({ ownerId, published: 3 });
        const lower = await seedPlan(
            { [LISTINGS]: 20, [COMPLEX]: 2 },
            { family: 'COMPLEX', cycle: 'monthly', sellable: true }
        );

        const response = await post(lower.billingOptionId);

        expect(response.status, await response.clone().text()).toBe(200);
        expect((await response.json()).data).toMatchObject({
            outcome: 'DOWNGRADE',
            surpluses: [{ limitKey: COMPLEX, surplusCount: 1 }]
        });
        expect(
            await getDb()
                .select({ keepSelection: subscriptionScheduledChanges.keepSelection })
                .from(subscriptionScheduledChanges)
                .where(eq(subscriptionScheduledChanges.subscriptionId, predecessorId))
        ).toEqual([{ keepSelection: null }]);
    });

    it('lists the common listings left over, oldest first, asking the provider nothing', async () => {
        const { target, preview, listings } = await seed();
        const billingOptionId = await target();
        const calls = providerRequests();

        const response = await preview(billingOptionId);

        expect(response.status, await response.clone().text()).toBe(200);
        const data = SubscriptionPlanChangePreviewResponseSchema.parse(
            (await response.json()).data
        );
        if (data.outcome !== 'SUCCESSION') throw new Error(`Got ${data.outcome}`);
        expect(data.fromCommonPlan).toBe(true);
        expect(data.listings).toMatchObject({ limitKey: LISTINGS, targetLimit: 1, selected: [] });
        expect(data.listings?.units.map(({ id }) => id)).toEqual(listings);
        expect(providerRequests()).toBe(calls);
    });

    it('guards the read like the change', async () => {
        const { target, preview, headers, ownerId } = await seed();
        const billingOptionId = await target();

        expect((await preview(billingOptionId, headers([]))).status).toBe(403);
        const own = await preview(
            billingOptionId,
            actorHeaders({
                id: ownerId,
                role: 'ADMIN',
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN
                ]
            })
        );
        expect(own.status).toBe(403);
        expect((await own.json()).error.reason).toBe('ADMINISTRATIVE_ACTION_FORBIDDEN');
    });

    it('refuses a bad choice with 422 and creates no successor', async () => {
        const { target, post, listings, successors } = await seed();
        const billingOptionId = await target();

        const response = await post(billingOptionId, { [LISTINGS]: listings.slice(0, 2) });

        expect(response.status).toBe(422);
        expect((await response.json()).error).toMatchObject({
            code: 'KEEP_SELECTION_INVALID',
            reason: 'KEEP_SELECTION_INVALID',
            details: { limitKey: LISTINGS, reason: 'OVER_LIMIT' }
        });
        expect(await successors()).toEqual([]);
    });

    it('stores the choice on the successor, and a second request is refused', async () => {
        const { target, post, listings, successors } = await seed();
        const billingOptionId = await target();
        const chosen = { [LISTINGS]: [listings[2] ?? ''] };

        const response = await post(billingOptionId, chosen);

        expect(response.status, await response.clone().text()).toBe(200);
        expect(await successors()).toEqual([{ keepSelection: chosen }]);
        const again = await post(billingOptionId, {});
        expect(again.status).toBe(409);
        expect((await again.json()).error.reason).toBe('SUCCESSION_IN_PROGRESS');
    });

    it('stores no choice when nothing was ticked', async () => {
        const { target, post, successors } = await seed();

        const response = await post(await target(), { [LISTINGS]: [] });

        expect(response.status, await response.clone().text()).toBe(200);
        const [successor] = await successors();
        expect(successor?.keepSelection?.[LISTINGS] ?? []).toEqual([]);
    });

    it('says from when the change is offered when it is too close to the next charge', async () => {
        const { target, preview, post, predecessorId, successors } = await seed();
        const billingOptionId = await target();
        // Only a paid cycle cuts the window at the next charge.
        const [payment] = await getDb()
            .insert(payments)
            .values({
                subscriptionId: predecessorId,
                amount: 10000,
                currency: 'ARS',
                status: 'SUCCEEDED',
                provider: 'FAKE',
                providerFactId: `admin-window-${crypto.randomUUID()}`,
                factAt: clock.now()
            })
            .returning({ id: payments.id });
        await getDb().insert(coveredPeriods).values({
            subscriptionId: predecessorId,
            periodStart: clock.now(),
            paymentId: payment?.id,
            creditedAt: clock.now()
        });
        await getDb()
            .update(subscriptions)
            .set({ nextChargeAt: new Date(clock.now().getTime() + DAY / 24) })
            .where(eq(subscriptions.id, predecessorId));

        const read = await preview(billingOptionId);
        const response = await post(billingOptionId, {});

        expect((await read.json()).data).toMatchObject({
            outcome: 'UNAVAILABLE',
            availableFrom: expect.any(String)
        });
        expect(response.status).toBe(409);
        expect((await response.json()).error).toMatchObject({
            reason: 'CHANGE_WINDOW_TOO_SHORT',
            details: { availableFrom: expect.any(String) }
        });
        expect(await successors()).toEqual([]);
    });
});
