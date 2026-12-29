import { entityComments, eq, getDb, inArray, partnerApplications, partners } from '@repo/db';
import { PermissionEnum as P, PartnerContentReviewStateEnum } from '@repo/schemas';
import { expect, it } from 'vitest';
import { setupPendingQueueApi } from './queue-test-helpers';

const api = setupPendingQueueApi([
    P.POST_COMMENT_VIEW,
    P.POST_COMMENT_MODERATE,
    P.EVENT_COMMENT_VIEW,
    P.EVENT_COMMENT_MODERATE,
    P.PARTNER_RESOLVE_APPLICATION,
    P.PARTNER_MANAGE
]);
const oldest = new Date('1900-01-02T00:00:00Z');
const excluded = new Date('1900-01-01T00:00:00Z');

it.each([
    ['postComments', 'POST'],
    ['eventComments', 'EVENT']
] as const)('matches the list for %s and excludes deleted comments', async (key, entityType) => {
    const path = `comments?entityType=${entityType}&moderationState=PENDING`;
    const baseline = await api.total(path);
    const db = getDb();
    const entityId = crypto.randomUUID();
    const rows = await db
        .insert(entityComments)
        .values([
            {
                entityType,
                entityId,
                content: 'Pending fixture',
                moderationState: 'PENDING',
                createdAt: oldest
            },
            {
                entityType,
                entityId,
                content: 'Deleted fixture',
                moderationState: 'PENDING',
                createdAt: excluded,
                deletedAt: new Date()
            },
            {
                entityType,
                entityId,
                content: 'Approved fixture',
                moderationState: 'APPROVED',
                createdAt: excluded
            }
        ])
        .returning();
    const own = inArray(
        entityComments.id,
        rows.map(({ id }) => id)
    );
    try {
        expect(await api.read()).toContainEqual({
            key,
            status: 'ok',
            count: baseline + 1,
            oldestAt: oldest.toISOString()
        });
        expect(await api.total(path)).toBe(baseline + 1);
        expect(await db.select().from(entityComments).where(own)).toEqual(
            expect.arrayContaining(rows)
        );
    } finally {
        await db.delete(entityComments).where(own);
    }
});

it('counts only pending applications, with the same total as the panel', async () => {
    const path = 'partner-applications?view=pending';
    const baseline = await api.total(path);
    const db = getDb();
    const rows = await db
        .insert(partnerApplications)
        .values([
            { email: `${crypto.randomUUID()}@example.test`, createdAt: oldest },
            {
                email: `${crypto.randomUUID()}@example.test`,
                status: 'REJECTED',
                createdAt: excluded
            }
        ])
        .returning();
    const own = inArray(
        partnerApplications.id,
        rows.map(({ id }) => id)
    );
    try {
        expect(await api.read()).toContainEqual({
            key: 'partnerApplications',
            status: 'ok',
            count: baseline + 1,
            oldestAt: oldest.toISOString()
        });
        expect(await api.total(path)).toBe(baseline + 1);
        expect(await db.select().from(partnerApplications).where(own)).toEqual(
            expect.arrayContaining(rows)
        );
    } finally {
        await db.delete(partnerApplications).where(own);
    }
});

it('counts live pending partner content by its last update', async () => {
    const path = 'partners?contentReviewState=pending';
    const baseline = await api.total(path);
    const db = getDb();
    const slug = `pending-${crypto.randomUUID()}`;
    const rows = await db
        .insert(partners)
        .values([
            {
                slug,
                name: 'Pending fixture',
                contentReviewState: PartnerContentReviewStateEnum.PENDING,
                updatedAt: oldest,
                createdAt: excluded
            },
            {
                slug: `${slug}-deleted`,
                name: 'Deleted fixture',
                contentReviewState: PartnerContentReviewStateEnum.PENDING,
                updatedAt: excluded,
                deletedAt: new Date()
            },
            {
                slug: `${slug}-hidden`,
                name: 'Hidden fixture',
                presenceModerated: true,
                updatedAt: excluded
            }
        ])
        .returning();
    const own = inArray(
        partners.id,
        rows.map(({ id }) => id)
    );
    try {
        expect(await api.read()).toContainEqual({
            key: 'partnerContent',
            status: 'ok',
            count: baseline + 1,
            oldestAt: oldest.toISOString()
        });
        expect(await api.total(path)).toBe(baseline + 1);
        expect(await db.select().from(partners).where(eq(partners.slug, slug))).toContainEqual(
            rows[0]
        );
    } finally {
        await db.delete(partners).where(own);
    }
});

it.each([
    ['postComments', [P.POST_COMMENT_VIEW]],
    ['postComments', [P.POST_COMMENT_MODERATE]],
    ['eventComments', [P.EVENT_COMMENT_VIEW]],
    ['eventComments', [P.EVENT_COMMENT_MODERATE]],
    ['partnerApplications', []],
    ['partnerContent', []]
] as const)('omits %s without all required permissions', async (key, grants) => {
    expect((await api.read(grants)).map((queue) => queue.key)).not.toContain(key);
});
