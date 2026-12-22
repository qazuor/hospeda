/**
 * Integration tests for the SeoEditor `seoI18n` write (HOS-3201), against a
 * real PostgreSQL database.
 *
 * - The race: a translated locale filled by an AI batch AFTER the editor loaded
 *   the page is neither overwritten nor recorded as MANUAL when the editor
 *   saves the other locale.
 * - Atomicity: when the MANUAL meta write fails after the service update, the
 *   whole edit rolls back, and a retry writes the value AND its meta.
 * - The protected destination tier no longer accepts `seoI18n` at all.
 */
import { destinations, eq, getDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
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

const staffActor = {
    id: '',
    roles: [RoleEnum.ADMIN],
    permissions: [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ACCESS_API_ADMIN,
        PermissionEnum.DESTINATION_UPDATE,
        PermissionEnum.DESTINATION_VIEW_ALL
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

async function seedDestination(): Promise<string> {
    const ts = `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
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

async function readStored(id: string): Promise<{
    readonly seoI18n: unknown;
    readonly translationMeta: Record<string, Record<string, { autoTranslated?: boolean }>>;
}> {
    const [row] = await getDb()
        .select({ seoI18n: destinations.seoI18n, translationMeta: destinations.translationMeta })
        .from(destinations)
        .where(eq(destinations.id, id));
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

    it('saving en never overwrites, nor records as MANUAL, a pt the batch filled after the page loaded', async () => {
        // Arrange: the editor loads the page with pt empty, then the batch fills pt.
        const id = await seedDestination();
        await writeTranslationPairs({
            entityType: 'destination',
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
        const res = await app.request(`/api/v1/admin/destinations/${id}`, {
            method: 'PATCH',
            headers: headers(),
            body: JSON.stringify({ seoI18n: { en: { title: EN_TYPED_TITLE } } })
        });

        // Assert
        expect(res.status).toBe(200);
        const stored = await readStored(id);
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
        const afterFailure = await readStored(id);
        expect(afterFailure.seoI18n).toBeNull();
        expect(afterFailure.translationMeta.seoTitle).toBeUndefined();

        // Act: the editor retries.
        const retried = await request();

        // Assert: the retry diffs against the untouched row and writes value + meta.
        expect(retried.status).toBe(200);
        const afterRetry = await readStored(id);
        expect(afterRetry.seoI18n).toEqual({ en: { title: EN_TYPED_TITLE } });
        expect(afterRetry.translationMeta.seoTitle?.en?.autoTranslated).toBe(false);
    });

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
        expect((await readStored(id)).seoI18n).toBeNull();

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
