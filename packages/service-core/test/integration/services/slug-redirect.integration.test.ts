/**
 * HOS-3080 — retired slugs, end to end against PostgreSQL.
 *
 * The unit suites replace the slug-history model and the entity readers with
 * doubles; this file is the one place the real pieces meet: `PostService.update`
 * writing `entity_slug_history` through the real upsert in the update's
 * transaction, and `SlugRedirectService.resolve` reading it back through the
 * post's REAL public read pipeline with a guest actor.
 */
import { entitySlugHistory, posts, users } from '@repo/db';
import { PermissionEnum, SlugRedirectEntityTypeEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostService } from '../../../src/services/post/post.service';
import { SlugRedirectService } from '../../../src/services/slug-redirect/slug-redirect.service';
import type { Actor, DrizzleClient, ServiceContext } from '../../../src/types';
import {
    createGuestActor as createGuestFactoryActor,
    createSuperAdminActor
} from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    getServiceTestDb,
    seedPost,
    withServiceTestTransaction
} from './helpers';

/** The guest the public API route uses: it carries the well-known guest UUID. */
const publicGuest = (): Actor =>
    createGuestFactoryActor({
        id: '00000000-0000-4000-8000-000000000000',
        permissions: [PermissionEnum.ACCESS_API_PUBLIC]
    });

/** Seeds a post a guest can read (approved, active, public). */
async function seedPublicPost(tx: DrizzleClient, slug: string): Promise<string> {
    const { postId } = await seedPost(tx);
    await tx
        .update(posts)
        .set({ slug, moderationState: 'APPROVED', lifecycleState: 'ACTIVE', visibility: 'PUBLIC' })
        .where(eq(posts.id, postId));
    return postId;
}

/** A super-admin backed by a real user row, so `updated_by_id` satisfies its FK. */
async function seedAdmin(tx: DrizzleClient): Promise<Actor> {
    const id = crypto.randomUUID();
    await tx.insert(users).values({
        id,
        email: `hos3080-admin-${id.slice(0, 8)}@example.com`,
        displayName: 'HOS-3080 Admin',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    } as typeof users.$inferInsert);
    return createSuperAdminActor({ id });
}

