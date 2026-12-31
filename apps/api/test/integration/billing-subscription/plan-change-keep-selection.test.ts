/**
 * HOS-55, U10.5: the answers of a downgrade with units, through the owner and the admin routes
 * and the real limit reader (AC-16.1, AC-16.9).
 */
import {
    accommodationUnits,
    billingOptions,
    eq,
    plans,
    planVersionLimits,
    planVersions,
    subscriptionScheduledChanges,
    subscriptions
} from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import {
    AdminSubscriptionPlanChangeResponseSchema,
    OwnSubscriptionsResponseSchema,
    PermissionEnum,
    SubscriptionPlanChangePreviewResponseSchema,
    SubscriptionPlanChangeResponseSchema
} from '@repo/schemas';
import { createAdjustableClock } from '@repo/test-clock';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import { seedUnits } from '../listing-publication/unit-publication.helpers';
import { actorHeaders } from './revocation-route-fixtures';
import { startPlanChangeScenario, withCompositionRollback } from './succession-wiring-fixtures';

const clock = createAdjustableClock({ start: new Date('2026-10-05T12:00:00.000Z') });
const fake = new FakePaymentProvider({
    idNamespace: crypto.randomUUID(),
    clock,
    honestAbout: [{ lie: 'M1', why: 'fixture signup' }]
});
const COMPLEX = 'max_complex_units';
type Tx = Parameters<Parameters<typeof withCompositionRollback>[0]>[0];
let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock });
    injectPaymentProvider({ provider: fake });
    app = initApp({ clock, paymentProvider: fake });
});
afterAll(async () => testDb.teardown());

/** An owner of three published units that asks for a common plan, which covers none. */
async function seed(tx: Tx) {
    const row = await startPlanChangeScenario(tx, {
        provider: fake,
        clock,
        direction: 'DOWN',
        approve: async (authorizationId) => {
            await fake.approve({ authorizationId });
        }
    });
    const { published } = await seedUnits({ ownerId: row.userId, published: 3 });
    const post = (keepSelection?: Record<string, string[]>, extra: object = {}) =>
        app.request(`/api/v1/protected/billing-subscription/${row.subscriptionId}/plan-change`, {
            method: 'POST',
            headers: actorHeaders({ id: row.userId, role: 'USER', permissions: [] }),
            body: JSON.stringify({
                billingOptionId: row.targetOptionId,
                payerEmail: 'payer@example.test',
                ...(keepSelection ? { keepSelection } : {}),
                ...extra
            })
        });
    return { row, published, post };
}

describe('plan change with units', () => {
    it('says what is left over and when it applies', async () => {
        await withCompositionRollback(async (tx) => {
            const { published, post } = await seed(tx);

            const response = await post();

            expect(response.status, await response.clone().text()).toBe(200);
            const data = SubscriptionPlanChangeResponseSchema.parse((await response.json()).data);
            if (data.outcome !== 'DOWNGRADE') throw new Error(`Got ${data.outcome}`);
            expect(new Date(data.effectiveAt).getTime()).toBeGreaterThan(clock.now().getTime());
            expect(data.surplus).toMatchObject({ applicable: true, surplusCount: 0 });
            expect(data.surpluses).toMatchObject([
                { limitKey: COMPLEX, targetLimit: 0, publishedCount: 3, surplusCount: 3 }
            ]);
            expect(data.surpluses?.[0]?.willLower.map(({ id }) => id).sort()).toEqual(
                [...published].sort()
            );
        });
    });

    it('refuses with 422 KEEP_SELECTION_INVALID and which limit and why', async () => {
        await withCompositionRollback(async (tx) => {
            const { row, published, post } = await seed(tx);
            const mutate = vi.spyOn(fake, 'changeAmount');
            const cases = [
                [published.slice(0, 1), 'OVER_LIMIT'],
                [[crypto.randomUUID()], 'NOT_FOUND']
            ] as const;
            for (const [ids, reason] of cases) {
                const response = await post({ [COMPLEX]: [...ids] });
                expect(response.status).toBe(422);
                expect((await response.json()).error).toEqual({
                    code: 'KEEP_SELECTION_INVALID',
                    message: 'Plan change rejected',
                    reason: 'KEEP_SELECTION_INVALID',
                    details: { limitKey: COMPLEX, reason }
                });
            }
            expect(mutate).not.toHaveBeenCalled();
            mutate.mockRestore();
            expect(
                await tx
                    .select()
                    .from(subscriptionScheduledChanges)
                    .where(eq(subscriptionScheduledChanges.subscriptionId, row.subscriptionId))
            ).toHaveLength(0);
        });
    });

    it('tells the admin the same', async () => {
        await withCompositionRollback(async (tx) => {
            const { row } = await seed(tx);

            const response = await app.request(
                `/api/v1/admin/billing-subscription/${row.subscriptionId}/plan-change`,
                {
                    method: 'POST',
                    headers: actorHeaders({
                        id: crypto.randomUUID(),
                        role: 'ADMIN',
                        permissions: [
                            PermissionEnum.ACCESS_PANEL_ADMIN,
                            PermissionEnum.BILLING_CHANGE_SUBSCRIPTION_PLAN
                        ]
                    }),
                    body: JSON.stringify({
                        billingOptionId: row.targetOptionId,
                        expectedStatus: 'ACTIVE',
                        confirmed: true
                    })
                }
            );

            expect(response.status, await response.clone().text()).toBe(200);
            const data = AdminSubscriptionPlanChangeResponseSchema.parse(
                (await response.json()).data
            );
            expect(data).toMatchObject({ surpluses: [{ limitKey: COMPLEX, surplusCount: 3 }] });
        });
    });
});

