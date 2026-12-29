/**
 * The occupancy routes that predate the units, on listings with and without units (HOS-4090).
 *
 * The routes and the service are real. The database is an in-memory table, so "nothing was
 * written" is a fact about the table; the SQL that decides when a complex is full is covered
 * on Postgres in `packages/db/test/integration/occupancy-fully-booked.integration.test.ts`.
 */
import {
    OccupancySourceEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    VerticalEnum
} from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import type { AppBindings } from '../../../src/types';

const LISTING = '33333333-3333-4333-8333-333333333333';
const OWNER = '11111111-1111-4111-8111-111111111111';
const CORAL = '55555555-5555-4555-8555-555555555555';
const DAY = '2027-03-10';

interface Row {
    readonly id: string;
    readonly accommodationId: string;
    readonly unitId: string | null;
    readonly date: string;
    readonly isBlocked: boolean;
    readonly source: OccupancySourceEnum;
    readonly externalEventId: string | null;
    readonly eventTitle: string | null;
    readonly note: string | null;
    readonly createdById: string;
    readonly createdAt: Date;
    readonly updatedAt: Date;
}

const db = vi.hoisted(() => ({
    listing: {} as Record<string, unknown>,
    table: [] as unknown[],
    findFullyOccupiedDates: vi.fn()
}));

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        loadFacts: async () => ({
            facts: { ownerId: OWNER, publicationStatus: PublicationStatusEnum.PUBLISHED },
            ownerId: OWNER
        }),
        billing: {
            coverage: async () => ({
                covered: false,
                sources: [
                    {
                        type: 'BASE',
                        reference: { kind: 'PLAN_VERSION', planVersionId: 'base' },
                        scope: 'VERTICAL',
                        target: null,
                        since: new Date('2025-01-01'),
                        until: 'NEVER_EXPIRES',
                        charged: null,
                        floor: null
                    }
                ]
            })
        },
        effectiveSet: async ({ userId }: { userId: string }) =>
            rehydrateEffectiveSet({
                version: 1,
                userId,
                vertical: VerticalEnum.ACCOMMODATION,
                hasLiveNonTrialTitle: false,
                inheritsTouristVip: false,
                entries: [
                    { key: 'edit_accommodation_info', value: 1, strategy: 'MAX' },
                    { key: 'can_use_calendar', value: 1, strategy: 'MAX' }
                ]
            })
    })
}));

/** One row of the in-memory table. */
function makeRow(overrides: Partial<Row> = {}): Row {
    return {
        id: '22222222-2222-4222-8222-222222222222',
        accommodationId: LISTING,
        unitId: null,
        date: DAY,
        isBlocked: true,
        source: OccupancySourceEnum.MANUAL,
        externalEventId: null,
        eventTitle: null,
        note: null,
        createdById: OWNER,
        createdAt: new Date('2027-01-01'),
        updatedAt: new Date('2027-01-01'),
        ...overrides
    };
}

vi.mock('@repo/db', async (importActual) => {
    const table = () => db.table as Row[];
    const deleteManual = async ({ unitId, dates }: { unitId: string | null; dates: string[] }) => {
        const before = db.table.length;
        db.table = table().filter(
            (row) => row.unitId !== unitId || row.source !== 'MANUAL' || !dates.includes(row.date)
        );
        return before - db.table.length;
    };
    return {
        ...(await importActual<typeof import('@repo/db')>()),
        AccommodationModel: class {
            findById = async () => db.listing;
        },
        findFullyOccupiedDates: db.findFullyOccupiedDates,
        shareListingForCalendarWrite: async () => undefined,
        withTransaction: async (work: (tx: unknown) => Promise<unknown>) =>
            work({ execute: async () => undefined }),
        accommodationOccupancyModel: {
            findByAccommodation: async () => table(),
            findByAccommodationAndRange: async ({ from, to }: { from: string; to: string }) =>
                table().filter(({ date }) => date >= from && date < to),
            batchUpsertManual: async (input: {
                unitId: string | null;
                dates: string[];
                note?: string | null;
            }) => {
                const added = input.dates
                    .filter(
                        (date) =>
                            !table().some((row) => row.date === date && row.source === 'MANUAL')
                    )
                    .map((date) =>
                        makeRow({ date, unitId: input.unitId, note: input.note ?? null })
                    );
                db.table = [...db.table, ...added];
                return added;
            },
            deleteManualByDates: deleteManual,
            deleteManualByDate: async ({ unitId, date }: { unitId: string | null; date: string }) =>
                deleteManual({ unitId, dates: [date] })
        }
    };
});

