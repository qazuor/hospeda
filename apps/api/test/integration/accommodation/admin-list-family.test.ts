/**
 * HOS-4047 (AC-19.1): the category filter of the admin list through the real route and database.
 */
import { accommodations, accommodationUnitGroups, accommodationUnits, eq, getDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

let app: ReturnType<typeof initApp>;
let common: SeededPublicAccommodation;

/** Seeds a complex or hotel with two published units and a draft one. */
async function seedWithUnits(family: 'COMPLEX' | 'HOTEL'): Promise<string> {
    const { id } = await seedPublicAccommodation({
        name: family,
        ownerId: common.ownerId,
        destinationId: common.destinationId
    });
    await getDb()
        .update(accommodations)
        .set({ family, unitNoun: family === 'HOTEL' ? 'ROOM' : 'CABIN' })
        .where(eq(accommodations.id, id));
    const [group] = await getDb()
        .insert(accommodationUnitGroups)
        .values({ accommodationId: id, name: 'Para 4', capacity: 4, priceMinor: 5_000_000 })
        .returning({ id: accommodationUnitGroups.id });
    if (!group) throw new Error('group was not inserted');
    const unit = { accommodationId: id, unitGroupId: group.id };
    await getDb()
        .insert(accommodationUnits)
        .values([
            { ...unit, name: 'Uno', status: 'PUBLISHED' },
            { ...unit, name: 'Dos', status: 'PUBLISHED' },
            { ...unit, name: 'Tres' }
        ]);
    return id;
}

async function list(query: string) {
    const res = await app.request(`/api/v1/admin/accommodations${query}`, {
        headers: {
            'user-agent': 'vitest',
            accept: 'application/json',
            'x-mock-actor-id': common.ownerId,
            'x-mock-actor-role': RoleEnum.ADMIN,
            'x-mock-actor-permissions': JSON.stringify([
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.ACCOMMODATION_VIEW_ALL
            ])
        }
    });
    const body = (await res.json()) as {
        data?: { items: Record<string, unknown>[]; pagination: { total: number } };
    };
    return {
        status: res.status,
        items: body.data?.items ?? [],
        total: body.data?.pagination.total
    };
}

beforeAll(async () => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    common = await seedPublicAccommodation({ name: 'Common listing' });
});
afterAll(async () => {
    await testDb.clean();
    await testDb.teardown();
    vi.unstubAllEnvs();
});

describe('GET /admin/accommodations by category (HOS-55)', () => {
    it('returns only the category asked, with its units, one page at a time', async () => {
        const first = await seedWithUnits('COMPLEX');
        const second = await seedWithUnits('COMPLEX');
        const hotel = await seedWithUnits('HOTEL');

        const page = await list('?family=COMPLEX&page=1&pageSize=1');
        expect(page).toMatchObject({ status: 200, total: 2 });
        expect(page.items).toEqual([
            expect.objectContaining({ family: 'COMPLEX', unitNoun: 'CABIN', unitCount: 2 })
        ]);

        const ids = async (query: string) => (await list(query)).items.map(({ id }) => id).sort();
        expect(await ids('?family=COMPLEX')).toEqual([first, second].sort());
        expect(await ids('?family=HOTEL')).toEqual([hotel]);
        expect(await ids('?family=SINGLE')).toEqual([common.id]);
        expect(await ids('')).toEqual([common.id, first, second, hotel].sort());

        const sorted = await list('?sort=family:asc');
        expect(sorted.items.map(({ family }) => family)).toEqual([
            'COMPLEX',
            'COMPLEX',
            'HOTEL',
            undefined
        ]);
    });

    it('answers a common listing the same with and without complexes around', async () => {
        const [alone] = (await list('')).items;
        await seedWithUnits('COMPLEX');

        const beside = (await list('')).items.find(({ id }) => id === common.id);

        expect(alone).toHaveProperty('id', common.id);
        expect(beside).toStrictEqual(alone);
        expect(alone).not.toHaveProperty('unitCount');
    });
});
