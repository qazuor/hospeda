/**
 * HOS-55 U6.5: free units per group for a stay, through the real app and database: what counts as
 * free, parity with the search, the single 404, the closed shape and that nothing is ever cached.
 */
import {
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    getDb
} from '@repo/db';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

const URL = '/api/v1/public/accommodations';
const MISSING_ID = '33333333-3333-4333-8333-333333333333';
const STAY = 'checkIn=2027-01-10&checkOut=2027-01-14';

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

async function get(path: string) {
    const res = await app.request(`${URL}${path}`, {
        headers: { 'user-agent': 'vitest', accept: 'application/json' }
    });
    const body = (await res.json()) as {
        data?: Record<string, unknown>;
        error?: Record<string, unknown>;
    };
    return { status: res.status, headers: res.headers, data: body.data, error: body.error };
}

function expectNoStore(headers: Headers): void {
    expect(headers.get('cache-control')).toBe('private, no-store');
    expect(headers.get('cdn-cache-control')).toBe('no-store');
    expect(headers.get('cloudflare-cdn-cache-control')).toBe('no-store');
}

/** Blocks one night of a unit. */
async function block(
    accommodationId: string,
    unitId: string,
    date: string,
    source: 'MANUAL' | 'BOOKING' = 'MANUAL'
): Promise<void> {
    await getDb().insert(accommodationOccupancy).values({
        accommodationId,
        unitId,
        date,
        isBlocked: true,
        source,
        createdById: common.ownerId
    });
}

/**
 * A published complex with a group of 6 units, a full group and a group with no operative unit,
 * which the owner ordered before the first one.
 */
async function seedComplex() {
    const { id } = await seedPublicAccommodation({
        ownerId: common.ownerId,
        destinationId: common.destinationId
    });
    await getDb()
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
        .where(eq(accommodations.id, id));
    const [main, full, idle] = await getDb()
        .insert(accommodationUnitGroups)
        .values([
            { accommodationId: id, name: 'Main', capacity: 4, priceMinor: 100, sortOrder: 2 },
            { accommodationId: id, name: 'Full', capacity: 2, priceMinor: 100, sortOrder: 1 },
            { accommodationId: id, name: 'Idle', capacity: 2, priceMinor: 100, sortOrder: 0 }
        ])
        .returning({ id: accommodationUnitGroups.id });
    if (!main || !full || !idle) throw new Error('groups were not inserted');
    const unit = (unitGroupId: string, name: string) => ({
        accommodationId: id,
        unitGroupId,
        name,
        status: 'PUBLISHED' as const
    });
    const units = await getDb()
        .insert(accommodationUnits)
        .values([
            ...[1, 2, 3, 4, 5, 6].map((n) => unit(main.id, `main ${n}`)),
            unit(full.id, 'full'),
            { ...unit(main.id, 'repair'), outOfService: true },
            { ...unit(main.id, 'draft'), status: 'DRAFT' as const },
            { ...unit(main.id, 'stored'), status: 'STORED' as const, storedAt: new Date() },
            { ...unit(main.id, 'deleted'), deletedAt: new Date() },
            { ...unit(idle.id, 'idle draft'), status: 'DRAFT' as const },
            { ...unit(idle.id, 'idle repair'), outOfService: true }
        ])
        .returning({ id: accommodationUnits.id });
    const [first, second, third, fourth, , , onlyFull] = units.map((row) => row.id);
    if (!first || !second || !third || !fourth || !onlyFull) throw new Error('units missing');
    await block(id, first, '2027-01-10');
    await block(id, second, '2027-01-12', 'BOOKING'); // synced nights count too
    await block(id, third, '2027-01-13');
    await block(id, fourth, '2027-01-09'); // the night before the stay: still free
    await block(id, fourth, '2027-01-14'); // the departure day: still free
    await block(id, onlyFull, '2027-01-11');
    return { id, mainId: main.id, fullId: full.id };
}

