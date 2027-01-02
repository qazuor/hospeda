/**
 * The example data of the listings with units (HOS-55) and the rule that keeps it on a local or
 * test database. No database: what the seed writes is covered by
 * `test/integration/hos55-unit-example-listings.integration.test.ts`.
 */
import { RoleEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { IMAGE_POOL_BY_TYPE } from '../../src/data/accommodation/_image-pool.js';
import { TEST_USERS } from '../../src/test-users/testUsers.seed.js';
import { isLocalSeedDatabase } from '../../src/test-users/unitListings.gate.js';
import {
    EXAMPLE_UNIT_LISTINGS,
    UNIT_LISTING_OWNER_EMAILS,
    type UnitListingData,
    UnitListingsFileSchema
} from '../../src/test-users/unitListings.schema.js';

const byKey = (key: string): UnitListingData => {
    const found = EXAMPLE_UNIT_LISTINGS.find((listing) => listing.key === key);
    if (!found) throw new Error(`No listing ${key}`);
    return found;
};

const countUnits = (listing: UnitListingData): number =>
    listing.groups.reduce((sum, group) => sum + group.unitCount, 0);

describe('example listings with units', () => {
    it('is a complex of 12 cabins in 3 groups with different prices, one without photo', () => {
        const complex = byKey('complex');

        expect(complex.family).toBe('COMPLEX');
        expect(countUnits(complex)).toBe(12);
        expect(complex.groups).toHaveLength(3);
        expect(new Set(complex.groups.map(({ priceMinor }) => priceMinor)).size).toBe(3);
        expect(complex.groups.filter(({ photos }) => photos.length === 0)).toHaveLength(1);
        expect(complex.commonAreas).toHaveLength(2);
        expect(complex.outOfService).toHaveLength(1);
        expect(complex.occupancy.map(({ units }) => units.length)).toEqual([2]);
    });

    it('is a hotel of 20 rooms with one stored unit', () => {
        const hotel = byKey('hotel');

        expect(hotel.family).toBe('HOTEL');
        expect(countUnits(hotel)).toBe(20);
        expect(hotel.stored).toHaveLength(1);
    });

    it('is a hostel with dorms sold by the bed and private rooms', () => {
        const hostel = byKey('hostel');

        expect(hostel.type).toBe('HOSTEL');
        expect(hostel.groups.map(({ saleMode }) => saleMode)).toEqual(['BED', 'BED', 'UNIT']);
    });

    it('gives each listing its own test user, a HOST of the group', () => {
        expect(UNIT_LISTING_OWNER_EMAILS.size).toBe(EXAMPLE_UNIT_LISTINGS.length);
        expect(EXAMPLE_UNIT_LISTINGS).toHaveLength(3);
        for (const email of UNIT_LISTING_OWNER_EMAILS) {
            expect(TEST_USERS.find((user) => user.email === email)?.role).toBe(RoleEnum.HOST);
        }
    });

    it('only uses photos the seed already uses', () => {
        const pool = new Set(
            Object.values(IMAGE_POOL_BY_TYPE).flatMap((entries) => entries.map(({ url }) => url))
        );
        const urls = EXAMPLE_UNIT_LISTINGS.flatMap((listing) =>
            listing.groups.flatMap(({ photos }) => photos.map(({ url }) => url))
        );

        expect(urls.length).toBeGreaterThan(0);
        expect(urls.filter((url) => !pool.has(url))).toEqual([]);
    });

    it('refuses data that names a unit the group does not have', () => {
        const complex = byKey('complex');
        const broken = { ...complex, outOfService: [{ group: 'cabana-2', unit: 6 }] };

        expect(UnitListingsFileSchema.safeParse({ listings: [broken] }).success).toBe(false);
    });
});

describe('isLocalSeedDatabase', () => {
    const url = 'postgresql://user:pass@localhost:5436/x';

    it.each([
        'hospeda_dev',
        'hospeda_template',
        'hospeda_e2e',
        'hospeda_test',
        'hospeda_it_seed_abc_w1',
        'worktree_hos-55',
        'worktree_hospeda_HOS_55'
    ])('accepts %s on this machine', (databaseName) => {
        expect(isLocalSeedDatabase({ databaseUrl: url, databaseName })).toBe(true);
    });

    // `runtime_conn` of scripts/worktree/wt-db.sh puts the address of the container.
    it.each([
        '172.16.0.2',
        '172.21.0.3',
        '172.31.0.2',
        '192.168.96.2'
    ])('accepts a worktree database at the Docker address %s, and never staging', (host) => {
        const databaseUrl = `postgresql://user:pass@${host}:5432/x`;
        const isLocal = (databaseName: string) =>
            isLocalSeedDatabase({ databaseUrl, databaseName });
        expect(isLocal('worktree_hos_55')).toBe(true);
        expect(isLocal('hospeda_staging')).toBe(false);
        expect(isLocal('postgres')).toBe(false);
    });

    // On the server both are reached through a published port on localhost.
    it.each([
        'hospeda_staging',
        'postgres',
        'hospeda',
        'hospeda_dev_copy'
    ])('refuses %s even on localhost', (databaseName) => {
        expect(isLocalSeedDatabase({ databaseUrl: url, databaseName })).toBe(false);
    });

    it.each([
        'postgresql://user:pass@hospeda-postgres:5432/hospeda_dev',
        'postgresql://user:pass@216.238.103.219:5432/hospeda_dev',
        'postgresql://user:pass@172.15.0.3:5432/hospeda_dev',
        'postgresql://user:pass@172.32.0.3:5432/hospeda_dev',
        'postgresql://user:pass@172.21.0.3.example.com:5432/hospeda_dev',
        'not a url',
        undefined
    ])('refuses the host of %s', (databaseUrl) => {
        expect(isLocalSeedDatabase({ databaseUrl, databaseName: 'hospeda_dev' })).toBe(false);
    });
});