describe('HOS-3080 — retired slug recording and resolution (real DB)', () => {
    let postService: PostService;
    let resolver: SlugRedirectService;

    beforeAll(() => {
        getServiceTestDb();
        postService = new PostService({ logger: createLoggerMock() });
        resolver = new SlugRedirectService({ logger: createLoggerMock() });
    });

    afterAll(async () => {
        await closeServiceTestPool();
    });

    it('records each retired slug and resolves a → b → c to c in one hop', async () => {
        await withServiceTestTransaction(async (tx) => {
            const uid = crypto.randomUUID().slice(0, 8);
            const [a, b, c] = [`hos3080-a-${uid}`, `hos3080-b-${uid}`, `hos3080-c-${uid}`];
            const postId = await seedPublicPost(tx, a);
            const ctx: ServiceContext = { tx };
            const admin = await seedAdmin(tx);

            const first = await postService.update(admin, postId, { slug: b }, ctx);
            const second = await postService.update(admin, postId, { slug: c }, ctx);
            expect(first.error).toBeUndefined();
            expect(second.error).toBeUndefined();

            const rows = await tx
                .select()
                .from(entitySlugHistory)
                .where(eq(entitySlugHistory.entityId, postId));
            expect(rows.map((row) => row.oldSlug).sort()).toEqual([a, b].sort());
            expect(rows.every((row) => row.entityType === 'post')).toBe(true);

            const fromA = await resolver.resolve({
                actor: publicGuest(),
                entityType: SlugRedirectEntityTypeEnum.POST,
                slug: a,
                ctx
            });
            expect(fromA.data).toEqual({ currentSlug: c, entityId: postId });
        });
    });

    it('records the slug each of two CONCURRENT renames really replaced (a→b, then b→c)', async () => {
        // Committed data on purpose: the two renames run in two real
        // transactions, which a rolled-back test transaction cannot host. The
        // worker database is dropped at teardown; the rows are removed anyway.
        const db = getServiceTestDb();
        const uid = crypto.randomUUID().slice(0, 8);
        const [a, b, c] = [`hos3080-ca-${uid}`, `hos3080-cb-${uid}`, `hos3080-cc-${uid}`];
        const { postId, authorId } = await seedPost(db);
        await db.update(posts).set({ slug: a }).where(eq(posts.id, postId));
        const admin = await seedAdmin(db);

        try {
            // T1 renames a→b inside a transaction it keeps open; T2 starts its
            // own rename while T1 is uncommitted, so T2's validation read sees
            // `a`. T2 must then wait for T1's row lock and record `b`.
            let secondRename: Promise<unknown> | undefined;
            await db.transaction(async (tx) => {
                const first = await postService.update(
                    admin,
                    postId,
                    { slug: b },
                    { tx: tx as unknown as DrizzleClient }
                );
                expect(first.error).toBeUndefined();
                secondRename = postService.update(admin, postId, { slug: c });
                await new Promise((resolve) => setTimeout(resolve, 500));
            });
            const second = (await secondRename) as { error?: unknown };
            expect(second.error).toBeUndefined();

            const rows = await db
                .select()
                .from(entitySlugHistory)
                .where(eq(entitySlugHistory.entityId, postId));
            expect(rows.map((row) => row.oldSlug).sort()).toEqual([a, b].sort());
        } finally {
            await db.delete(entitySlugHistory).where(eq(entitySlugHistory.entityId, postId));
            await db.delete(posts).where(eq(posts.id, postId));
            await db.delete(users).where(eq(users.id, admin.id));
            await db.delete(users).where(eq(users.id, authorId));
        }
    });

    it('records nothing when an update keeps the slug', async () => {
        await withServiceTestTransaction(async (tx) => {
            const uid = crypto.randomUUID().slice(0, 8);
            const postId = await seedPublicPost(tx, `hos3080-same-${uid}`);
            const ctx: ServiceContext = { tx };

            const result = await postService.update(
                await seedAdmin(tx),
                postId,
                { summary: 'Un resumen nuevo para el post de prueba' },
                ctx
            );
            expect(result.error).toBeUndefined();

            const rows = await tx
                .select()
                .from(entitySlugHistory)
                .where(eq(entitySlugHistory.entityId, postId));
            expect(rows).toEqual([]);
        });
    });

    it('lets a current public owner of the slug win, and moves the row to the newest retiree', async () => {
        await withServiceTestTransaction(async (tx) => {
            const uid = crypto.randomUUID().slice(0, 8);
            const shared = `hos3080-shared-${uid}`;
            const ctx: ServiceContext = { tx };
            const admin = await seedAdmin(tx);

            // X retires `shared`; Y then takes it.
            const xId = await seedPublicPost(tx, shared);
            await postService.update(admin, xId, { slug: `hos3080-x-${uid}` }, ctx);
            const yId = await seedPublicPost(tx, `hos3080-y-${uid}`);
            await postService.update(admin, yId, { slug: shared }, ctx);

            const whileOwned = await resolver.resolve({
                actor: publicGuest(),
                entityType: SlugRedirectEntityTypeEnum.POST,
                slug: shared,
                ctx
            });
            expect(whileOwned.data).toBeNull();

            // Y retires `shared` too: the history row now names Y.
            await postService.update(admin, yId, { slug: `hos3080-y2-${uid}` }, ctx);
            const [row] = await tx
                .select()
                .from(entitySlugHistory)
                .where(eq(entitySlugHistory.oldSlug, shared));
            expect(row?.entityId).toBe(yId);

            const afterRetired = await resolver.resolve({
                actor: publicGuest(),
                entityType: SlugRedirectEntityTypeEnum.POST,
                slug: shared,
                ctx
            });
            expect(afterRetired.data).toEqual({ currentSlug: `hos3080-y2-${uid}`, entityId: yId });
        });
    });

    it('does not resolve to a post a guest cannot read', async () => {
        await withServiceTestTransaction(async (tx) => {
            const uid = crypto.randomUUID().slice(0, 8);
            const postId = await seedPublicPost(tx, `hos3080-old-${uid}`);
            const ctx: ServiceContext = { tx };
            await postService.update(
                await seedAdmin(tx),
                postId,
                { slug: `hos3080-new-${uid}` },
                ctx
            );
            await tx.update(posts).set({ moderationState: 'PENDING' }).where(eq(posts.id, postId));

            const result = await resolver.resolve({
                actor: publicGuest(),
                entityType: SlugRedirectEntityTypeEnum.POST,
                slug: `hos3080-old-${uid}`,
                ctx
            });
            expect(result.data).toBeNull();
        });
    });
});
