/**
 * The photos of a unit group do not spend the photo cap of the listing nor complete it, and the
 * ones of a common area do (HOS-4023, HOS-55 AC-3.5).
 *
 * Every count of the API over real rows: step 7, the upload counter, the allowance the editor
 * shows, and the publish requirements. The readers open no transaction, so the rows are
 * committed and deleted afterwards.
 */
import {
    AccommodationModel,
    accommodationCommonAreas,
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    experienceMedia,
    getDb,
    venueMedia
} from '@repo/db';
import { type Accommodation, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resolveVisibleGalleryCount } from '../../../src/routes/media/gallery-count';
import { evaluateListingsPublishCompleteness } from '../../../src/services/listing-publication/listing-publish-completeness-batch';
import { injectClock } from '../../../src/utils/clock';
import { resolveListingPhotoAllowance } from '../../../src/utils/listing-access/photo-allowance';
import {
    countListingGalleryPhotos,
    type ListingPhotoVertical,
    listingGalleryPhotoLimit
} from '../../../src/utils/listing-access/photo-limit';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

const DRAFT = PublicationStatusEnum.DRAFT;
const photo = {
    url: 'https://example.test/hos55.jpg',
    state: 'visible',
    moderationState: 'APPROVED'
} as const;

let ownerId: string;
let destinationId: string;

beforeAll(async () => {
    await testDb.setup();
    injectClock({ clock: { now: () => new Date('2026-12-26T12:00:00.000Z') } });
    ownerId = (await createOwner()).id;
    destinationId = await createVerticalDestination();
});

afterAll(async () => {
    await testDb.teardown();
});

/** A complex with one unit group, its only unit and one common area, and no photos. */
async function createComplex() {
    const accommodationId = await createListing({ ownerId, destinationId, status: DRAFT });
    const db = getDb();
    await db
        .delete(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, accommodationId));
    await db
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
        .where(eq(accommodations.id, accommodationId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({
            accommodationId,
            name: 'Cabaña para 4',
            priceMinor: 4_500_000,
            capacity: 4,
            bedrooms: 1,
            bathrooms: 1
        })
        .returning();
    const [area] = await db
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta' })
        .returning();
    if (!group || !area) throw new Error('Failed to insert the complex');
    await db
        .insert(accommodationUnits)
        .values({ accommodationId, unitGroupId: group.id, name: 'Cabaña 1' });
    return { accommodationId, unitGroupId: group.id, commonAreaId: area.id };
}

/** What each counter of the API answers for a listing. */
async function counts(vertical: ListingPhotoVertical, listingId: string) {
    const { used } = await countListingGalleryPhotos({ vertical, listingId });
    const { requested } = await listingGalleryPhotoLimit({ vertical })({ listingId });
    const upload = await resolveVisibleGalleryCount({
        entityType: vertical,
        entityId: listingId,
        entity: null
    });
    const allowance = await resolveListingPhotoAllowance({
        vertical,
        listingId,
        ownerId,
        publicationStatus: DRAFT
    });
    return { used, requested, upload, allowance: allowance.used };
}

/** The publish requirements an accommodation still misses. */
async function missing(accommodationId: string): Promise<readonly string[]> {
    const listing = await new AccommodationModel().findById(accommodationId);
    const result = await evaluateListingsPublishCompleteness({
        vertical: VerticalEnum.ACCOMMODATION,
        listings: [listing as unknown as Accommodation]
    });
    return result.get(accommodationId) ?? [];
}

describe('photo counts of a complex (AC-3.5)', () => {
    it('counts the general and common area photos, never the group ones nor the cover', async () => {
        // Arrange
        const { accommodationId, unitGroupId, commonAreaId } = await createComplex();
        const row = { ...photo, accommodationId };
        await getDb()
            .insert(accommodationMedia)
            .values([
                { ...row, isFeatured: true, sortOrder: 0 },
                { ...row, sortOrder: 1 },
                { ...row, sortOrder: 2 },
                { ...row, commonAreaId, sortOrder: 3 },
                { ...row, unitGroupId, sortOrder: 0 },
                { ...row, unitGroupId, sortOrder: 1 },
                { ...row, unitGroupId, sortOrder: 2 }
            ]);

        // Act
        const result = await counts(VerticalEnum.ACCOMMODATION, accommodationId);

        // Assert
        expect(result).toEqual({ used: 3, requested: 4, upload: 3, allowance: 3 });
    });

    it('still asks for a general photo to publish when only the group has photos', async () => {
        // Arrange
        const { accommodationId, unitGroupId } = await createComplex();
        const row = { ...photo, accommodationId };
        await getDb()
            .insert(accommodationMedia)
            .values({ ...row, unitGroupId, sortOrder: 0 });

        // Act
        const onlyGroup = await missing(accommodationId);
        await getDb()
            .insert(accommodationMedia)
            .values({ ...row, isFeatured: true, sortOrder: 0 });
        const withCover = await missing(accommodationId);

        // Assert
        expect(onlyGroup).toEqual(['mainImage']);
        expect(withCover).toEqual([]);
    });
});

describe('photo counts of the other listings stay as they were', () => {
    it('counts the gallery of a common accommodation without its cover', async () => {
        // Arrange: a complete listing of the helper already has its cover.
        const accommodationId = await createListing({ ownerId, destinationId, status: DRAFT });
        const row = { ...photo, accommodationId };
        await getDb()
            .insert(accommodationMedia)
            .values([
                { ...row, sortOrder: 1 },
                { ...row, sortOrder: 2 }
            ]);

        // Act and assert
        expect(await counts(VerticalEnum.ACCOMMODATION, accommodationId)).toEqual({
            used: 2,
            requested: 3,
            upload: 2,
            allowance: 2
        });
        expect(await missing(accommodationId)).toEqual([]);
    });

    it.each([
        VerticalEnum.VENUE,
        VerticalEnum.EXPERIENCE
    ] as const)('counts the gallery of a %s', async (vertical) => {
        // Arrange
        const listingId = await createVerticalListing({
            vertical,
            ownerId,
            destinationId,
            status: DRAFT,
            complete: false
        });
        const rows = [true, false, false].map((isFeatured, sortOrder) => ({
            ...photo,
            isFeatured,
            sortOrder
        }));
        if (vertical === VerticalEnum.VENUE) {
            await getDb()
                .insert(venueMedia)
                .values(rows.map((row) => ({ ...row, venueId: listingId })));
        } else {
            await getDb()
                .insert(experienceMedia)
                .values(rows.map((row) => ({ ...row, experienceId: listingId })));
        }

        // Act and assert
        expect(await counts(vertical, listingId)).toEqual({
            used: 2,
            requested: 3,
            upload: 2,
            allowance: 2
        });
    });
});