describe('the list of units to keep (U10.9)', () => {
    it('lists them oldest first, keeps the saved choice and offers to change it', async () => {
        await withCompositionRollback(async (tx) => {
            const { row, published, post } = await seed(tx);
            const [option] = await tx
                .select({ planVersionId: billingOptions.planVersionId })
                .from(billingOptions)
                .where(eq(billingOptions.id, row.targetOptionId));
            await tx
                .insert(planVersionLimits)
                .values({ planVersionId: option!.planVersionId, key: COMPLEX, value: 2 });
            // Newest id first, so that the order cannot come from the ids.
            const oldestFirst = [...published].sort().reverse();
            for (const [index, id] of oldestFirst.entries()) {
                await tx
                    .update(accommodationUnits)
                    .set({ firstPublishedAt: new Date(Date.UTC(2026, 0, index + 1)) })
                    .where(eq(accommodationUnits.id, id));
            }
            const headers = actorHeaders({
                id: row.userId,
                role: 'USER',
                permissions: [PermissionEnum.BILLING_VIEW_OWN]
            });
            const base = '/api/v1/protected/billing-subscription';
            const preview = async () => {
                const response = await app.request(
                    `${base}/${row.subscriptionId}/plan-change-preview?billingOptionId=${row.targetOptionId}`,
                    { headers }
                );
                expect(response.status, await response.clone().text()).toBe(200);
                const data = SubscriptionPlanChangePreviewResponseSchema.parse(
                    (await response.json()).data
                );
                if (data.outcome !== 'DOWNGRADE') throw new Error(`Got ${data.outcome}`);
                return data;
            };

            const before = await preview();
            expect(before.units).toMatchObject([
                { limitKey: COMPLEX, targetLimit: 2, selected: [] }
            ]);
            expect(before.units?.[0]?.units.map(({ id }) => id)).toEqual(oldestFirst);
            const newest = oldestFirst[2]!;
            expect((await post({ [COMPLEX]: [newest] })).status).toBe(200);

            expect((await preview()).units?.[0]?.selected).toEqual([newest]);
            const mine = await app.request(base, { headers });
            expect(mine.status, await mine.clone().text()).toBe(200);
            const [own] = OwnSubscriptionsResponseSchema.parse(
                (await mine.json()).data
            ).subscriptions;
            expect(own?.scheduledChange).toMatchObject({
                billingOptionId: row.targetOptionId,
                surpluses: [{ limitKey: COMPLEX, surplusCount: 1 }]
            });
        });
    });
});

