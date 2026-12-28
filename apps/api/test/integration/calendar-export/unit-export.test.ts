/**
 * Every unit has its own export link (HOS-4089), on a real database: what the file brings,
 * which link each operation touches and what a dead link answers. Only the entitlement lookup
 * is faked. The file of a common listing is guarded in `common-listing-feed.test.ts`.
 */
import {
    accommodationCalendarExport,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    getDb
} from '@repo/db';
import { OccupancySourceEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { publicCalendarExportFeedRoute } from '../../../src/routes/calendar-export/public/feed';
import {
    getCalendarExportState,
    isLiveUnitOfListing,
    issueCalendarExport,
    readCalendarExportFeed,
    revokeCalendarExport
} from '../../../src/services/calendar-export/calendar-export.service';
import type { AppBindings } from '../../../src/types';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    allowSeveralUnits,
    type SeededComplex,
    seedCommonListing,
    seedComplex
} from '../calendar-sync/unit-calendars.helpers';
import { createOwner } from '../listing-publication/publication-routes.helpers';

vi.mock('../../../src/utils/listing-access/ports', () => ({
    getListingAccessPorts: () => ({
        freshEffectiveSet: async () => ({ entitlements: { get: () => 1 } })
    })
}));

const TODAY = '2027-02-27';
const { AIRBNB, MANUAL } = OccupancySourceEnum;
const NOT_FOUND = { kind: 'not_found' };

let restoreIndexes: () => Promise<void>;
let ownerId: string;
let complex: SeededComplex;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    restoreIndexes = await allowSeveralUnits();
});

afterAll(async () => {
    await restoreIndexes();
    await testDb.teardown();
});

beforeEach(async () => {
    ownerId = (await createOwner()).id;
    complex = await seedComplex({ ownerId });
});

/** Blocks a day of a unit, or of a common listing. */
const block = (unitId: string | null, date: string, source = MANUAL, listing?: string) =>
    getDb()
        .insert(accommodationOccupancy)
        .values({
            accommodationId: listing ?? complex.accommodationId,
            unitId,
            date,
            source,
            createdById: ownerId
        });

const scope = (unitId: string | null) => ({ accommodationId: complex.accommodationId, unitId });
const issue = async (unitId: string | null, now?: Date) =>
    (await issueCalendarExport({ ...scope(unitId), ownerId, now })).token;

/** The file behind a token that must work. */
async function fileOf(token: string): Promise<string> {
    const feed = await readCalendarExportFeed({ token, today: TODAY });
    if (feed.kind !== 'ok') throw new Error('The link does not work');
    return feed.body;
}
const linesOf = (body: string, prefix: string): string[] =>
    body
        .split('\r\n')
        .filter((line) => line.startsWith(prefix))
        .map((line) => line.slice(prefix.length));
const datesOf = async (token: string) => linesOf(await fileOf(token), 'DTSTART;VALUE=DATE:');
const uidsOf = async (token: string) => linesOf(await fileOf(token), 'UID:');

const setUnit = (unitId: string, values: Partial<typeof accommodationUnits.$inferInsert>) =>
    getDb().update(accommodationUnits).set(values).where(eq(accommodationUnits.id, unitId));
const setFamily = (accommodationId: string, family: 'SINGLE' | 'COMPLEX') =>
    getDb()
        .update(accommodations)
        .set({ family, unitNoun: family === 'SINGLE' ? null : 'CABIN' })
        .where(eq(accommodations.id, accommodationId));
const rowsOf = (accommodationId: string) =>
    getDb()
        .select()
        .from(accommodationCalendarExport)
        .where(eq(accommodationCalendarExport.accommodationId, accommodationId));