const { protectedGetOccupancyRoute } = await import(
    '../../../src/routes/accommodation/protected/getOccupancy.js'
);
const { protectedAddOccupancyRoute } = await import(
    '../../../src/routes/accommodation/protected/addOccupancy.js'
);
const { protectedBatchOccupancyRoute } = await import(
    '../../../src/routes/accommodation/protected/batchOccupancy.js'
);
const { protectedUpdateOccupancyEventRoute } = await import(
    '../../../src/routes/accommodation/protected/updateOccupancyEvent.js'
);
const { protectedRemoveOccupancyRoute } = await import(
    '../../../src/routes/accommodation/protected/removeOccupancy.js'
);
const { publicGetOccupancyRoute } = await import(
    '../../../src/routes/accommodation/public/getOccupancy.js'
);

const MANAGE = [PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE];

/** Calls a route the way a client that knows nothing about units does. */
async function call(
    method: string,
    path: string,
    { body, permissions = MANAGE }: { body?: unknown; permissions?: PermissionEnum[] } = {}
) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((c, next) => {
        c.set('actor', { id: OWNER, roles: [RoleEnum.HOST], permissions });
        return next();
    });
    const isPublic = path.startsWith('/public');
    for (const route of isPublic
        ? [publicGetOccupancyRoute]
        : [
              protectedGetOccupancyRoute,
              protectedAddOccupancyRoute,
              protectedBatchOccupancyRoute,
              protectedUpdateOccupancyEventRoute,
              protectedRemoveOccupancyRoute
          ]) {
        app.route(isPublic ? '/public' : '/', route);
    }
    const response = await app.request(path, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    const text = await response.text();
    return { status: response.status, text, json: JSON.parse(text) };
}

const event = {
    oldStartDate: DAY,
    oldEndDate: DAY,
    newStartDate: '2027-03-11',
    newEndDate: '2027-03-12',
    note: 'Moved'
};
const batch = (isBlocked: boolean) => ({ accommodationId: LISTING, dates: [DAY], isBlocked });
const WRITES: readonly [string, string, string, unknown][] = [
    ['add', 'POST', `/${LISTING}/occupancy`, { accommodationId: LISTING, date: DAY }],
    ['batch block', 'PATCH', `/${LISTING}/occupancy/batch`, batch(true)],
    ['batch unblock', 'PATCH', `/${LISTING}/occupancy/batch`, batch(false)],
    ['update event', 'PATCH', `/${LISTING}/occupancy/event`, event],
    ['remove', 'DELETE', `/${LISTING}/occupancy/${DAY}`, undefined]
];

const airbnb = (overrides: Partial<Row> = {}): Row =>
    makeRow({ source: OccupancySourceEnum.AIRBNB, externalEventId: 'ev-1', ...overrides });

beforeEach(() => {
    db.listing = { id: LISTING, ownerId: OWNER, family: 'COMPLEX', deletedAt: null };
    db.table = [makeRow({ unitId: CORAL })];
    db.findFullyOccupiedDates.mockReset().mockResolvedValue([DAY]);
});

