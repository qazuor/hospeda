/**
 * HOS-55 (U14.1): the test-users group on a real migrated PostgreSQL, through the real services.
 * It builds its own scratch database (dropped afterwards): it commits users and listings, and
 * drops the pre-units occupancy index, which the shared databases keep.
 */
// `@repo/db` and `@repo/service-core` come by source path: the seed resolves them to `src` through
// its tsconfig paths, which do not cover test files, and `initializeDb` must reach that instance.

import { DestinationTypeEnum } from '@repo/schemas';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    accommodationCommonAreas,
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    amenities,
    asc,
    type DrizzleClient,
    destinations,
    eq,
    initializeDb,
    ownerPromotions,
    rAccommodationAmenity,
    rAccommodationUnitGroupAmenity,
    sql,
    users,
    withTransaction
} from '../../../db/src/index.js';
import {
    AccommodationService,
    recomputeUnitDerivedFields
} from '../../../service-core/src/index.js';
import { seedTestUsers } from '../../src/test-users/testUsers.seed.js';
import {
    allowSameNightInTwoUnits,
    LEGACY_OCCUPANCY_INDEX
} from '../../src/test-users/unitListings.gate.js';
import { exampleUnitListingId } from '../../src/test-users/unitListings.js';
import { EXAMPLE_UNIT_LISTINGS } from '../../src/test-users/unitListings.schema.js';
import type { SeedContext } from '../../src/utils/seedContext.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos55_examples' });
/** What `hops db-seed-test-users --target=staging` looks like: a host that is not this machine. */
const REMOTE_URL = 'postgresql://user:pass@hospeda-postgres:5432/hospeda_staging';
const LISTING_IDS = EXAMPLE_UNIT_LISTINGS.map((listing) => exampleUnitListingId(listing));

let pool: Pool;
let db: DrizzleClient;

const run = async (databaseUrl: string = database.url) => {
    vi.stubEnv('HOSPEDA_DATABASE_URL', databaseUrl);
    await seedTestUsers({ continueOnError: false } as SeedContext);
    vi.unstubAllEnvs();
};

const emails = async () =>
    (await db.select({ email: users.email }).from(users))
        .map(({ email }) => email)
        .filter((email) => email.endsWith('@local.test'))
        .sort();

const hasLegacyIndex = async () => {
    const { rows } = await pool.query('SELECT 1 FROM pg_indexes WHERE indexname = $1', [
        LEGACY_OCCUPANCY_INDEX
    ]);
    return rows.length > 0;
};

/** Every listing of a user, by email. */
async function listingsByOwner() {
    const rows = await db
        .select({
            email: users.email,
            id: accommodations.id,
            family: accommodations.family,
            status: accommodations.publicationStatus,
            updatedAt: accommodations.updatedAt
        })
        .from(accommodations)
        .innerJoin(users, eq(users.id, accommodations.ownerId))
        .orderBy(asc(users.email), asc(accommodations.id));
    return rows;
}

/** Every row the example data owns, to compare two runs. */
async function snapshot() {
    const ids = <T extends { id: string }>(rows: readonly T[]) => rows.map(({ id }) => id).sort();
    return {
        listings: ids(await db.select().from(accommodations)),
        groups: ids(await db.select().from(accommodationUnitGroups)),
        units: (await db.select().from(accommodationUnits))
            .map((u) => `${u.id}:${u.status}:${u.outOfService}:${u.name}`)
            .sort(),
        areas: ids(await db.select().from(accommodationCommonAreas)),
        media: ids(await db.select().from(accommodationMedia)),
        occupancy: ids(await db.select().from(accommodationOccupancy)),
        amenities: (await db.select().from(rAccommodationAmenity)).length,
        groupAmenities: (await db.select().from(rAccommodationUnitGroupAmenity)).length
    };
}

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    initializeDb(pool);
    const { getDb } = await import('../../../db/src/index.js');
    db = getDb();

    // The slice of the required seed the test users need.
    await db.insert(destinations).values({
        slug: 'concepcion-del-uruguay',
        name: 'Concepción del Uruguay',
        summary: 'Ciudad de prueba',
        description: 'Ciudad de prueba para los ejemplos',
        destinationType: DestinationTypeEnum.CITY,
        path: '/argentina/entre-rios/concepcion-del-uruguay',
        level: 3,
        location: { coordinates: { lat: '-32.4833', long: '-58.2283' } }
    } as typeof destinations.$inferInsert);
    const slugs = new Set(
        EXAMPLE_UNIT_LISTINGS.flatMap((listing) => [
            ...listing.amenities,
            ...listing.groups.flatMap((group) => group.amenities)
        ])
    );
    await db.insert(amenities).values(
        [...slugs].map(
            (slug) =>
                ({
                    slug,
                    type: 'GENERAL_APPLIANCES',
                    applicableVerticals: ['accommodation']
                }) as typeof amenities.$inferInsert
        )
    );
}, 600_000);

afterAll(async () => {
    vi.unstubAllEnvs();
    await pool?.end();
    await database.drop();
});

