import { auditLogEntries, eq, getDb } from '@repo/db';
import { PendingWorkResponseSchema, PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { testDb } from '../../e2e/setup/test-database';

/** Runs requests against the real API and scopes audit assertions to this test actor. */
export function setupPendingQueueApi(permissions: readonly PermissionEnum[]) {
    let app: ReturnType<typeof initApp>;
    const actorId = crypto.randomUUID();
    const headers = (grants: readonly PermissionEnum[]) => ({
        'user-agent': 'vitest',
        'x-mock-actor-id': actorId,
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify([PermissionEnum.ACCESS_PANEL_ADMIN, ...grants])
    });
    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        await testDb.setup();
        app = initApp();
    });
    afterAll(() => testDb.teardown());

    return {
        async read(grants = permissions) {
            const audit = () =>
                getDb()
                    .select()
                    .from(auditLogEntries)
                    .where(eq(auditLogEntries.actorId, actorId))
                    .orderBy(auditLogEntries.id);
            const before = await audit();
            const response = await app.request('/api/v1/admin/pending-work', {
                headers: headers(grants)
            });
            expect(response.status).toBe(200);
            expect(await audit()).toEqual(before);
            return PendingWorkResponseSchema.parse((await response.json()).data).queues;
        },
        async total(path: string) {
            const response = await app.request(`/api/v1/admin/${path}`, {
                headers: headers(permissions)
            });
            expect(response.status).toBe(200);
            const { data } = await response.json();
            return Number(data.pagination?.total ?? data.total);
        },
        async get(path: string): Promise<unknown> {
            const response = await app.request(`/api/v1/admin/${path}`, {
                headers: headers(permissions)
            });
            expect(response.status).toBe(200);
            return (await response.json()).data;
        }
    };
}
