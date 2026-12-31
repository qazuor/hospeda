import { conversations, eq, getDb, sql } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { buildMockActorHeaders, createMockActorUser } from '../helpers/mock-actor';
import { seedPublicAccommodation } from '../helpers/seed-public-accommodation';

describe('conversation write attribution (PostgreSQL)', () => {
    let app: ReturnType<typeof initApp>;
    let conversationId: string;
    let guestId: string;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        app = initApp();
    });
    beforeEach(async () => {
        await testDb.clean();
        clearCache();
        const accommodation = await seedPublicAccommodation();
        guestId = (await createMockActorUser({ label: 'archive-guest' })).id;
        const [conversation] = await getDb()
            .insert(conversations)
            .values({ accommodationId: accommodation.id, userId: guestId, status: 'PENDING_OWNER' })
            .returning({ id: conversations.id });
        if (!conversation) throw new Error('Missing conversation fixture');
        conversationId = conversation.id;
    });
    afterAll(() => testDb.teardown());

    const read = async () => {
        const [row] = await getDb()
            .select()
            .from(conversations)
            .where(eq(conversations.id, conversationId));
        return row;
    };

    const archive = (tier: 'admin' | 'protected', actorId: string, archived: boolean) =>
        app.request(`/api/v1/${tier}/conversations/${conversationId}/archive`, {
            method: 'PATCH',
            headers: {
                ...buildMockActorHeaders({
                    actorId,
                    permissions:
                        tier === 'admin'
                            ? [
                                  PermissionEnum.ACCESS_PANEL_ADMIN,
                                  PermissionEnum.CONVERSATION_UPDATE_STATUS_OWN
                              ]
                            : []
                }),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ archived })
        });

    it.each([
        'admin',
        'protected'
    ] as const)('archives and unarchives through %s as the session user', async (tier) => {
        const actorId =
            tier === 'protected'
                ? guestId
                : (await createMockActorUser({ label: 'archive-admin' })).id;
        const field = tier === 'protected' ? 'archivedByGuest' : 'archivedByOwner';
        for (const archived of [true, false]) {
            const response = await archive(tier, actorId, archived);
            expect(response.status).toBe(200);
            expect(await read()).toMatchObject({ [field]: archived, updatedById: actorId });
        }
    });

    it('returns 404 and does not change another guest’s conversation', async () => {
        const actor = await createMockActorUser({ label: 'other-guest' });
        expect((await archive('protected', actor.id, true)).status).toBe(404);
        expect(await read()).toMatchObject({ archivedByGuest: false, updatedById: null });
    });

    it('soft-deletes as the authorized admin', async () => {
        const actor = await createMockActorUser({ label: 'delete-admin' });
        const response = await app.request(`/api/v1/admin/conversations/${conversationId}`, {
            method: 'DELETE',
            headers: buildMockActorHeaders({
                actorId: actor.id,
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.CONVERSATION_DELETE_ANY
                ]
            })
        });
        expect(response.status).toBe(204);
        expect(await read()).toMatchObject({ deletedAt: expect.any(Date), deletedById: actor.id });
    });

    it('returns an opaque 500 on a PostgreSQL write failure', async () => {
        const actor = await createMockActorUser({ label: 'archive-db-failure' });
        const db = getDb();
        await db.execute(
            sql`ALTER TABLE conversations ADD CONSTRAINT test_archive_failure CHECK (NOT archived_by_owner) NOT VALID`
        );
        try {
            const response = await archive('admin', actor.id, true);
            const payload = await response.text();
            expect(payload).not.toMatch(/failed query|update.*conversations|test_archive_failure/i);
            expect(response.status).toBe(500);
            expect(JSON.parse(payload)).toMatchObject({
                // The write runs in a transaction, which reports its failure as a database error.
                error: { code: 'DATABASE_ERROR', message: 'A database error occurred' }
            });
        } finally {
            await db.execute(sql`ALTER TABLE conversations DROP CONSTRAINT test_archive_failure`);
        }
    });
});
