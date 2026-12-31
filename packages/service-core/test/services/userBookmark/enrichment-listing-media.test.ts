/**
 * Regression coverage for listing bookmark thumbnails (HOS-372).
 *
 * `enrichBookmarksWithEntityInfo` used to read a venue's or experience's
 * featured image from the listing row's `media` JSONB blob. Photos now live in
 * the relational `venue_media` / `experience_media` tables, and the seeders
 * stopped filling that blob — so on a freshly seeded database every listing
 * favourite silently lost its thumbnail while every test stayed green, because
 * nothing asserted on this path at all.
 *
 * These tests pin the source of the URL, not merely that one comes back: the
 * blob is deliberately populated with a DIFFERENT url, so a regression back to
 * reading it fails loudly instead of coincidentally passing.
 */

import { EntityTypeEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const VENUE_ID = '390a09a5-dee0-5a59-83b1-21d4a62bd0c5';
const ACCOMMODATION_ID = '0c0a2c1e-6f0f-5c0e-9a39-0d6a4a1f7b11';
const EXPERIENCE_ID = '686b70d4-aa3f-57c6-8958-a83eca33cd69';

const RELATIONAL_URL = 'https://cdn.example.com/from-media-table.jpg';
/** The value a regression would surface — never expected in an assertion. */
const BLOB_URL = 'https://cdn.example.com/from-jsonb-blob.jpg';

const approvedCover = { isFeatured: true, moderationState: 'APPROVED', url: RELATIONAL_URL };

const mockFindByAccommodations = vi.fn();
const mockFindByVenues = vi.fn();
const mockFindByExperiences = vi.fn();
const mockSelect = vi.fn();

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    return {
        ...actual,
        getDb: () => ({ select: mockSelect }),
        accommodationMediaModel: { findByAccommodations: mockFindByAccommodations },
        venueMediaModel: { findByVenues: mockFindByVenues },
        experienceMediaModel: { findByExperiences: mockFindByExperiences }
    };
});

const { enrichBookmarksWithEntityInfo } = await import(
    '../../../src/services/userBookmark/userBookmark.enrichment.js'
);

/**
 * Stubs the Drizzle `select().from().where()` chain to return `rows`.
 *
 * Each test enriches a bookmark of ONE entity type, and the enrichment skips
 * the query for every type with no ids — so exactly one select is issued and it
 * is always the one under test. Indexing by call position would be wrong.
 */
function stubSelectChain(rows: readonly unknown[]): void {
    mockSelect.mockImplementation(() => ({
        from: () => ({ where: () => Promise.resolve(rows) })
    }));
}

describe('enrichBookmarksWithEntityInfo — listing thumbnails (HOS-372)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('should resolve a venue thumbnail from venue_media, not the blob', async () => {
        stubSelectChain([
            {
                id: VENUE_ID,
                name: 'La Parrilla del Puerto',
                slug: 'la-parrilla-del-puerto',
                // Present but must be ignored — the column is on its way out.
                media: { featuredImage: { url: BLOB_URL } }
            }
        ]);
        mockFindByVenues.mockResolvedValue(new Map([[VENUE_ID, [approvedCover]]]));

        const [enriched] = await enrichBookmarksWithEntityInfo([
            {
                id: 'bookmark-1',
                entityId: VENUE_ID,
                entityType: EntityTypeEnum.VENUE
            } as never
        ]);

        expect(enriched?.entityImage).toBe(RELATIONAL_URL);
        expect(enriched?.entityName).toBe('La Parrilla del Puerto');
        expect(mockFindByVenues).toHaveBeenCalledWith(
            expect.objectContaining({ venueIds: [VENUE_ID], state: 'visible' })
        );
    });

    it('should resolve an experience thumbnail from experience_media, not the blob', async () => {
        stubSelectChain([
            {
                id: EXPERIENCE_ID,
                name: 'Kayak al atardecer',
                slug: 'kayak-al-atardecer',
                media: { featuredImage: { url: BLOB_URL } }
            }
        ]);
        mockFindByExperiences.mockResolvedValue(new Map([[EXPERIENCE_ID, [approvedCover]]]));

        const [enriched] = await enrichBookmarksWithEntityInfo([
            {
                id: 'bookmark-2',
                entityId: EXPERIENCE_ID,
                entityType: EntityTypeEnum.EXPERIENCE
            } as never
        ]);

        expect(enriched?.entityImage).toBe(RELATIONAL_URL);
        expect(mockFindByExperiences).toHaveBeenCalledWith(
            expect.objectContaining({ experienceIds: [EXPERIENCE_ID], state: 'visible' })
        );
    });

    it('should return a null image when the listing has no featured row', async () => {
        // Non-featured rows must not be promoted into the thumbnail slot.
        stubSelectChain([{ id: VENUE_ID, name: 'Sin foto', slug: 'sin-foto', media: null }]);
        mockFindByVenues.mockResolvedValue(
            new Map([[VENUE_ID, [{ ...approvedCover, isFeatured: false }]]])
        );

        const [enriched] = await enrichBookmarksWithEntityInfo([
            {
                id: 'bookmark-3',
                entityId: VENUE_ID,
                entityType: EntityTypeEnum.VENUE
            } as never
        ]);

        expect(enriched?.entityImage).toBeNull();
    });

    describe.each([
        [EntityTypeEnum.ACCOMMODATION, ACCOMMODATION_ID, mockFindByAccommodations],
        [EntityTypeEnum.VENUE, VENUE_ID, mockFindByVenues],
        [EntityTypeEnum.EXPERIENCE, EXPERIENCE_ID, mockFindByExperiences]
    ])('the cover of a favorite %s (HOS-55)', (entityType, entityId, findMedia) => {
        it.each([
            ['APPROVED', RELATIONAL_URL],
            ['PENDING', null],
            ['REJECTED', null]
        ])('when it is %s gives the image %s', async (moderationState, image) => {
            stubSelectChain([{ id: entityId, name: 'Favorite', slug: 'favorite' }]);
            findMedia.mockResolvedValue(
                new Map([[entityId, [{ ...approvedCover, moderationState }]]])
            );

            const [enriched] = await enrichBookmarksWithEntityInfo([
                { id: 'bookmark-4', entityId, entityType } as never
            ]);

            expect(enriched).toMatchObject({ entityName: 'Favorite', entityImage: image });
        });
    });
});
