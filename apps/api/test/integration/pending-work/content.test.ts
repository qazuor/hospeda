import { auditLogEntries, destinations, events, getDb, posts } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { testDb } from '../../e2e/setup/test-database';

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
});
afterAll(() => testDb.teardown());

it('matches each moderation list and leaves content and audit rows untouched', async () => {
    const db = getDb();
    const snapshot = async () =>
        Promise.all([
            db.select().from(destinations).orderBy(destinations.id),
            db.select().from(posts).orderBy(posts.id),
            db.select().from(events).orderBy(events.id),
            db.select().from(auditLogEntries).orderBy(auditLogEntries.id)
        ]);
    const headers = {
        'user-agent': 'vitest',
        'x-mock-actor-id': crypto.randomUUID(),
        'x-mock-actor-role': 'SUPER_ADMIN',
        'x-mock-actor-permissions': JSON.stringify(Object.values(PermissionEnum))
    };
    const app = initApp();
    const before = await snapshot();
    const response = await app.request('/api/v1/admin/pending-work', { headers });
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(await snapshot()).toEqual(before);

    const partial = await app.request('/api/v1/admin/pending-work', {
        headers: {
            ...headers,
            'x-mock-actor-role': 'ADMIN',
            'x-mock-actor-permissions': JSON.stringify([
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.POST_VIEW_ALL,
                PermissionEnum.POST_MODERATION_CHANGE,
                PermissionEnum.EVENT_VIEW_ALL
            ])
        }
    });
    expect(partial.status).toBe(200);
    expect((await partial.json()).data.queues).toEqual([
        expect.objectContaining({ key: 'postModeration', status: 'ok' })
    ]);

    for (const [key, entity] of [
        ['destinationModeration', 'destinations'],
        ['postModeration', 'posts'],
        ['eventModeration', 'events']
    ]) {
        const list = await app.request(`/api/v1/admin/${entity}?moderationState=PENDING`, {
            headers
        });
        expect(list.status).toBe(200);
        expect(data.queues).toContainEqual(
            expect.objectContaining({
                key,
                status: 'ok',
                count: (await list.json()).data.pagination.total
            })
        );
    }
});
