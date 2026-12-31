/**
 * HOS-55 (AC-11.10): the comparison with a complex, through the real route and database: the same
 * unit fields as the public list, nothing internal, one query more whatever the number of
 * complexes, and a common listing that only adds its capacity, and only beside a complex. Only the plan gate is replaced.
 */
import { accommodations, accommodationUnitGroups, accommodationUnits, eq, getDb } from '@repo/db';
import { RoleEnum } from '@repo/schemas';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const gate = vi.hoisted(() => vi.fn());
vi.mock('../../../src/utils/listing-access/user-gate', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/listing-access/user-gate')>()),
    enforceUserGate: gate
}));

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };
const UNIT_FIELDS = [
    'family',
    'unitNoun',
    'unitCount',
    'unitGroupSummaries',
    'fromPriceSaleMode',
    'matchedPlaces'
] as const;
const SECRET = 'Unidad interna de la abuela';

let app: ReturnType<typeof initApp>;
let common: SeededPublicAccommodation;
let other: SeededPublicAccommodation;

/** Seeds a published complex with three cabins for 6 and a cheaper dorm sold by the bed. */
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
            extraInfo: { capacity: 6, bedrooms: 3 }
        } as Partial<typeof accommodations.$inferInsert>)
        .where(eq(accommodations.id, id));
    const groups = await getDb()
        .insert(accommodationUnitGroups)
        .values([
            { accommodationId: id, name: 'Cabaña para 6', capacity: 6, priceMinor: 5_000_000 },
            {
                accommodationId: id,
                name: 'Dormi',
                capacity: 1,
                priceMinor: 900_000,
                saleMode: 'BED',
                sortOrder: 1
            }
        ])
        .returning({ id: accommodationUnitGroups.id });
    await getDb()
        .insert(accommodationUnits)
        .values(
            [0, 0, 0, 1].map((group, index) => ({
                accommodationId: id,
                unitGroupId: groups[group]?.id ?? '',
                name: `${SECRET} ${index}`,
                status: 'PUBLISHED' as const
            }))
        );
    return id;
}

async function compare(ids: readonly string[]) {
    const res = await app.request('/api/v1/protected/accommodations/compare', {
        method: 'POST',
        headers: {
            ...HEADERS,
            'content-type': 'application/json',
            'x-mock-actor-id': common.ownerId,
            'x-mock-actor-role': RoleEnum.USER,
            'x-mock-actor-permissions': '[]'
        },
        body: JSON.stringify({ ids })
    });
    const text = await res.text();
    const body = JSON.parse(text) as { data?: { items: Record<string, unknown>[] } };
    return { status: res.status, text, items: body.data?.items ?? [] };
}

/** Compares and counts the statements it sends to the database. */
async function countStatements(ids: readonly string[]): Promise<number> {
    const spy = vi.spyOn(Client.prototype, 'query');
    const { status } = await compare(ids);
    const statements = spy.mock.calls.length;
    spy.mockRestore();
    expect(status).toBe(200);
    return statements;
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
    other = await seedPublicAccommodation({
        name: 'Other listing',
        ownerId: common.ownerId,
        destinationId: common.destinationId
    });
});
afterEach(() => {
    vi.restoreAllMocks();
});
afterAll(async () => {
    await testDb.clean();
    await testDb.teardown();
    vi.unstubAllEnvs();
});

describe('POST /protected/accommodations/compare with complexes (HOS-55)', () => {
    it('gives a complex the unit fields of the public list and its largest unit', async () => {
        const complex = await seedComplex('Complex');
        const list = await app.request('/api/v1/public/accommodations?family=MULTI', {
            headers: HEADERS
        });
        const { data } = (await list.json()) as { data: { items: Record<string, unknown>[] } };

        const { status, items, text } = await compare([complex, common.id]);

        expect(status).toBe(200);
        expect(items.map(({ id }) => id)).toEqual([complex, common.id]);
        expect(items[0]).toMatchObject({
            family: 'COMPLEX',
            unitCount: 4,
            fromPriceSaleMode: 'BED'
        });
        for (const field of UNIT_FIELDS) {
            expect(items[0]?.[field]).toStrictEqual(data.items[0]?.[field]);
        }
        expect(items[0]?.extraInfo).toStrictEqual({ capacity: 6 });
        expect(text).not.toContain(SECRET);
        expect(text).not.toContain('plannedUnitCount');
    });

    it('adds the capacity of a common listing beside a complex, and nothing without one', async () => {
        await getDb()
            .update(accommodations)
            .set({ extraInfo: { capacity: 4, bedrooms: 2 } } as Partial<
                typeof accommodations.$inferInsert
            >)
            .where(eq(accommodations.id, common.id));
        await getDb()
            .update(accommodations)
            .set({ extraInfo: null })
            .where(eq(accommodations.id, other.id));
        const [alone, otherAlone] = (await compare([common.id, other.id])).items;
        const complex = await seedComplex('Complex');
        const [beside, otherBeside] = (await compare([common.id, other.id, complex])).items;

        expect(beside).toStrictEqual({ ...alone, extraInfo: { capacity: 4 } });
        expect(otherBeside).toStrictEqual(otherAlone);
        for (const field of [...UNIT_FIELDS, 'extraInfo']) expect(alone).not.toHaveProperty(field);
    });

    it('adds one query, whatever the number of complexes, and none without them', async () => {
        const first = await seedComplex('Complex 1');
        const second = await seedComplex('Complex 2');
        await compare([common.id, other.id]); // warms the caches that live as long as the process

        const onlyCommon = await countStatements([common.id, other.id]);
        const oneComplex = await countStatements([common.id, first]);
        const twoComplexes = await countStatements([second, first]);

        expect(onlyCommon).toBeGreaterThan(0);
        expect(oneComplex).toBe(onlyCommon + 1);
        expect(twoComplexes).toBe(oneComplex);
    });
});
