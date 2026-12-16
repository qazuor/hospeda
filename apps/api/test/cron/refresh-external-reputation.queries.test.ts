/**
 * Selection tests for the refresh-external-reputation cron queries.
 *
 * The job test mocks this module, so the mapping from the three parent FKs to
 * a vertical-aware refresh target is covered here.
 *
 * @module test/cron/refresh-external-reputation.queries
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { accommodationExternalListings } from '../../../../packages/db/src/schemas/accommodation-external/accommodation_external_listings.dbschema';
import { accommodationExternalReputation } from '../../../../packages/db/src/schemas/accommodation-external/accommodation_external_reputation.dbschema';
import {
    getEnabledAccommodationIds,
    getGoogleSnippetTimestamps
} from '../../src/cron/jobs/refresh-external-reputation.queries.js';

const { mockRows, captured } = vi.hoisted(() => ({
    mockRows: { value: [] as unknown[] },
    captured: { projections: [] as Array<Record<string, unknown>> }
}));

// Only the DB handle is stubbed. The real tables and operators stay in place,
// so the captured projection holds the actual schema column objects.
vi.mock('@repo/db', async () => {
    // The suite-wide setup replaces `@repo/db` wholesale, so the real operators
    // and the two real schema tables are supplied here.
    const drizzle = await import('drizzle-orm');
    const listings = await import(
        '../../../../packages/db/src/schemas/accommodation-external/accommodation_external_listings.dbschema'
    );
    const reputation = await import(
        '../../../../packages/db/src/schemas/accommodation-external/accommodation_external_reputation.dbschema'
    );
    const builder = (projection: Record<string, unknown>) => {
        captured.projections.push(projection);
        const chain: Record<string, unknown> = {};
        chain.from = () => chain;
        chain.where = () => Promise.resolve(mockRows.value);
        return chain;
    };
    return {
        and: drizzle.and,
        or: drizzle.or,
        eq: drizzle.eq,
        isNull: drizzle.isNull,
        accommodationExternalListings: listings.accommodationExternalListings,
        accommodationExternalReputation: reputation.accommodationExternalReputation,
        getDb: () => ({ selectDistinct: builder, select: builder })
    };
});

const SHARED_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('refresh-external-reputation queries', () => {
    beforeEach(() => {
        mockRows.value = [];
        captured.projections = [];
    });

    it('keeps accommodations as bare ids and maps venue and experience rows to targets', async () => {
        mockRows.value = [
            { accommodationId: SHARED_ID, venueId: null, experienceId: null },
            { accommodationId: null, venueId: SHARED_ID, experienceId: null },
            { accommodationId: null, venueId: null, experienceId: SHARED_ID }
        ];

        const result = await getEnabledAccommodationIds();

        expect(result).toEqual([
            SHARED_ID,
            { vertical: 'venue', listingId: SHARED_ID },
            { vertical: 'experience', listingId: SHARED_ID }
        ]);
    });

    it('keys Google snippet timestamps per vertical so equal UUIDs do not collide', async () => {
        const venueAt = new Date('2026-01-01T00:00:00Z');
        const experienceAt = new Date('2026-02-01T00:00:00Z');
        mockRows.value = [
            {
                accommodationId: null,
                venueId: SHARED_ID,
                experienceId: null,
                snippetsFetchedAt: venueAt
            },
            {
                accommodationId: null,
                venueId: null,
                experienceId: SHARED_ID,
                snippetsFetchedAt: experienceAt
            }
        ];

        const map = await getGoogleSnippetTimestamps();

        expect(map.get(`venue:${SHARED_ID}`)).toEqual(venueAt);
        expect(map.get(`experience:${SHARED_ID}`)).toEqual(experienceAt);
    });

    it('projects each parent id from its own column on the listings table', async () => {
        await getEnabledAccommodationIds();

        const [projection] = captured.projections;
        expect(projection?.accommodationId).toBe(accommodationExternalListings.accommodationId);
        expect(projection?.venueId).toBe(accommodationExternalListings.venueId);
        expect(projection?.experienceId).toBe(accommodationExternalListings.experienceId);
    });

    it('projects each parent id from its own column on the reputation table', async () => {
        await getGoogleSnippetTimestamps();

        const [projection] = captured.projections;
        expect(projection?.accommodationId).toBe(accommodationExternalReputation.accommodationId);
        expect(projection?.venueId).toBe(accommodationExternalReputation.venueId);
        expect(projection?.experienceId).toBe(accommodationExternalReputation.experienceId);
        expect(projection?.snippetsFetchedAt).toBe(
            accommodationExternalReputation.snippetsFetchedAt
        );
    });
});
