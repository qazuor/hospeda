import { PublicationStatusEnum as Publication } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    bucketOwnerListings,
    excludePurgedOwnerListings,
    resolveOwnerListingBucket
} from '@/lib/listing/owner-listing-buckets';

describe('owner listing buckets (D6)', () => {
    it.each([
        [Publication.PUBLISHED, 'published'],
        [Publication.DRAFT, 'drafts'],
        [Publication.UNPUBLISHED_BY_BILLING, 'drafts'],
        [Publication.MODERATED, 'drafts'],
        [Publication.ARCHIVED, 'archived'],
        [Publication.PURGED, 'deleted']
    ] as const)('groups publication state %s as %s', (publicationStatus, bucket) => {
        expect(resolveOwnerListingBucket({ listing: { publicationStatus } })).toBe(bucket);
    });

    it('preserves order and identity, buckets only the current page, and does not mutate input', () => {
        const listings = Object.freeze([
            Object.freeze({ id: 'draft-a', publicationStatus: Publication.DRAFT }),
            Object.freeze({ id: 'published', publicationStatus: Publication.PUBLISHED }),
            Object.freeze({ id: 'draft-b', publicationStatus: Publication.MODERATED })
        ]);
        const buckets = bucketOwnerListings({ listings });
        expect(buckets.drafts).toEqual([listings[0], listings[2]]);
        expect(buckets.published[0]).toBe(listings[1]);
        expect(buckets.archived).toEqual([]);
        expect(buckets.deleted).toEqual([]);
        expect(Object.values(buckets).flat()).toHaveLength(listings.length);
        expect(bucketOwnerListings({ listings: [] })).toEqual({
            published: [],
            drafts: [],
            archived: [],
            deleted: []
        });
    });
});

describe('excludePurgedOwnerListings (HOS-2948)', () => {
    it('keeps only listings the owner still has, preserving order and identity', () => {
        // Arrange: one live listing next to purged ones sharing its display name
        const live = Object.freeze({ id: 'live', publicationStatus: Publication.PUBLISHED });
        const draft = Object.freeze({ id: 'draft', publicationStatus: Publication.DRAFT });
        const listings = Object.freeze([
            Object.freeze({ id: 'purged-a', publicationStatus: Publication.PURGED }),
            live,
            Object.freeze({ id: 'purged-b', publicationStatus: Publication.PURGED }),
            draft
        ]);

        // Act
        const result = excludePurgedOwnerListings({ listings });

        // Assert
        expect(result).toEqual([live, draft]);
        expect(result[0]).toBe(live);
        expect(listings).toHaveLength(4);
    });

    it('returns an empty list when every listing is purged', () => {
        const listings = [{ id: 'p', publicationStatus: Publication.PURGED }];
        expect(excludePurgedOwnerListings({ listings })).toEqual([]);
    });
});
