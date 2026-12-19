/**
 * HOS-3154: `GET /api/v1/public/destinations` must never serve a destination
 * the public cannot see. A department that is PENDING moderation, PRIVATE,
 * DRAFT, INACTIVE or soft-deleted stays out of the list, its total, and an
 * `ancestorId` read of its province. The approved department is the control:
 * it proves the rows exist and the list does serve departments.
 */
import { randomUUID } from 'node:crypto';
import { destinations, getDb } from '@repo/db';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

type DestinationInsert = typeof destinations.$inferInsert;

const PUBLIC_STATE = {
    moderationState: 'APPROVED',
    visibility: 'PUBLIC',
    lifecycleState: 'ACTIVE'
} as const satisfies Partial<DestinationInsert>;

/** Every hidden state, keyed by the slug suffix of its department. */
const HIDDEN: Readonly<Record<string, Partial<DestinationInsert>>> = {
    pending: { moderationState: 'PENDING' },
    private: { visibility: 'PRIVATE' },
    draft: { lifecycleState: 'DRAFT' },
    inactive: { lifecycleState: 'INACTIVE' },
    deleted: { deletedAt: new Date('2026-12-01T00:00:00Z') }
};

interface Seeded {
    readonly provinceId: string;
    readonly slugs: { readonly visible: string; readonly hidden: readonly string[] };
}

async function seedProvinceWithDepartments(): Promise<Seeded> {
    const suffix = randomUUID().slice(0, 8);
    const base = (slug: string) => ({
        slug,
        name: slug,
        summary: 'Destination seeded for the public floor integration test.',
        description: 'Destination seeded for the public floor integration test.',
        location: {
            country: 'Argentina',
            state: 'ER',
            coordinates: { lat: '-32.48', long: '-58.23' }
        }
    });
    const provinceSlug = `floor-province-${suffix}`;
    const [province] = await getDb()
        .insert(destinations)
        .values({
            ...base(provinceSlug),
            ...PUBLIC_STATE,
            destinationType: 'PROVINCE',
            path: `/${provinceSlug}`,
            pathIds: '',
            level: 2
        })
        .returning({ id: destinations.id });
    if (!province) throw new Error('province seed returned no row');

    const department = (slug: string, state: Partial<DestinationInsert>) => ({
        ...base(slug),
        ...PUBLIC_STATE,
        ...state,
        destinationType: 'DEPARTMENT' as const,
        path: `/${provinceSlug}/${slug}`,
        pathIds: province.id,
        level: 3
    });
    const visible = `floor-dept-visible-${suffix}`;
    const hidden = Object.keys(HIDDEN).map((key) => `floor-dept-${key}-${suffix}`);
    await getDb()
        .insert(destinations)
        .values([
            department(visible, {}),
            ...Object.values(HIDDEN).map((state, index) => department(hidden[index] ?? '', state))
        ]);
    return { provinceId: province.id, slugs: { visible, hidden } };
}

describe('GET /destinations — public read floor (HOS-3154)', () => {
    let app: ReturnType<typeof initApp>;
    let seeded: Seeded;
    const base = '/api/v1/public/destinations';

    async function listSlugs(query: string) {
        const res = await app.request(`${base}?${query}`, { headers: { 'user-agent': 'vitest' } });
        expect(res.status).toBe(200);
        const body = await res.json();
        return {
            slugs: body.data.items.map((item: { slug: string }) => item.slug) as string[],
            total: body.data.pagination.total as number
        };
    }

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        clearCache();
        validateApiEnv();
        app = initApp();
    });

    beforeEach(async () => {
        seeded = await seedProvinceWithDepartments();
    });

    afterEach(async () => {
        await testDb.clean();
        clearCache();
    });

    afterAll(async () => {
        await testDb.teardown();
    });

    it('lists only the approved, public, active, live department', async () => {
        // Act
        const { slugs, total } = await listSlugs('destinationType=DEPARTMENT&pageSize=50');

        // Assert
        expect(slugs).toEqual([seeded.slugs.visible]);
        expect(total).toBe(1);
    });

    it('keeps every hidden department out of the unfiltered list', async () => {
        // Act
        const { slugs } = await listSlugs('pageSize=50');

        // Assert
        expect(slugs).toContain(seeded.slugs.visible);
        for (const hidden of seeded.slugs.hidden) {
            expect(slugs).not.toContain(hidden);
        }
    });

    it('keeps every hidden department out of an ancestorId read of its province', async () => {
        // Act
        const { slugs, total } = await listSlugs(`ancestorId=${seeded.provinceId}&pageSize=50`);

        // Assert
        expect(slugs).toEqual([seeded.slugs.visible]);
        expect(total).toBe(1);
    });
});