describe('GET /public/accommodations/:id/unit-availability (HOS-55)', () => {
    it('AC-9.12: counts the units free every night, lists a full group and hides an idle one', async () => {
        const { id, mainId, fullId } = await seedComplex();

        const res = await get(`/${id}/unit-availability?${STAY}`);

        expect(res.status).toBe(200);
        expect(res.data).toStrictEqual({
            groups: [
                { id: fullId, freeCount: 0 },
                { id: mainId, freeCount: 3 }
            ]
        });
        expectNoStore(res.headers);
    });

    it('agrees with the search about the free places of the same range', async () => {
        const { id } = await seedComplex();
        const search = async (guests: number) => {
            clearCache();
            const res = await get(`?family=MULTI&${STAY}&minGuests=${guests}`);
            return (res.data?.items as { matchedPlaces: number }[]).map((i) => i.matchedPlaces);
        };

        // 3 free units for 4 guests each, and none in the full group.
        expect(await search(12)).toEqual([12]);
        expect(await search(13)).toEqual([]);
        expect((await get(`/${id}/unit-availability?${STAY}`)).status).toBe(200);
    });

    it('is never stored: the next request sees a new booking', async () => {
        const { id, mainId } = await seedComplex();
        const path = `/${id}/unit-availability?checkIn=2027-02-01&checkOut=2027-02-02`;
        const mainCount = async () => {
            const res = await get(path);
            expect(res.headers.get('x-cache')).toBeNull();
            const groups = res.data?.groups as { id: string; freeCount: number }[];
            return groups.find((group) => group.id === mainId)?.freeCount;
        };
        expect(await mainCount()).toBe(6);
        const [unit] = await getDb()
            .select({ id: accommodationUnits.id })
            .from(accommodationUnits)
            .where(eq(accommodationUnits.name, 'main 1'));
        await block(id, unit?.id ?? '', '2027-02-01');

        expect(await mainCount()).toBe(5);
    });

    it('accepts 366 nights and answers a non-stored 400 to a bad range', async () => {
        const { id } = await seedComplex();
        const status = async (query: string) => {
            const res = await get(`/${id}/unit-availability?${query}`);
            expectNoStore(res.headers);
            return res.status;
        };

        expect(await status('checkIn=2027-01-01&checkOut=2028-01-02')).toBe(200);
        expect(await status('checkIn=2027-01-01&checkOut=2028-01-03')).toBe(400);
        expect(await status('checkIn=2027-01-10&checkOut=2027-01-10')).toBe(400);
        expect(await status('checkIn=2027-01-10&checkOut=2027-01-09')).toBe(400);
        expect(await status('checkIn=2027-01-10')).toBe(400);
        expect(await status('checkOut=2027-01-10')).toBe(400);
        expect(await status('checkIn=2027-02-30&checkOut=2027-03-05')).toBe(400);
    });

    it('answers the same 404 to a common, unpublished, deleted or missing listing', async () => {
        const { id } = await seedComplex();
        const miss = async (target: string) => {
            const res = await get(`/${target}/unit-availability?${STAY}`);
            expectNoStore(res.headers);
            return { status: res.status, error: res.error };
        };
        const missing = await miss(MISSING_ID);
        expect(missing.status).toBe(404);

        expect(await miss(common.id)).toStrictEqual(missing);
        const set = (values: Partial<typeof accommodations.$inferInsert>) =>
            getDb().update(accommodations).set(values).where(eq(accommodations.id, id));
        await set({ publicationStatus: 'DRAFT', inactiveSince: new Date(), deadlinesVersion: 1 });
        expect(await miss(id)).toStrictEqual(missing);
        await set({ publicationStatus: 'PUBLISHED', deletedAt: new Date() });
        expect(await miss(id)).toStrictEqual(missing);
    });

    it('AC-9.13: a database failure is a non-stored 5xx, never zeros', async () => {
        const { id } = await seedComplex();
        const original = Client.prototype.query;
        vi.spyOn(Client.prototype, 'query').mockImplementation(function (
            this: Client,
            ...args: unknown[]
        ) {
            const [query] = args;
            const text = typeof query === 'string' ? query : (query as { text: string }).text;
            if (text.includes('"freeCount"')) {
                // `pg.Pool#query` passes a callback; a direct client call awaits a promise.
                const callback = args.at(-1);
                if (typeof callback !== 'function') {
                    return Promise.reject(new Error('db down')) as never;
                }
                process.nextTick(callback as (error: Error) => void, new Error('db down'));
                return undefined as never;
            }
            return Reflect.apply(original, this, args) as never;
        });

        const res = await get(`/${id}/unit-availability?${STAY}`);

        expect(res.status).toBeGreaterThanOrEqual(500);
        expect(res.data).toBeUndefined();
        expectNoStore(res.headers);
    });

    it('leaves the detail and the occupancy of a common listing as they were', async () => {
        await getDb().insert(accommodationOccupancy).values({
            accommodationId: common.id,
            date: '2027-01-11',
            isBlocked: true,
            source: 'MANUAL',
            createdById: common.ownerId
        });

        const detail = await get(`/${common.id}`);
        const occupancy = await get(`/${common.id}/occupancy`);

        expect(detail.status).toBe(200);
        expect(detail.data).not.toHaveProperty('groups');
        expect(occupancy.data).toStrictEqual({
            occupancy: [{ date: '2027-01-11', isBlocked: true, source: 'MANUAL' }]
        });
        expect(occupancy.headers.get('cache-control')).not.toBe('private, no-store');
    });
});