describe('what the file of a unit brings', () => {
    it('AC-7.12: only the blocks by hand of that unit', async () => {
        await block(complex.coral, '2027-03-01');
        await block(complex.coral, '2027-03-02', AIRBNB);
        await block(complex.ceibo, '2027-03-03');

        expect(await datesOf(await issue(complex.coral))).toEqual(['20270301']);
        expect(await datesOf(await issue(complex.ceibo))).toEqual(['20270303']);
    });

    it.each([
        ['hidden', { status: 'DRAFT' }],
        ['stored', { status: 'STORED', storedAt: new Date() }],
        ['out of service', { status: 'PUBLISHED', outOfService: true }]
    ] as const)('a unit that is %s still exports', async (_name, values) => {
        await block(complex.coral, '2027-03-01');
        const token = await issue(complex.coral);
        await setUnit(complex.coral, values);

        expect(await datesOf(token)).toEqual(['20270301']);
    });

    it('two units blocked on the same date have different UIDs', async () => {
        await block(complex.coral, '2027-03-01');
        await block(complex.ceibo, '2027-03-01');

        const [coral] = await uidsOf(await issue(complex.coral));
        const [ceibo] = await uidsOf(await issue(complex.ceibo));

        expect(coral).toMatch(/^[0-9a-f]{32}@/);
        expect(coral).not.toBe(ceibo);
    });

    it('a listing turned into a unit keeps its file, also after regenerating the link', async () => {
        const db = getDb();
        const accommodationId = await seedCommonListing({ ownerId });
        await block(null, '2027-03-01', MANUAL, accommodationId);
        const { token } = await issueCalendarExport({ accommodationId, unitId: null, ownerId });
        const before = await fileOf(token);

        await setFamily(accommodationId, 'COMPLEX');
        const [group] = await db
            .insert(accommodationUnitGroups)
            .values({ accommodationId, name: 'Casa' })
            .returning();
        const [unit] = await db
            .insert(accommodationUnits)
            .values({ accommodationId, unitGroupId: group?.id as string, name: 'Casa' })
            .returning();
        const unitId = unit?.id as string;
        await db
            .update(accommodationCalendarExport)
            .set({ unitId, uidScope: accommodationId })
            .where(eq(accommodationCalendarExport.accommodationId, accommodationId));
        await db
            .update(accommodationOccupancy)
            .set({ unitId })
            .where(eq(accommodationOccupancy.accommodationId, accommodationId));
        expect(await fileOf(token)).toBe(before);

        const again = await issueCalendarExport({ accommodationId, unitId, ownerId });
        expect(await fileOf(again.token)).toBe(before);
        expect((await rowsOf(accommodationId)).map((row) => row.uidScope)).toEqual([
            accommodationId
        ]);
    });
});

