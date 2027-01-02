import { randomUUID } from 'node:crypto';
import { eq, getDb, partners, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { seedAgreement } from '../../../../packages/service-core/test/integration/services/agreement-fixtures';
import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';
import { testDb } from '../e2e/setup/test-database';
import { actorHeaders } from './billing-subscription/manual-payment-route-fixtures';
import {
    routeClock,
    routeFake,
    spyingProvider
} from './billing-subscription/revocation-route-fixtures';

describe('A6.28 Partner setup reads live agreement coverage', () => {
    let app: ReturnType<typeof initApp>;
    const clock = routeClock();
    const { provider, calls } = spyingProvider(routeFake(clock));
    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        validateApiEnv();
        app = initApp({ clock, paymentProvider: provider });
    });
    afterAll(async () => {
        await testDb.teardown();
        vi.unstubAllEnvs();
    });
    it.each([
        'PENDING',
        'ACTIVE'
    ] as const)('reports %s coverage before any write, and null after the child ends', async (state) => {
        const fixture = await getDb().transaction((tx) =>
            seedAgreement({ tx, state, lines: [{ vertical: 'partner' }] })
        );
        const partnerId = randomUUID();
        await getDb()
            .insert(partners)
            .values({
                id: partnerId,
                slug: `a628-${partnerId}`,
                name: 'Covered Partner',
                type: 'business',
                description: 'A6.28 fixture',
                ownerUserId: fixture.userId
            });
        const read = () =>
            app.request(`/api/v1/admin/partners/${partnerId}/billing-setup`, {
                headers: actorHeaders(randomUUID(), [PermissionEnum.PARTNER_CONFIGURE_BILLING])
            });
        const response = await read();
        expect(response.status, await response.clone().text()).toBe(200);
        expect((await response.json()).data).toMatchObject({
            agreement: { agreementId: fixture.agreementId },
            options: []
        });
        expect(calls).toEqual([]);
        await getDb()
            .update(subscriptions)
            .set({ status: 'CANCELLED' })
            .where(eq(subscriptions.userId, fixture.userId));
        const ended = await read();
        expect(ended.status).toBe(200);
        expect((await ended.json()).data.agreement).toBeNull();
    });
});
