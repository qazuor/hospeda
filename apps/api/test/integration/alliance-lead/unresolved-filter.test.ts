import { allianceLeads, getDb } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { testDb } from '../../e2e/setup/test-database';

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
});
afterAll(() => testDb.teardown());

it('filters and counts both unresolved states, with strict boolean and exclusive status', async () => {
    const statuses = ['pending', 'reviewing', 'approved', 'rejected'];
    const fixtures = await getDb()
        .insert(allianceLeads)
        .values(
            statuses.map((status) => ({
                kind: 'partner',
                contactName: 'Fixture contact',
                email: `${crypto.randomUUID()}@example.test`,
                message: 'Fixture message',
                status
            }))
        )
        .returning();
    const headers = {
        'user-agent': 'vitest',
        'x-mock-actor-id': crypto.randomUUID(),
        'x-mock-actor-role': 'ADMIN',
        'x-mock-actor-permissions': JSON.stringify([
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ALLIANCE_LEAD_VIEW_ALL
        ])
    };
    const app = initApp();
    const request = (query: string) =>
        app.request(`/api/v1/admin/alliance/leads?${query}`, { headers });
    const all = await request('unresolved=false');
    expect(all.status).toBe(200);
    const total = (await all.json()).data.pagination.total;
    const result = await request('unresolved=true');
    expect(result.status).toBe(200);
    const payload = (await result.json()).data;
    expect(payload.items.map((item: { id: string }) => item.id)).toEqual(
        expect.arrayContaining(fixtures.slice(0, 2).map(({ id }) => id))
    );
    expect(
        payload.items.every((item: { status: string }) =>
            ['pending', 'reviewing'].includes(item.status)
        )
    ).toBe(true);
    expect(payload.pagination.total).toBeLessThanOrEqual(total - 2);
    expect((await request('status=pending&unresolved=true')).status).toBe(400);
});
