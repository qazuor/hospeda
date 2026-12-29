import { auditLogEntries, destinations, events, getDb, posts } from '@repo/db';
import {
    EventCategoryEnum,
    EventDatePrecisionEnum,
    PermissionEnum,
    PostCategoryEnum
} from '@repo/schemas';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { createTestUser } from '../../e2e/setup/seed-helpers';
import { testDb } from '../../e2e/setup/test-database';

const pendingCount = 3;

async function seedModerationRows() {
    const db = getDb();
    const suffix = crypto.randomUUID();
    const author = await createTestUser({
        email: `moderation-${suffix}@example.test`,
        slug: `moderation-${suffix}`
    });
    const rows = [
        { moderationState: 'PENDING' },
        { moderationState: 'PENDING' },
        { moderationState: 'PENDING', lifecycleState: 'ARCHIVED' },
        { moderationState: 'PENDING', deletedAt: new Date() },
        { moderationState: 'APPROVED' },
        { moderationState: 'REJECTED' }
    ] as const;
    const content = rows.map((row, index) => ({
        lifecycleState: 'ACTIVE' as const,
        ...row,
        slug: `moderation-${suffix}-${index}`,
        summary: 'Content seeded to verify the pending moderation total.'
    }));
    await db.insert(destinations).values(
        content.map((row) => ({
            ...row,
            name: row.slug,
            description: row.summary,
            destinationType: 'CITY',
            path: `/${row.slug}`,
            pathIds: '',
            level: 4,
            location: { country: 'AR', state: 'ER', coordinates: { lat: '-32.48', long: '-58.23' } }
        }))
    );
    await db.insert(posts).values(
        content.map((row) => ({
            ...row,
            title: row.slug,
            content: `${row.summary} Only live pending notes should be included in the moderation queue.`,
            authorId: author.id,
            category: PostCategoryEnum.CULTURE
        }))
    );
    await db.insert(events).values(
        content.map((row) => ({
            ...row,
            name: row.slug,
            description: row.summary,
            authorId: author.id,
            category: EventCategoryEnum.MUSIC,
            date: { start: new Date(), precision: EventDatePrecisionEnum.EXACT }
        }))
    );
}

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
    // The database is shared by the shard: rows left by other files change the totals.
    await testDb.clean();
});
afterAll(() => testDb.teardown());

it('matches each moderation list and leaves content and audit rows untouched', async () => {
    const db = getDb();
    await seedModerationRows();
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
        expect(list.status, entity).toBe(200);
        const { data: listed } = await list.json();
        expect(listed.pagination.total, entity).toBe(pendingCount);
        expect(listed.items, entity).toHaveLength(pendingCount);
        expect(data.queues).toContainEqual(
            expect.objectContaining({
                key,
                status: 'ok',
                count: pendingCount
            })
        );
    }
});
