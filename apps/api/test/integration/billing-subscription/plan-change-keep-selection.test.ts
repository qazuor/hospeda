/**
 * HOS-55, U10.5: the answers of a downgrade with units, through the owner and the admin routes
 * and the real limit reader (AC-16.1, AC-16.9).
 */
import { eq, subscriptionScheduledChanges } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import {
    AdminSubscriptionPlanChangeResponseSchema,
    PermissionEnum,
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
    const post = (keepSelection?: Record<string, string[]>) =>
        app.request(`/api/v1/protected/billing-subscription/${row.subscriptionId}/plan-change`, {
            method: 'POST',
            headers: actorHeaders({ id: row.userId, role: 'USER', permissions: [] }),
            body: JSON.stringify({
                billingOptionId: row.targetOptionId,
                payerEmail: 'payer@example.test',
                ...(keepSelection ? { keepSelection } : {})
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
