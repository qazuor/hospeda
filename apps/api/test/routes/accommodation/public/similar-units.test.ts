/**
 * HOS-55 U6.4: the similar and by-destination routes show the units of a complex or hotel
 * the same way the list does — same `family`/`unitNoun`, the same unit summary, and the same
 * "Desde" (`price`). A complex needs at least one operative unit to appear.
 */
import { type SQL, sql } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SimilarDbState } from '../route-db-stubs';

const dbState = vi.hoisted(
    (): SimilarDbState => ({ source: null, rows: [], lastFindManyArgs: null })
);
const mocks = vi.hoisted(() => ({
    summaries: vi.fn(),
    unitMatch: vi.fn(),
    getByDestination: vi.fn()
}));

vi.mock('@repo/db', async () => ({
    ...(await import('../../../helpers/mocks/db-mock')).createDbMock(),
    ...(await import('../route-db-stubs')).createSimilarDbStub(dbState),
    // Columns that render, so a test can read the WHERE the route builds.
    accommodations: Object.fromEntries(
        [
            'id',
            'type',
            'family',
            'destinationId',
            'publicationStatus',
            'averageRating',
            'deletedAt'
        ].map((column) => [column, sql.raw(column)])
    ),
    findUnitSummariesForPage: mocks.summaries,
    buildUnitGroupMatchClause: mocks.unitMatch
}));

vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/service-core')>()),
    AccommodationService: vi.fn().mockImplementation(function () {
        return { getByDestination: mocks.getByDestination };
    }),
    ServiceError: (await import('@repo/service-core/types')).ServiceError
}));

vi.mock('../../../../src/utils/public-accommodation-projection', () => ({
    projectPublicAccommodations: async ({ listings }: { listings: readonly unknown[] }) => listings
}));

import { initApp } from '../../../../src/app.js';
import { clearCache } from '../../../../src/middlewares/cache.js';
import type { AppOpenAPI } from '../../../../src/types.js';

const BASE = '/api/v1/public/accommodations';
const SOURCE_ID = '123e4567-e89b-42d3-a456-426614174000';
const DESTINATION_ID = '123e4567-e89b-42d3-a456-426614174001';
const COMPLEX_ID = '123e4567-e89b-42d3-a456-426614174002';
const HEADERS = { 'user-agent': 'vitest', accept: 'application/json' };

const SUMMARY = {
    unitCount: 12,
    unitGroupSummaries: [{ name: 'Cabaña para 4', price: 50_000, saleMode: 'UNIT' }],
    fromPriceSaleMode: 'UNIT',
    matchedPlaces: 48
};

/** A published complex row, as the similarity query returns it. */
const COMPLEX_ROW = {
    id: COMPLEX_ID,
    slug: 'complex-test',
    name: 'Complex Test',
    type: 'CABIN',
    family: 'COMPLEX',
    unitNoun: 'CABIN',
    summary: 'A short summary for testing purposes here.',
    description: 'A longer description that satisfies the minimum length requirement.',
    featuredByEntitlement: false,
    destinationId: DESTINATION_ID,
    price: { price: 50_000, currency: 'ARS' },
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    updatedAt: new Date('2026-01-01T00:00:00.000Z')
};

/** The WHERE of the last similarity query, with its values in place of the parameters. */
function lastWhere(): string {
    const query = new PgDialect().sqlToQuery(dbState.lastFindManyArgs?.where as SQL);
    return query.sql.replace(/\$(\d+)/g, (_match, index) => String(query.params[index - 1]));
}

describe('similar and by-destination unit fields (HOS-55 U6.4)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearCache();
        vi.clearAllMocks();
        dbState.source = { type: 'CABIN', destinationId: DESTINATION_ID };
        dbState.rows = [];
        dbState.lastFindManyArgs = null;
        mocks.unitMatch.mockReturnValue(sql.raw('unit_match'));
        mocks.summaries.mockResolvedValue(new Map([[COMPLEX_ID, SUMMARY]]));
    });

    describe('similar', () => {
        it('a complex brings family, unitNoun, the summary and the same "Desde" price', async () => {
            dbState.rows = [COMPLEX_ROW];

            const res = await app.request(`${BASE}/${SOURCE_ID}/similar`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
            const body = await res.json();
            expect(body.data).toHaveLength(1);
            expect(body.data[0]).toMatchObject({
                id: COMPLEX_ID,
                family: 'COMPLEX',
                unitNoun: 'CABIN',
                price: { price: 50_000, currency: 'ARS' },
                ...SUMMARY
            });
            expect(mocks.summaries).toHaveBeenCalledWith({
                accommodationIds: [COMPLEX_ID],
                params: {}
            });
        });

        it('asks for at least one operative unit', async () => {
            dbState.rows = [COMPLEX_ROW];

            await app.request(`${BASE}/${SOURCE_ID}/similar`, { method: 'GET', headers: HEADERS });

            expect(mocks.unitMatch).toHaveBeenCalledWith({ params: {} });
            expect(lastWhere()).toContain('(family = SINGLE or unit_match)');
        });

        it.each([
            ['?family=SINGLE', ' and family = SINGLE)'],
            ['?family=MULTI', ' and family <> SINGLE)'],
            ['', ' and (family = SINGLE or unit_match))']
        ])('asks the database for the family of "%s"', async (query, ending) => {
            await app.request(`${BASE}/${SOURCE_ID}/similar${query}`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(lastWhere().endsWith(ending)).toBe(true);
        });

        it('accepts the family filter and rejects an unknown value', async () => {
            dbState.rows = [COMPLEX_ROW];

            const multi = await app.request(`${BASE}/${SOURCE_ID}/similar?family=MULTI`, {
                method: 'GET',
                headers: HEADERS
            });
            const bad = await app.request(`${BASE}/${SOURCE_ID}/similar?family=HOUSE`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(multi.status).toBe(200);
            expect(bad.status).toBe(400);
        });

        it('leaves a common listing without unit fields', async () => {
            dbState.rows = [{ ...COMPLEX_ROW, id: COMPLEX_ID, family: 'SINGLE', unitNoun: null }];

            const res = await app.request(`${BASE}/${SOURCE_ID}/similar`, {
                method: 'GET',
                headers: HEADERS
            });

            const body = await res.json();
            expect(body.data[0]).not.toHaveProperty('unitCount');
            expect(body.data[0]).not.toHaveProperty('unitGroupSummaries');
            expect(body.data[0]).not.toHaveProperty('matchedPlaces');
        });
    });

    describe('by-destination', () => {
        it('a complex brings family, unitNoun and the summary, and passes the family filter through', async () => {
            mocks.getByDestination.mockResolvedValue({
                data: { accommodations: [COMPLEX_ROW] },
                error: null
            });

            const res = await app.request(`${BASE}/destination/${DESTINATION_ID}?family=MULTI`, {
                method: 'GET',
                headers: HEADERS
            });

            expect(res.status).toBe(200);
            expect(mocks.getByDestination).toHaveBeenCalledWith(expect.anything(), {
                destinationId: DESTINATION_ID,
                page: 1,
                pageSize: 20,
                family: 'MULTI'
            });
            const body = await res.json();
            expect(body.data.accommodations[0]).toMatchObject({
                id: COMPLEX_ID,
                family: 'COMPLEX',
                unitNoun: 'CABIN',
                price: { price: 50_000, currency: 'ARS' },
                ...SUMMARY
            });
            expect(mocks.summaries).toHaveBeenCalledWith({
                accommodationIds: [COMPLEX_ID],
                params: {}
            });
        });
    });
});
