/**
 * HOS-55 U6.4: similar, by-destination and by-owner through their real routes and database. The family
 * filter splits the listings, a complex without operative units stays out, and the unit fields
 * are the ones the public list answers for the same complex.
 */
import { accommodations, accommodationUnitGroups, accommodationUnits, eq, getDb } from '@repo/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

const BASE = '/api/v1/public/accommodations';
const UNIT_FIELDS = [
    'family',
    'unitNoun',
    'unitCount',
    'unitGroupSummaries',
    'fromPriceSaleMode',
    'matchedPlaces'
];

type Item = Record<string, unknown> & { readonly id: string };

let app: ReturnType<typeof initApp>;
/** The listing whose similar ones are asked for. */
let source: SeededPublicAccommodation;
let ids: { readonly common: string; readonly complex: string; readonly hotel: string };

/** Seeds a complex or hotel with one group of two units for 4 people. */
async function seedMulti(
    family: 'COMPLEX' | 'HOTEL',
    status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED'
): Promise<string> {
    const { ownerId, destinationId } = source;
    const { id } = await seedPublicAccommodation({ ownerId, destinationId });
    await getDb()
        .update(accommodations)
        .set({ family, unitNoun: 'CABIN', price: { price: 50_000, currency: 'ARS' } } as Partial<
            typeof accommodations.$inferInsert
        >)
        .where(eq(accommodations.id, id));
    const [group] = await getDb()
        .insert(accommodationUnitGroups)
        .values({ accommodationId: id, name: 'Para 4', capacity: 4, priceMinor: 5_000_000 })
        .returning({ id: accommodationUnitGroups.id });
    if (!group) throw new Error('The unit group was not inserted');
    await getDb()
        .insert(accommodationUnits)
        .values(
            ['Coral', 'Ceibo'].map((name) => ({
                accommodationId: id,
                unitGroupId: group.id,
                name,
                status
            }))
        );
    return id;
}

/** Asks one public path and returns its status and items. */
async function ask(path: string, base: string = BASE): Promise<{ status: number; items: Item[] }> {
    clearCache();
    const res = await app.request(`${base}${path}`, {
        headers: { 'user-agent': 'vitest', accept: 'application/json' }
    });
    const { data } = (await res.json()) as {
        data?: Item[] | { items?: Item[]; accommodations?: Item[] };
    };
    const items = Array.isArray(data) ? data : (data?.items ?? data?.accommodations ?? []);
    return { status: res.status, items };
}

/** Checks that a route answers the unit fields and "Desde" of the list, and none if common. */
async function expectListFields(items: readonly Item[]): Promise<void> {
    const pick = (from: readonly Item[], id: string) => {
        const item = from.find((candidate) => candidate.id === id);
        if (!item) throw new Error('The listing is missing');
        return Object.fromEntries(
            [...UNIT_FIELDS, 'price'].flatMap((key) => (key in item ? [[key, item[key]]] : []))
        );
    };
    const list = (await ask('')).items;

    for (const id of [ids.complex, ids.hotel]) {
        expect(pick(items, id)).toEqual(pick(list, id));
        expect(pick(items, id)).toMatchObject({
            unitNoun: 'CABIN',
            unitCount: 2,
            matchedPlaces: 8,
            price: { price: 50_000, currency: 'ARS' }
        });
    }
    const common = items.find(({ id }) => id === ids.common);
    expect(Object.keys(common ?? {})).not.toHaveLength(0);
    for (const key of UNIT_FIELDS) expect(common).not.toHaveProperty(key);
}

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});

beforeEach(async () => {
    await testDb.clean();
    source = await seedPublicAccommodation();
    const { ownerId, destinationId } = source;
    ids = {
        common: (await seedPublicAccommodation({ ownerId, destinationId })).id,
        complex: await seedMulti('COMPLEX'),
        hotel: await seedMulti('HOTEL')
    };
    await seedMulti('COMPLEX', 'DRAFT');
});

afterAll(async () => {
    await testDb.teardown();
});

describe.each([
    ['similar', () => `/${source.id}/similar`],
    ['by-destination', () => `/destination/${source.destinationId}`]
])('%s with complexes and hotels (HOS-55 U6.4)', (_route, path) => {
    it('family splits the listings, absent brings all, and an unknown value is a 400', async () => {
        const found = async (query: string) =>
            (await ask(`${path()}${query}`)).items
                .map(({ id }) => id)
                .filter((id) => id !== source.id)
                .sort();

        expect(await found('?family=SINGLE')).toEqual([ids.common]);
        expect(await found('?family=MULTI')).toEqual([ids.complex, ids.hotel].sort());
        expect(await found('')).toEqual([ids.common, ids.complex, ids.hotel].sort());
        expect((await ask(`${path()}?family=HOUSE`)).status).toBe(400);
    });

    it('answers the same unit fields and "Desde" as the public list', async () => {
        await expectListFields((await ask(path())).items);
    });
});

describe('the other listings of the owner (HOS-55 U9.9)', () => {
    it('answers the same unit fields and "Desde" as the public list', async () => {
        const { status, items } = await ask(
            `/${source.ownerId}/accommodations`,
            '/api/v1/public/users'
        );

        expect(status).toBe(200);
        expect(items.map(({ id }) => id).sort()).toEqual(
            [source.id, ids.common, ids.complex, ids.hotel].sort()
        );
        await expectListFields(items);
    });
});
