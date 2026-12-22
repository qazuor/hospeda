/**
 * Integration tests for the SeoEditor `seoI18n` write (HOS-3201), against a
 * real PostgreSQL database.
 *
 * - The race, for destination, event and post: a translated locale filled by
 *   an AI batch AFTER the editor loaded the page is neither overwritten nor
 *   recorded as MANUAL when the editor saves the other locale.
 * - Atomicity: when the MANUAL meta write fails after the service update, the
 *   whole edit rolls back, and a retry writes the value AND its meta.
 * - The row lock: a concurrent write on the row waits from the locked read
 *   until the commit, sampled before and after the helper's update.
 * - A forgotten `ctx`, under the API pool's session timeouts (HOS-2781): the
 *   orphan update's `lock_timeout` fails it, the whole edit rolls back, and the
 *   pool keeps serving requests.
 * - The protected destination tier no longer accepts `seoI18n` at all.
 */
import { destinations, eq, events, getDb, posts, sql } from '@repo/db';
import {
    EventCategoryEnum,
    EventDatePrecisionEnum,
    PermissionEnum,
    PostCategoryEnum,
    RoleEnum
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/services/translation/translation-pair-writer', async (importOriginal) => {
    const original =
        await importOriginal<
            typeof import('../../../src/services/translation/translation-pair-writer')
        >();
    return { ...original, writeTranslationPairs: vi.fn(original.writeTranslationPairs) };
});

// This suite uses the explicit test-only mock-actor headers.
delete process.env.CI;

const { initApp } = await import('../../../src/app');
const { validateApiEnv } = await import('../../../src/utils/env');
const { writeTranslationPairs } = await import(
    '../../../src/services/translation/translation-pair-writer'
);
const { updateWithStaffSeoI18n } = await import(
    '../../../src/services/translation/staff-seo-i18n-pairs'
);
const { DATABASE_SESSION_TIMEOUTS_MS } = await import('../../../src/utils/env-config-helpers');
const { createTestUser } = await import('../../e2e/setup/seed-helpers');
const { testDb } = await import('../../e2e/setup/test-database');

const ES_SEO = {
    title: 'Colón, Entre Ríos: playas, termas y mucho más',
    description:
        'Planificá tu viaje a Colón: playas de río, termas, el parque nacional y dónde alojarte cerca del río.'
};
const EN_TYPED_TITLE = 'Colón: river beaches and hot springs in Entre Ríos';
const PT_AI_TITLE = 'Colón, Entre Ríos: praias, termas e muito mais';
const NONEXISTENT_ID = 'a0000000-0000-4000-8000-000000000001';

type Entity = 'destination' | 'event' | 'post';

const staffActor = {
    id: '',
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.DESTINATION_UPDATE,
        PermissionEnum.DESTINATION_VIEW_ALL,
        PermissionEnum.EVENT_UPDATE,
        PermissionEnum.EVENT_VIEW_ALL,
        PermissionEnum.POST_UPDATE,
        PermissionEnum.POST_VIEW_ALL
    ]
};

function headers(): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-id': staffActor.id,
        'x-mock-actor-role': staffActor.roles.join(','),
        'x-mock-actor-permissions': JSON.stringify(staffActor.permissions)
    };
}