describe('example listings with units, on a real database', () => {
    it('seeds none of them, nor their users, where the database is not local', async () => {
        await run(REMOTE_URL);

        expect(await emails()).toHaveLength(13);
        expect((await listingsByOwner()).filter(({ family }) => family !== 'SINGLE')).toEqual([]);
        expect(await hasLegacyIndex()).toBe(true);
    }, 120_000);

    it('refuses to drop the old index there, and says why', async () => {
        await expect(allowSameNightInTwoUnits({ db, databaseUrl: REMOTE_URL })).rejects.toThrow(
            /U14\.9.*local or test database/s
        );
        expect(await hasLegacyIndex()).toBe(true);
    });

    it('finishes a run that was cut before publishing', async () => {
        // The group media service is the first writer after the groups: break it once.
        const { AccommodationCommonAreaService } = await import(
            '../../../service-core/src/index.js'
        );
        const cut = vi
            .spyOn(AccommodationCommonAreaService.prototype, 'create')
            .mockResolvedValueOnce({
                error: { code: 'INTERNAL_ERROR', message: 'cut' }
            } as never);
        await expect(run()).resolves.toBeUndefined();
        const drafts = (await listingsByOwner()).filter(({ status }) => status === 'DRAFT');
        expect(drafts).toHaveLength(1);
        cut.mockRestore();

        await run();
    }, 240_000);

    it('publishes the three listings, each with its owner', async () => {
        const multi = (await listingsByOwner()).filter(({ family }) => family !== 'SINGLE');

        expect(
            multi.map(({ email, family, status, id }) => ({ email, family, status, id }))
        ).toEqual(
            EXAMPLE_UNIT_LISTINGS.map((listing) => ({
                email: listing.ownerEmail,
                family: listing.family,
                status: 'PUBLISHED',
                id: exampleUnitListingId(listing)
            })).sort((a, b) => a.email.localeCompare(b.email))
        );
        const service = new AccommodationService({});
        for (const { id } of multi) {
            const [row] = await db.select().from(accommodations).where(eq(accommodations.id, id));
            const { missing } = await service.readPublishCompleteness({
                accommodation: row as never
            });
            expect(missing).toEqual([]);
        }
    });

    it('leaves drafts, a stored unit, a unit in repair and two units taken the same days', async () => {
        const units = await db.select().from(accommodationUnits);
        const of = (key: string) => {
            const listing = EXAMPLE_UNIT_LISTINGS.find((one) => one.key === key);
            if (!listing) throw new Error(key);
            return units.filter((u) => u.accommodationId === exampleUnitListingId(listing));
        };
        const count = (key: string, status: string) =>
            of(key).filter((u) => u.status === status).length;

        expect([count('complex', 'PUBLISHED'), count('complex', 'DRAFT')]).toEqual([9, 3]);
        expect([count('hotel', 'PUBLISHED'), count('hotel', 'STORED')]).toEqual([19, 1]);
        expect(count('hostel', 'PUBLISHED')).toBe(7);
        expect(of('complex').filter((u) => u.outOfService)).toHaveLength(1);
        // The stored unit never went out: it was stored from draft.
        expect(of('hotel').find((u) => u.status === 'STORED')?.firstPublishedAt).toBeNull();

        const occupancy = await db.select().from(accommodationOccupancy);
        expect(occupancy).toHaveLength(6);
        expect(new Set(occupancy.map(({ unitId }) => unitId)).size).toBe(2);
        expect(new Set(occupancy.map(({ date }) => date)).size).toBe(3);
        expect(Math.min(...occupancy.map(({ date }) => Date.parse(date)))).toBeGreaterThan(
            Date.now()
        );
        expect(await hasLegacyIndex()).toBe(false);

        const prices = (await db.select().from(accommodationUnitGroups)).map((g) => g.priceMinor);
        expect(prices).toContain(6_500_000);
    });

    it('stores what recomputing would store', async () => {
        const stored = await db
            .select({ id: accommodations.id, price: accommodations.price })
            .from(accommodations);
        for (const id of LISTING_IDS) {
            expect(stored.find((row) => row.id === id)?.price?.price).toBeGreaterThan(0);
            const result = await withTransaction((tx) =>
                recomputeUnitDerivedFields({ accommodationId: id, cause: 'COMPOSITION', tx })
            );
            expect(result.changed).toBe(false);
        }
    });

    it('gives the three owners no common listing and leaves the 13 others as before', async () => {
        const rows = await listingsByOwner();
        const perUser = Object.fromEntries(
            (await emails()).map((email) => [
                email,
                rows.filter((row) => row.email === email).map(({ family }) => family)
            ])
        );

        expect(perUser).toEqual({
            'complex-basico@local.test': [],
            'complex-premium@local.test': [],
            'complex-pro@local.test': [],
            'editor@local.test': [],
            'experience-owner@local.test': [],
            'host-basico@local.test': ['SINGLE'],
            'host-complejo@local.test': ['COMPLEX'],
            'host-hostel@local.test': ['HOTEL'],
            'host-hotel@local.test': ['HOTEL'],
            'host-premium@local.test': ['SINGLE'],
            'host-pro@local.test': ['SINGLE'],
            'host-provider@local.test': ['SINGLE'],
            'host-venue@local.test': ['SINGLE'],
            'sponsor@local.test': [],
            'tourist-free@local.test': [],
            'venue-owner@local.test': []
        });
    });

    it('gives the three owners no promotion of the common listing', async () => {
        const promoted = await db
            .selectDistinct({ email: users.email })
            .from(ownerPromotions)
            .innerJoin(users, eq(users.id, ownerPromotions.ownerId));

        expect(promoted.map(({ email }) => email).sort()).toEqual([
            'host-basico@local.test',
            'host-premium@local.test',
            'host-pro@local.test',
            'host-provider@local.test',
            'host-venue@local.test'
        ]);
    });

    it('writes nothing twice, also on a later day', async () => {
        const before = await snapshot();
        vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 40 * 86_400_000 });
        try {
            await run();
        } finally {
            vi.useRealTimers();
        }

        expect(await snapshot()).toEqual(before);
        const { rows } = await db.execute<{ total: number }>(
            sql`SELECT count(*)::int AS total FROM accommodation_unit`
        );
        expect(rows[0]?.total).toBe(39);
    }, 120_000);
});