describe('a listing with several units', () => {
    it.each(
        WRITES
    )('AC-6.12: %s answers 422 and writes nothing', async (_n, method, path, body) => {
        const before = [...db.table];

        const { status, json } = await call(method, path, { body });

        expect(status).toBe(422);
        expect(json.error.code).toBe('UNIT_REQUIRED');
        expect(db.table).toEqual(before);
    });

    it.each(WRITES)('%s: the access error wins', async (_n, method, path, body) => {
        const before = [...db.table];
        const withoutPermission = await call(method, path, { body, permissions: [] });
        db.listing = { ...db.listing, ownerId: '99999999-9999-4999-8999-999999999999' };
        const foreign = await call(method, path, { body });

        for (const { status, json } of [withoutPermission, foreign]) {
            expect(status).toBe(403);
            expect(json.error.code).toBe('FORBIDDEN');
        }
        expect(db.table).toEqual(before);
    });

    it('tells the owner the unit of each row, for up to 62 days', async () => {
        const read = (query: string) => call('GET', `/${LISTING}/occupancy${query}`);

        const ok = await read('?from=2027-03-01&to=2027-05-02');
        expect(ok.status).toBe(200);
        expect(ok.json.data.occupancy).toMatchObject([{ unitId: CORAL, date: DAY }]);

        for (const query of ['?from=2027-03-01&to=2027-05-03', '']) {
            const refused = await read(query);
            expect(refused.status).toBe(400);
            expect(refused.json.error.code).toBe('VALIDATION_ERROR');
        }
    });

    it('AC-6.4: the public sees the full days and nothing about units', async () => {
        const { status, text, json } = await call('GET', `/public/${LISTING}/occupancy`);

        expect(status).toBe(200);
        expect(json.data.occupancy).toEqual([{ date: DAY, isBlocked: true, source: 'MANUAL' }]);
        expect(text).not.toContain('unitId');
        expect(text).not.toContain(CORAL);

        db.findFullyOccupiedDates.mockResolvedValue([]);
        const open = await call('GET', `/public/${LISTING}/occupancy`);
        expect(open.json.data.occupancy).toEqual([]);
    });
});

describe('AC-6.13: a common listing behaves as before', () => {
    beforeEach(() => {
        db.listing = { ...db.listing, family: 'SINGLE' };
        db.table = [];
    });

    it('blocks, moves and frees days', async () => {
        const [add, block, unblock, update, remove] = WRITES.map(
            ([, method, path, body]) =>
                () =>
                    call(method, path, { body })
        );
        const dates = () => (db.table as Row[]).map(({ date }) => date);

        expect(await add?.()).toMatchObject({
            status: 201,
            json: { data: { date: DAY, source: 'MANUAL', unitId: null } }
        });
        expect(await unblock?.()).toMatchObject({ status: 200, json: { data: { occupancy: [] } } });
        expect(dates()).toEqual([]);
        expect((await block?.())?.json.data.occupancy).toMatchObject([{ date: DAY }]);
        expect((await update?.())?.json.data.occupancy).toMatchObject([
            { date: '2027-03-11', note: 'Moved' },
            { date: '2027-03-12', note: 'Moved' }
        ]);
        expect(dates()).toEqual(['2027-03-11', '2027-03-12']);
        await add?.();
        expect(await remove?.()).toMatchObject({ status: 200 });
        expect(dates()).toEqual(['2027-03-11', '2027-03-12']);
    });

    it('reads without a range, and with one longer than 62 days', async () => {
        db.table = [makeRow(), airbnb({ date: '2028-06-01' })];
        for (const query of ['', '?from=2027-01-01&to=2029-01-01']) {
            const own = await call('GET', `/${LISTING}/occupancy${query}`);
            expect(own.status).toBe(200);
            expect(own.json.data.occupancy).toHaveLength(2);

            const seen = await call('GET', `/public/${LISTING}/occupancy${query}`);
            expect(seen.status).toBe(200);
            expect(seen.json.data.occupancy).toEqual([
                { date: DAY, isBlocked: true, source: 'MANUAL' },
                { date: '2028-06-01', isBlocked: true, source: 'AIRBNB' }
            ]);
        }
        expect(db.findFullyOccupiedDates).not.toHaveBeenCalled();
    });

    it.each(
        WRITES
    )('AC-6.9: %s leaves a synced booking as it was', async (_n, method, path, body) => {
        const booking = airbnb({ eventTitle: 'Reserved' });
        db.table = [booking];

        await call(method, path, { body });

        expect(db.table).toContainEqual(booking);
    });
});
