import { type DrizzleClient, getDb, setDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll } from 'vitest';
import { adminBillingInsightsRoutes } from '../../../src/routes/billing-insights/admin';
import { injectClock } from '../../../src/utils/clock';
import { createRouter } from '../../../src/utils/create-app';
import { testDb } from '../../e2e/setup/test-database';

/** Stable time for the billing insights HTTP tests. */
export const insightsClock = { now: () => new Date('2026-12-15T15:00:00Z') };
/** Actor permitted to use the billing insights router. */
export const insightsActor = {
    id: 'a3f1d2c4-5e6a-4b7c-8d9e-0f1a2b3c4d5e',
    roles: [RoleEnum.ADMIN],
    permissions: [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.BILLING_SUBSCRIPTION_INSPECT]
};

/** Sets up the real test database and the injected clock for this suite. */
export function setupInsightsRouteDb() {
    beforeAll(async () => {
        injectClock({ clock: insightsClock });
        await testDb.setup();
    });
    afterAll(() => testDb.teardown());
}

/** Mounts the production router with a permitted actor. */
export function createInsightsTestApp() {
    const app = createRouter();
    app.use('*', async (ctx, next) => {
        ctx.set('actor', insightsActor);
        await next();
    });
    app.route('/api/v1/admin/billing-insights', adminBillingInsightsRoutes);
    return app;
}

/** Shares a rollback-only fixture transaction between the test and the route. */
export async function withInsightsRows(run: (tx: DrizzleClient) => Promise<void>) {
    const db = getDb();
    const rollback = new Error('Rollback insights fixtures');
    try {
        await db.transaction(async (tx) => {
            setDb(tx);
            try {
                await run(tx);
            } finally {
                setDb(db);
            }
            throw rollback;
        });
    } catch (error) {
        if (error !== rollback) throw error;
    }
}