describe('which link each operation touches', () => {
    it('gives each unit its own link, and stores no raw token', async () => {
        const coral = await issue(complex.coral);
        const ceibo = await issue(complex.ceibo);

        expect(coral).not.toBe(ceibo);
        const rows = await rowsOf(complex.accommodationId);
        expect(rows.map(({ unitId }) => unitId).sort()).toEqual(
            [complex.coral, complex.ceibo].sort()
        );
        expect(JSON.stringify(rows)).not.toContain(coral);
    });

    it('regenerating one unit kills only its previous link', async () => {
        const ceibo = await issue(complex.ceibo);
        const first = await issue(complex.coral);
        const second = await issue(complex.coral);

        expect(await readCalendarExportFeed({ token: first })).toEqual(NOT_FOUND);
        expect(await datesOf(second)).toEqual([]);
        expect(await datesOf(ceibo)).toEqual([]);
        expect(await rowsOf(complex.accommodationId)).toHaveLength(2);
    });

    it('revoking one unit leaves the other alive, and each one reads its own state', async () => {
        const coral = await issue(complex.coral, new Date('2027-01-01T00:00:00Z'));
        const ceibo = await issue(complex.ceibo, new Date('2027-01-02T00:00:00Z'));

        expect(await revokeCalendarExport(scope(complex.coral))).toEqual({ revoked: true });
        expect(await revokeCalendarExport(scope(complex.coral))).toEqual({ revoked: false });

        expect(await readCalendarExportFeed({ token: coral })).toEqual(NOT_FOUND);
        expect(await datesOf(ceibo)).toEqual([]);
        expect(await getCalendarExportState({ ...scope(complex.coral), ownerId })).toEqual({
            active: false,
            issuedAt: new Date('2027-01-01T00:00:00Z'),
            rotatedAt: null
        });
        expect(await getCalendarExportState({ ...scope(complex.ceibo), ownerId })).toEqual({
            active: true,
            issuedAt: new Date('2027-01-02T00:00:00Z'),
            rotatedAt: new Date('2027-01-02T00:00:00Z')
        });
    });

    it('a unit and the listing itself never touch the link of each other', async () => {
        // Both kinds of row only coexist in the middle of a conversion.
        await setFamily(complex.accommodationId, 'SINGLE');
        const listing = await issue(null, new Date('2027-01-01T00:00:00Z'));
        await setFamily(complex.accommodationId, 'COMPLEX');
        const ownRow = async () =>
            (await rowsOf(complex.accommodationId)).find(({ unitId }) => unitId === null);
        const before = await ownRow();

        await issue(complex.coral);
        await issue(complex.coral);
        await revokeCalendarExport(scope(complex.coral));
        expect(await ownRow()).toEqual(before);
        expect(await datesOf(listing)).toEqual([]);

        const coral = await issue(complex.coral);
        await setFamily(complex.accommodationId, 'SINGLE');
        expect(await getCalendarExportState({ ...scope(null), ownerId })).toMatchObject({
            active: true,
            issuedAt: new Date('2027-01-01T00:00:00Z')
        });
        expect(await revokeCalendarExport(scope(null))).toEqual({ revoked: true });
        expect(await readCalendarExportFeed({ token: listing })).toEqual(NOT_FOUND);
        expect(await datesOf(coral)).toEqual([]);
    });
});

describe('a link that does not work', () => {
    it('AC-5.7: a deleted unit, a transferred listing and an unknown token answer the same', async () => {
        const app = new Hono<AppBindings>();
        app.onError(createErrorHandler());
        app.use((ctx, next) => {
            ctx.set('actor', { id: crypto.randomUUID(), roles: [RoleEnum.GUEST], permissions: [] });
            return next();
        });
        app.route('/', publicCalendarExportFeedRoute);
        const answer = async (token: string) => {
            const response = await app.request(`/${token}.ics`);
            const { metadata: _perRequest, ...body } = await response.json();
            return { status: response.status, body, headers: [...response.headers] };
        };
        const deleted = await issue(complex.coral);
        const alive = await issue(complex.ceibo);
        expect((await app.request(`/${deleted}.ics`)).status).toBe(200);
        await setUnit(complex.coral, { deletedAt: new Date() });

        const unknown = await answer('B'.repeat(43));
        expect(unknown.status).toBe(404);
        expect(await answer(deleted)).toEqual(unknown);
        expect((await app.request(`/${alive}.ics`)).status).toBe(200);

        await getDb()
            .update(accommodations)
            .set({ ownerId: (await createOwner()).id })
            .where(eq(accommodations.id, complex.accommodationId));
        expect(await answer(alive)).toEqual(unknown);
    });
});

describe('isLiveUnitOfListing', () => {
    it('refuses a deleted unit and the unit of another listing', async () => {
        const other = await seedComplex({ ownerId });
        await setUnit(complex.ceibo, { deletedAt: new Date() });
        const isLive = (unitId: string) =>
            isLiveUnitOfListing({ accommodationId: complex.accommodationId, unitId });

        expect(await isLive(complex.coral)).toBe(true);
        expect(await isLive(complex.ceibo)).toBe(false);
        expect(await isLive(other.coral)).toBe(false);
    });
});
