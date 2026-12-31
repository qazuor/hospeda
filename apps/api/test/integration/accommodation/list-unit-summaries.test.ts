/**
 * HOS-55 U6.3: the public list with complexes, through the real route and database: the family
 * filter, the closed list of fields, what must never leave, and the number of queries per page.
 */
import { accommodations, accommodationUnitGroups, accommodationUnits, eq, getDb } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { hasPublicMultiUnitListings } from '../../../src/routes/ai/protected/search-chat.family';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

const URL = '/api/v1/public/accommodations';
const PRIVATE = {
    unit: 'Unidad interna de la abuela',
    draftGroup: 'Grupo sin publicar',
    street: 'Calle Privada 742'
} as const;

let app: ReturnType<typeof initApp>;
let common: SeededPublicAccommodation;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    clearCache();
    common = await seedPublicAccommodation({ name: 'Common listing' });
});
afterEach(() => {
    vi.restoreAllMocks();
});
afterAll(async () => {
    await testDb.teardown();
});

/** Seeds a published complex: one group of 12 units for 4, plus a group with a draft unit. */
async function seedComplex(name: string): Promise<string> {
    const { id } = await seedPublicAccommodation({
        name,
        ownerId: common.ownerId,
        destinationId: common.destinationId
    });
    await getDb()
        .update(accommodations)
        .set({
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            plannedUnitCount: 97,
            location: {
                country: 'AR',
                street: PRIVATE.street,
                coordinates: { lat: '-32.484321', long: '-58.234321' }
            }
        } as Partial<typeof accommodations.$inferInsert>)
        .where(eq(accommodations.id, id));
    const groups = await getDb()
        .insert(accommodationUnitGroups)
        .values([
            { accommodationId: id, name: 'Cabaña para 4', capacity: 4, priceMinor: 5_000_000 },
            {
                accommodationId: id,
                name: PRIVATE.draftGroup,
                capacity: 9,
                priceMinor: 100,
                sortOrder: -1
            }
        ])
        .returning({ id: accommodationUnitGroups.id });
    const [open, draft] = groups;
    if (!open || !draft) throw new Error('groups were not inserted');
    await getDb()
        .insert(accommodationUnits)
        .values([
            ...Array.from({ length: 12 }, (_, index) => ({
                accommodationId: id,
                unitGroupId: open.id,
                name: `${PRIVATE.unit} ${index}`,
                status: 'PUBLISHED' as const
            })),
            { accommodationId: id, unitGroupId: draft.id, name: `${PRIVATE.unit} draft` }
        ]);
    return id;
}

async function list(query = '') {
    clearCache();
    const res = await app.request(`${URL}${query}`, {
        headers: { 'user-agent': 'vitest', accept: 'application/json' }
    });
    const text = await res.text();
    const body = JSON.parse(text) as { data?: { items: Record<string, unknown>[] } };
    return { status: res.status, text, items: body.data?.items ?? [] };
}

/** Runs one list request and counts the statements it sends to the database. */
async function countStatements(query: string): Promise<number> {
    const spy = vi.spyOn(Client.prototype, 'query');
    const { status } = await list(query);
    const statements = spy.mock.calls.length;
    spy.mockRestore();
    expect(status).toBe(200);
    return statements;
}

describe('GET /public/accommodations with complexes (HOS-55)', () => {
    it('AC-11.5: family splits the list, and an unknown value is a 400', async () => {
        const complex = await seedComplex('Complex');

        const ids = async (query: string) => (await list(query)).items.map(({ id }) => id).sort();

        expect(await ids('?family=SINGLE')).toEqual([common.id]);
        expect(await ids('?family=MULTI')).toEqual([complex]);
        expect(await ids('')).toEqual([common.id, complex].sort());
        expect((await list('?family=COMPLEX')).status).toBe(400);
    });

    it('AC-11.12: the complex says 48 places for 20 people and does not match 49', async () => {
        await seedComplex('Complex');

        const { items } = await list('?minGuests=20');

        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            unitCount: 12,
            fromPriceSaleMode: 'UNIT',
            matchedPlaces: 48
        });
        expect(items[0]?.unitGroupSummaries).toStrictEqual([
            { name: 'Cabaña para 4', price: 50_000, saleMode: 'UNIT' }
        ]);
        expect((await list('?minGuests=49')).items).toEqual([]);
    });

    it('the AI search sees a complex exactly when the list does (HOS-4096)', async () => {
        const actor = { id: common.ownerId, roles: [RoleEnum.USER], permissions: [] };
        expect(await hasPublicMultiUnitListings({ actor })).toBe(false);

        const complex = await seedComplex('Complex');
        expect((await list('?family=MULTI')).items).toHaveLength(1);
        expect(await hasPublicMultiUnitListings({ actor })).toBe(true);

        await getDb()
            .update(accommodationUnits)
            .set({ status: 'DRAFT' })
            .where(eq(accommodationUnits.accommodationId, complex));
        expect((await list('?family=MULTI')).items).toEqual([]);
        expect(await hasPublicMultiUnitListings({ actor })).toBe(false);
    });

    it('leaks no internal name, unpublished group, planned count or exact address', async () => {
        await seedComplex('Complex');

        const { text, items } = await list('?family=MULTI');

        expect(items).toHaveLength(1);
        for (const secret of [...Object.values(PRIVATE), '-32.484321', 'plannedUnitCount']) {
            expect(text).not.toContain(secret);
        }
    });

    it('a common listing has the same payload with and without complexes around', async () => {
        const alone = (await list()).items[0];
        await seedComplex('Complex');

        const beside = (await list()).items.find(({ id }) => id === common.id);

        expect(beside).toStrictEqual(alone);
        for (const field of [
            'family',
            'unitNoun',
            'unitCount',
            'unitGroupSummaries',
            'fromPriceSaleMode',
            'matchedPlaces'
        ]) {
            expect(alone).not.toHaveProperty(field);
        }
    });

    it('adds one query per page, whatever the number of complexes', async () => {
        await seedComplex('Complex 1');
        await list(); // warms the caches that live as long as the process
        const commonPage = await countStatements('?family=SINGLE');
        const oneComplex = await countStatements('?family=MULTI');
        await seedComplex('Complex 2');
        await seedComplex('Complex 3');
        const threeComplexes = await countStatements('?family=MULTI');

        expect(commonPage).toBeGreaterThan(0);
        expect(oneComplex).toBe(commonPage + 1);
        expect(threeComplexes).toBe(oneComplex);
    });
});