describe('saving the choice on a queued downgrade (U10.9)', () => {
    /** Queues the downgrade and tells what a second tab still shows of it. */
    async function queue(tx: Tx) {
        const seeded = await seed(tx);
        const { row, published } = seeded;
        const [option] = await tx
            .select({ planVersionId: billingOptions.planVersionId })
            .from(billingOptions)
            .where(eq(billingOptions.id, row.targetOptionId));
        await tx
            .insert(planVersionLimits)
            .values({ planVersionId: option!.planVersionId, key: COMPLEX, value: 2 });
        const first = SubscriptionPlanChangeResponseSchema.parse(
            (await (await seeded.post()).json()).data
        );
        if (first.outcome !== 'DOWNGRADE') throw new Error(`Got ${first.outcome}`);
        const save = () =>
            seeded.post(
                { [COMPLEX]: [published[0]!] },
                { expectQueuedChange: { effectiveAt: first.effectiveAt } }
            );
        const queued = () =>
            tx
                .select()
                .from(subscriptionScheduledChanges)
                .where(eq(subscriptionScheduledChanges.subscriptionId, row.subscriptionId));
        return { ...seeded, save, queued };
    }

    it('saves only the choice, asking the provider nothing', async () => {
        await withCompositionRollback(async (tx) => {
            const { published, save, queued } = await queue(tx);
            const [before] = await queued();
            const mutate = vi.spyOn(fake, 'changeAmount');

            const response = await save();

            expect(response.status, await response.clone().text()).toBe(200);
            expect(await queued()).toEqual([
                { ...before, keepSelection: { [COMPLEX]: [published[0]] } }
            ]);
            expect(mutate).not.toHaveBeenCalled();
            mutate.mockRestore();
        });
    });

    type Queued = Awaited<ReturnType<typeof queue>>;

    /** Another plan with its own option, to queue in place of the one the tab shows. */
    async function seedOtherPlan(tx: Tx) {
        const [plan] = await tx
            .insert(plans)
            .values({
                vertical: 'accommodation',
                family: 'SINGLE',
                slug: `replacement-${crypto.randomUUID()}`,
                name: 'Replacement'
            })
            .returning({ id: plans.id });
        const [version] = await tx
            .insert(planVersions)
            .values({
                planId: plan!.id,
                vertical: 'accommodation',
                rank: Math.floor(Math.random() * 1_000_000_000) + 1,
                sellable: true,
                current: true,
                trialDays: 0,
                allowsPause: false
            })
            .returning({ id: planVersions.id });
        const [option] = await tx
            .insert(billingOptions)
            .values({
                planVersionId: version!.id,
                cycle: 'monthly',
                amount: 200000,
                currency: 'ARS'
            })
            .returning({ id: billingOptions.id });
        return { targetPlanVersionId: version!.id, targetBillingOptionId: option!.id };
    }

    const queueOf = ({ row }: Queued) =>
        eq(subscriptionScheduledChanges.subscriptionId, row.subscriptionId);

    /** What another tab, or the scheduler, did before the choice arrived. */
    const elsewhere: Record<string, (tx: Tx, seeded: Queued) => Promise<unknown>> = {
        cancelled: (tx, seeded) => tx.delete(subscriptionScheduledChanges).where(queueOf(seeded)),
        'moved to another date': (tx, seeded) =>
            tx
                .update(subscriptionScheduledChanges)
                .set({ effectiveAt: new Date('2027-03-01T00:00:00.000Z') })
                .where(queueOf(seeded)),
        'replaced by another plan on the same date': async (tx, seeded) =>
            tx
                .update(subscriptionScheduledChanges)
                .set(await seedOtherPlan(tx))
                .where(queueOf(seeded)),
        'already applied': async (tx, seeded) => {
            const { row } = seeded;
            const [option] = await tx
                .select({ planVersionId: billingOptions.planVersionId })
                .from(billingOptions)
                .where(eq(billingOptions.id, row.targetOptionId));
            await tx
                .update(subscriptions)
                .set({ billingOptionId: row.targetOptionId, planVersionId: option!.planVersionId })
                .where(eq(subscriptions.id, row.subscriptionId));
            await tx.delete(subscriptionScheduledChanges).where(queueOf(seeded));
        }
    };

    it.each([
        'cancelled',
        'moved to another date',
        'replaced by another plan on the same date',
        'already applied'
    ])('answers 409 and writes nothing when the downgrade was %s', async (change) => {
        await withCompositionRollback(async (tx) => {
            const seeded = await queue(tx);
            const { row, save, queued } = seeded;
            await elsewhere[change]!(tx, seeded);
            const subscription = () =>
                tx.select().from(subscriptions).where(eq(subscriptions.id, row.subscriptionId));
            const before = await queued();
            const subscriptionBefore = await subscription();
            const mutate = vi.spyOn(fake, 'changeAmount');

            const response = await save();

            expect(response.status, await response.clone().text()).toBe(409);
            expect((await response.json()).error).toMatchObject({
                reason: 'SCHEDULED_CHANGE_GONE'
            });
            expect(await queued()).toEqual(before);
            expect(await subscription()).toEqual(subscriptionBefore);
            expect(mutate).not.toHaveBeenCalled();
            mutate.mockRestore();
        });
    });
});