function suffix(): string {
    return `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}

async function seedDestination(): Promise<string> {
    const ts = suffix();
    const [row] = await getDb()
        .insert(destinations)
        .values({
            slug: `hos3201-seo-${ts}`,
            name: `HOS-3201 SEO ${ts}`,
            summary: 'Destination for the SeoEditor integration test.',
            description: 'Description for the SeoEditor integration test destination.',
            destinationType: 'CITY',
            path: `/test/hos3201-seo-${ts}`,
            pathIds: '',
            level: 4,
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE',
            moderationState: 'APPROVED',
            location: { coordinates: { lat: '-32.22', long: '-58.14' } },
            seo: ES_SEO
        })
        .returning({ id: destinations.id });
    if (!row) throw new Error('seedDestination: insert returned no row');
    return row.id;
}

async function seedEvent(): Promise<string> {
    const ts = suffix();
    const [row] = await getDb()
        .insert(events)
        .values({
            slug: `hos3201-seo-event-${ts}`,
            name: `HOS-3201 SEO event ${ts}`,
            summary: 'Event for the SeoEditor integration test.',
            description: 'Event description for the SeoEditor integration test.',
            category: EventCategoryEnum.MUSIC,
            date: {
                start: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                precision: EventDatePrecisionEnum.EXACT
            },
            authorId: staffActor.id,
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE',
            moderationState: 'APPROVED',
            seo: ES_SEO
        })
        .returning({ id: events.id });
    if (!row) throw new Error('seedEvent: insert returned no row');
    return row.id;
}

async function seedPost(): Promise<string> {
    const ts = suffix();
    const [row] = await getDb()
        .insert(posts)
        .values({
            slug: `hos3201-seo-post-${ts}`,
            category: PostCategoryEnum.CULTURE,
            title: `HOS-3201 SEO post ${ts}`,
            summary: 'Post for the SeoEditor integration test.',
            content: `Post content for the SeoEditor integration test. ${'x'.repeat(100)}`,
            authorId: staffActor.id,
            visibility: 'PUBLIC',
            lifecycleState: 'ACTIVE',
            moderationState: 'APPROVED',
            seo: ES_SEO
        })
        .returning({ id: posts.id });
    if (!row) throw new Error('seedPost: insert returned no row');
    return row.id;
}

const ENTITIES = {
    destination: { seed: seedDestination, table: destinations, base: 'destinations' },
    event: { seed: seedEvent, table: events, base: 'events' },
    post: { seed: seedPost, table: posts, base: 'posts' }
} as const;

async function readStored({
    entity,
    id
}: {
    readonly entity: Entity;
    readonly id: string;
}): Promise<{
    readonly seoI18n: unknown;
    readonly translationMeta: Record<string, Record<string, { autoTranslated?: boolean }>>;
}> {
    const { table } = ENTITIES[entity];
    const [row] = await getDb()
        .select({ seoI18n: table.seoI18n, translationMeta: table.translationMeta })
        .from(table)
        .where(eq(table.id, id));
    return {
        seoI18n: row?.seoI18n ?? null,
        translationMeta: (row?.translationMeta ?? {}) as Record<
            string,
            Record<string, { autoTranslated?: boolean }>
        >
    };
}

describe('SeoEditor seoI18n write (HOS-3201)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(async () => {
        await testDb.setup();
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    beforeEach(async () => {
        const user = await createTestUser({
            email: `hos3201-${crypto.randomUUID()}@example.test`,
            slug: `hos3201-${crypto.randomUUID()}`
        });
        staffActor.id = user.id;
    });

    afterEach(async () => {
        vi.mocked(writeTranslationPairs).mockClear();
        await testDb.clean();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    it.each([
        'destination',
        'event',
        'post'
    ] as const)('%s: saving en never overwrites, nor records as MANUAL, a pt the batch filled after the page loaded', async (entity) => {
        // Arrange: the editor loads the page with pt empty, then the batch fills pt.
        const id = await ENTITIES[entity].seed();
        await writeTranslationPairs({
            entityType: entity,
            entityId: id,
            writes: [
                {
                    field: 'seoTitle',
                    locale: 'pt',
                    value: PT_AI_TITLE,
                    origin: 'ai',
                    sourceHash: 'a'.repeat(64),
                    provider: 'stub',
                    model: 'stub-model'
                }
            ]
        });

        // Act: the SeoEditor saves en, sending only the pair the editor changed.
        const res = await app.request(`/api/v1/admin/${ENTITIES[entity].base}/${id}`, {
            method: 'PATCH',
            headers: headers(),
            body: JSON.stringify({ seoI18n: { en: { title: EN_TYPED_TITLE } } })
        });

        // Assert
        expect(res.status).toBe(200);
        const stored = await readStored({ entity, id });
        expect(stored.seoI18n).toEqual({
            en: { title: EN_TYPED_TITLE },
            pt: { title: PT_AI_TITLE }
        });
        expect(stored.translationMeta.seoTitle?.pt?.autoTranslated).toBe(true);
        expect(stored.translationMeta.seoTitle?.en?.autoTranslated).toBe(false);
    });

    it('rolls the whole edit back when the MANUAL meta write fails, and a retry writes both', async () => {
        // Arrange
        const id = await seedDestination();
        vi.mocked(writeTranslationPairs).mockRejectedValueOnce(new Error('meta write failed'));
        const request = () =>
            app.request(`/api/v1/admin/destinations/${id}`, {
                method: 'PATCH',
                headers: headers(),
                body: JSON.stringify({ seoI18n: { en: { title: EN_TYPED_TITLE } } })
            });

        // Act: the first attempt fails after the service update ran.
        const failed = await request();

        // Assert: nothing was kept, so the value is not left without meta.
        expect(failed.status).toBe(500);
        const afterFailure = await readStored({ entity: 'destination', id });
        expect(afterFailure.seoI18n).toBeNull();
        expect(afterFailure.translationMeta.seoTitle).toBeUndefined();

        // Act: the editor retries.
        const retried = await request();

        // Assert: the retry diffs against the untouched row and writes value + meta.
        expect(retried.status).toBe(200);
        const afterRetry = await readStored({ entity: 'destination', id });
        expect(afterRetry.seoI18n).toEqual({ en: { title: EN_TYPED_TITLE } });
        expect(afterRetry.translationMeta.seoTitle?.en?.autoTranslated).toBe(false);
    });

    it('holds the row lock from the read to the commit: a concurrent write waits before and after the update', async () => {
        // Arrange
        const id = await seedDestination();
        let concurrentDone = false;
        let concurrent: Promise<void> | undefined;
        let blockedBeforeTheUpdate = false;
        let blockedAfterTheUpdate = false;

        // Act: while the helper holds the row, another connection tries to write
        // it; it is sampled before the helper's update and again after it, with
        // the transaction still open.
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: id,
            body: { seoI18n: { en: { title: EN_TYPED_TITLE } } },
            update: async ({ data, ctx }) => {
                concurrent = (async () => {
                    await getDb()
                        .update(destinations)
                        .set({ summary: 'Concurrent writer summary for the HOS-3201 lock test.' })
                        .where(eq(destinations.id, id));
                    concurrentDone = true;
                })();
                await new Promise((resolve) => setTimeout(resolve, 500));
                blockedBeforeTheUpdate = !concurrentDone;
                const tx = ctx?.tx;
                if (!tx) throw new Error('expected a transaction context');
                const [row] = await tx
                    .update(destinations)
                    .set({ seoI18n: data.seoI18n as never })
                    .where(eq(destinations.id, id))
                    .returning();
                await new Promise((resolve) => setTimeout(resolve, 500));
                blockedAfterTheUpdate = !concurrentDone;
                return { data: row as never };
            }
        });
        await concurrent;

        // Assert: it waited for the commit, then went through.
        expect(result.error).toBeUndefined();
        expect(blockedBeforeTheUpdate).toBe(true);
        expect(blockedAfterTheUpdate).toBe(true);
        expect(concurrentDone).toBe(true);
    });

    it("a forgotten ctx, under the API pool's session timeouts, fails and rolls back whole, and the pool keeps working", async () => {
        // Arrange: the test pool sets no session timeouts, so the orphan's
        // connection gets the API pool's lock_timeout by hand (HOS-2781).
        const { lock_timeout, idle_in_transaction_session_timeout } = DATABASE_SESSION_TIMEOUTS_MS;
        // The outcome below holds only while the orphan's lock wait ends first.
        expect(lock_timeout).toBeLessThan(idle_in_transaction_session_timeout);
        const id = await seedDestination();
        const startedAt = Date.now();

        // Act: an update callback that ignores ctx writes on ANOTHER connection,
        // which waits on the helper's row lock while the helper's session idles.
        const forgotten = updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: id,
            body: { seoI18n: { en: { title: EN_TYPED_TITLE } } },
            update: async ({ data }) => {
                const rows = await getDb().transaction(async (orphan) => {
                    await orphan.execute(
                        sql`SET LOCAL lock_timeout = ${sql.raw(String(lock_timeout))}`
                    );
                    return orphan
                        .update(destinations)
                        .set({ seoI18n: data.seoI18n as never })
                        .where(eq(destinations.id, id))
                        .returning();
                });
                return { data: rows[0] as never };
            }
        });

        // Assert: the orphan's lock wait times out, so the call fails, not hangs.
        await expect(forgotten).rejects.toThrow();
        const elapsed = Date.now() - startedAt;
        expect(elapsed).toBeGreaterThanOrEqual(lock_timeout - 1_000);
        expect(elapsed).toBeLessThan(lock_timeout + 10_000);

        // Assert: nothing was kept, neither the value nor a meta.
        const stored = await readStored({ entity: 'destination', id });
        expect(stored.seoI18n).toBeNull();
        expect(stored.translationMeta.seoTitle).toBeUndefined();

        // Assert: the pool is not poisoned, the next requests go through.
        for (let attempt = 0; attempt < 3; attempt++) {
            const next = await app.request(`/api/v1/admin/destinations/${id}`, {
                method: 'PATCH',
                headers: headers(),
                body: JSON.stringify({ seoI18n: { pt: { title: `${PT_AI_TITLE} ${attempt}` } } })
            });
            expect(next.status).toBe(200);
        }
        const repaired = await readStored({ entity: 'destination', id });
        expect(repaired.translationMeta.seoTitle?.pt?.autoTranslated).toBe(false);
    }, 40_000);

    it('answers 404 for a missing destination, writing nothing', async () => {
        // Act
        const res = await app.request(`/api/v1/admin/destinations/${NONEXISTENT_ID}`, {
            method: 'PATCH',
            headers: headers(),
            body: JSON.stringify({ seoI18n: { en: { title: EN_TYPED_TITLE } } })
        });

        // Assert
        expect(res.status).toBe(404);
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });

    it('returns a refused update as the service error, through the real transaction wrapper', async () => {
        // Arrange
        const id = await seedDestination();
        const refused = { error: { code: 'VALIDATION_ERROR', message: 'Refused by a rule' } };

        // Act: the update runs in the transaction, then answers a business-rule error.
        const result = await updateWithStaffSeoI18n({
            entityType: 'destination',
            entityId: id,
            body: { seoI18n: { en: { title: EN_TYPED_TITLE } } },
            update: async ({ data, ctx }) => {
                const tx = ctx?.tx;
                if (!tx) throw new Error('expected a transaction context');
                await tx
                    .update(destinations)
                    .set({ seoI18n: data.seoI18n as never })
                    .where(eq(destinations.id, id));
                return refused as never;
            }
        });

        // Assert: the error comes back as is, and the write it made rolled back.
        expect(result).toBe(refused);
        expect((await readStored({ entity: 'destination', id })).seoI18n).toBeNull();
        expect(writeTranslationPairs).not.toHaveBeenCalled();
    });

    it.each([
        ['PATCH', 'patch'],
        ['PUT', 'update']
    ])('the protected %s refuses seoI18n and leaves the column untouched', async (method) => {
        // Arrange
        const id = await seedDestination();

        // Act
        const res = await app.request(`/api/v1/protected/destinations/${id}`, {
            method,
            headers: headers(),
            body: JSON.stringify({ seoI18n: { en: { title: EN_TYPED_TITLE } } })
        });

        // Assert
        expect(res.status).toBe(400);
        expect((await readStored({ entity: 'destination', id })).seoI18n).toBeNull();

        // Control: the same route still accepts a body without seoI18n, so the
        // 400 above is about seoI18n and nothing else.
        const control = await app.request(`/api/v1/protected/destinations/${id}`, {
            method,
            headers: headers(),
            body: JSON.stringify({ summary: 'Updated summary for the HOS-3201 control request.' })
        });
        expect(control.status).toBe(200);
    });
});
