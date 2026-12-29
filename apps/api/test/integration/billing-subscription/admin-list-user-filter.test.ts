/**
 * HOS-4165 / AC-F2-7.1 over real rows: the subscription list narrowed to one person shows that
 * person only, however alike somebody else is named.
 */
import { eq, getDb, users } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    retireBrowseRows,
    type SeededBrowseSubscription,
    seedBrowseSubscription
} from './admin-subscription-browse-fixtures';
import { actorHeaders } from './manual-payment-route-fixtures';

const NAME = 'Ana Pérez';

let app: ReturnType<typeof initApp>;
let ana: SeededBrowseSubscription;
let almostAna: SeededBrowseSubscription;

const list = async (query: string) =>
    app.request(`/api/v1/admin/billing-subscription?${query}`, {
        headers: actorHeaders(crypto.randomUUID(), [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT])
    });

/** The ids of the page, and the total the list declares. */
const found = async (query: string) => {
    const response = await list(query);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    return {
        ids: data.items.map((item: { id: string }) => item.id).sort(),
        total: data.pagination.total
    };
};

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    ana = await seedBrowseSubscription('ana');
    almostAna = await seedBrowseSubscription('ana-maria');
    await getDb().update(users).set({ displayName: NAME }).where(eq(users.id, ana.userId));
    await getDb()
        .update(users)
        .set({ displayName: `${NAME} Gómez` })
        .where(eq(users.id, almostAna.userId));
});
afterEach(retireBrowseRows);
afterAll(async () => testDb.teardown());

describe('HOS-4165 subscriptions of one exact person', () => {
    it('lists only that person, in the rows and in the total', async () => {
        expect(await found(`q=${encodeURIComponent(NAME)}`)).toEqual({
            ids: [ana.subscriptionId, almostAna.subscriptionId].sort(),
            total: 2
        });

        expect(await found(`userId=${ana.userId}`)).toEqual({
            ids: [ana.subscriptionId],
            total: 1
        });
    });

    it('narrows the other filters instead of replacing them', async () => {
        const search = `userId=${almostAna.userId}&q=${encodeURIComponent(NAME)}`;

        expect(await found(`${search}&status=ACTIVE`)).toEqual({
            ids: [almostAna.subscriptionId],
            total: 1
        });
        expect(await found(`${search}&status=PAUSED`)).toEqual({ ids: [], total: 0 });
    });

    it('is empty for the id of a subscription, which is nobody', async () => {
        expect(await found(`userId=${ana.subscriptionId}`)).toEqual({ ids: [], total: 0 });
    });

    it('answers 400 to something that is not an id', async () => {
        expect((await list(`userId=${encodeURIComponent(ana.email)}`)).status).toBe(400);
    });
});
