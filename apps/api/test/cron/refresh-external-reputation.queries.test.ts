/**
 * Selection tests for the refresh-external-reputation cron queries.
 *
 * The job test mocks this module, so the mapping from the three parent FKs to
 * a vertical-aware refresh target is covered here.
 *
 * @module test/cron/refresh-external-reputation.queries
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    getEnabledAccommodationIds,
    getGoogleSnippetTimestamps
} from '../../src/cron/jobs/refresh-external-reputation.queries.js';

const { mockRows } = vi.hoisted(() => ({ mockRows: { value: [] as unknown[] } }));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    const cols = {
        accommodationId: 'accommodationId',
        venueId: 'venueId',
        experienceId: 'experienceId',
        deletedAt: 'deletedAt',
        showReviews: 'showReviews',
        showLink: 'showLink',
        platform: 'platform',
        snippetsFetchedAt: 'snippetsFetchedAt'
    };
    const thenable = () => {
        const chain: Record<string, unknown> = {};
        chain.from = () => chain;
        chain.where = () => Promise.resolve(mockRows.value);
        return chain;
    };
    return {
        ...actual,
        accommodationExternalListings: cols,
        accommodationExternalReputation: cols,
        and: () => undefined,
        or: () => undefined,
        eq: () => undefined,
        isNull: () => undefined,
        getDb: () => ({ selectDistinct: thenable, select: thenable })
    };
});

const SHARED_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

describe('refresh-external-reputation queries', () => {
    beforeEach(() => {
        mockRows.value = [];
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
});
