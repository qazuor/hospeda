/**
 * HOS-4573: the previews of cancelling and revoking say whose subscription it is, in the same
 * answer that enables the button. The owner's own preview does not carry it.
 *
 * Seeds its own rows with random ids and retires only them; never TRUNCATE.
 */
import { eq, getDb, users } from '@repo/db';
import { EntityRefSchema, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { injectPaymentProvider } from '../../../src/utils/payment-provider';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    NOW,
    REVOKER_PERMISSIONS,
    retireRevocationRouteRows,
    routeClock,
    routeFake,
    seedRevocable,
    seedUser
} from './revocation-route-fixtures';

const clock = routeClock();
const fake = routeFake(clock);
let app: ReturnType<typeof initApp>;

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
    validateApiEnv();
    app = initApp({ clock, paymentProvider: fake });
});
beforeEach(() => {
    clock.set(NOW);
    injectPaymentProvider({ provider: fake });
});
afterEach(async () => {
    await retireRevocationRouteRows();
});
afterAll(async () => {
    await testDb.teardown();
});

async function shownBy(action: 'cancellation' | 'revocation', subscriptionId: string) {
    const response = await app.request(
        `/api/v1/admin/billing-subscription/${subscriptionId}/${action}`,
        {
            headers: actorHeaders({
                id: await seedUser('staff'),
                role: 'SUPER_ADMIN',
                permissions: REVOKER_PERMISSIONS
            })
        }
    );
    expect(response.status).toBe(200);
    return EntityRefSchema.parse((await response.json()).data.subscription);
}

const PLAN_CONTEXT = [
    { kind: 'vertical', value: 'accommodation' },
    { kind: 'cycle', value: 'monthly' },
    { kind: 'subscriptionStatus', value: 'ACTIVE' }
];

describe.each(['cancellation', 'revocation'] as const)('the %s preview (HOS-4573)', (action) => {
    it('says person, email, plan, vertical and cycle', async () => {
        const { ownerId, subscriptionId } = await seedRevocable();
        const [owner] = await getDb().select().from(users).where(eq(users.id, ownerId));

        expect(await shownBy(action, subscriptionId)).toEqual({
            type: 'subscription',
            id: subscriptionId,
            name: 'B5.5 owner · B5.5 route',
            context: [{ kind: 'text', value: owner?.email }, ...PLAN_CONTEXT],
            status: 'ok'
        });
    });

    it('says the account was deleted, with the name it kept', async () => {
        const { ownerId, subscriptionId } = await seedRevocable();
        await getDb().update(users).set({ deletedAt: NOW }).where(eq(users.id, ownerId));

        const ref = await shownBy(action, subscriptionId);

        expect(ref.name).toBe('B5.5 owner · B5.5 route');
        expect(ref.context).toContainEqual({ kind: 'person', name: null, deleted: true });
    });

    it('shows no placeholder of an account closed at its owner request', async () => {
        const { ownerId, subscriptionId } = await seedRevocable();
        await getDb()
            .update(users)
            .set({
                displayName: 'deleted-user',
                email: `deleted-${ownerId}@pseudonym.invalid`,
                deletedAt: NOW
            })
            .where(eq(users.id, ownerId));

        const ref = await shownBy(action, subscriptionId);

        expect(ref.name).toBe('B5.5 route');
        expect(ref.context).toEqual([
            { kind: 'person', name: null, deleted: true },
            ...PLAN_CONTEXT
        ]);
    });
});

it("does not add the staff reference to the owner's own cancellation preview", async () => {
    const { ownerId, subscriptionId } = await seedRevocable();

    const response = await app.request(
        `/api/v1/protected/billing-subscription/${subscriptionId}/cancellation-preview`,
        {
            headers: actorHeaders({
                id: ownerId,
                role: 'USER',
                permissions: [PermissionEnum.BILLING_VIEW_OWN]
            })
        }
    );

    expect(response.status).toBe(200);
    expect((await response.json()).data).not.toHaveProperty('subscription');
});
