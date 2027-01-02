/**
 * Seeds a complex, a hotel and a hostel with their units for the test users that own them
 * (HOS-55). Groups, units, photos of groups, common areas, occupancy and publication go through
 * the same services and rules the product uses; only the listing row is born at the model, like
 * the common one of `hostAccommodation.ts`, because creating through the service needs the
 * feature flag of the program, which stays off.
 *
 * Running it again does nothing twice: the listing, its groups, common areas and gallery photos
 * have deterministic ids, and a run cut before the publication resumes where it stopped.
 *
 * @module test-users/unitListings
 */
import {
    AccommodationCommonAreaModel,
    AccommodationMediaModel,
    AccommodationModel,
    AccommodationUnitGroupModel,
    accommodationOccupancy,
    accommodationUnitModel,
    amenities,
    type DrizzleClient,
    inArray,
    rAccommodationAmenity,
    type SelectAccommodationUnit
} from '@repo/db';
import {
    AccommodationCreateInputSchema,
    ModerationStatusEnum,
    PermissionEnum,
    PreferredContactEnum,
    PublicationStatusEnum,
    RoleEnum,
    UNLIMITED_LIMIT_VALUE
} from '@repo/schemas';
import type { Actor, ServiceOutput } from '@repo/service-core';
import {
    AccommodationCommonAreaService,
    AccommodationUnitGroupMediaService,
    AccommodationUnitGroupService,
    AccommodationUnitService,
    DestinationService,
    UnitOccupancyService
} from '@repo/service-core';
import { IMAGE_POOL_BY_TYPE } from '../data/accommodation/_image-pool.js';
import { buildAccommodationMediaRows } from '../utils/accommodation-media-builder.js';
import { deterministicFixtureId } from '../utils/deterministicFixtureId.js';
import { STATUS_ICONS } from '../utils/icons.js';
import { logger } from '../utils/logger.js';
import { resolveHostAccommodationDestination } from './hostDestination.js';
import { allowSameNightInTwoUnits } from './unitListings.gate.js';
import { publishSeedListing } from './unitListings.publication.js';
import type { UnitListingData } from './unitListings.schema.js';

/** Photos of the gallery of a listing with units. */
const GALLERY_SIZE = 6;

const fixtureId = (...parts: readonly string[]): string =>
    deterministicFixtureId({ seedKey: ['accommodation-unit-listing', ...parts].join(':') });

/**
 * The id of an example listing, the same on every database.
 *
 * @param input.key - The key of the listing in the example data
 */
export function exampleUnitListingId({ key }: { readonly key: string }): string {
    return fixtureId(key);
}

/**
 * The id of a group of an example listing, the same on every database.
 *
 * @param input.listingKey - The key of the listing in the example data
 * @param input.groupKey - The key of the group in it
 */
export function exampleUnitGroupId({
    listingKey,
    groupKey
}: {
    readonly listingKey: string;
    readonly groupKey: string;
}): string {
    return fixtureId(listingKey, 'group', groupKey);
}

/** Gives the group the service creates its deterministic id. */
class SeededGroupModel extends AccommodationUnitGroupModel {
    constructor(private readonly seededId: string) {
        super();
    }
    override create(
        data: Parameters<AccommodationUnitGroupModel['create']>[0],
        tx?: DrizzleClient
    ) {
        return super.create({ ...data, id: this.seededId }, tx);
    }
}

/** Same for a common area. */
class SeededAreaModel extends AccommodationCommonAreaModel {
    constructor(private readonly seededId: string) {
        super();
    }
    override create(
        data: Parameters<AccommodationCommonAreaModel['create']>[0],
        tx?: DrizzleClient
    ) {
        return super.create({ ...data, id: this.seededId }, tx);
    }
}

/** The answer of a service, or its refusal as an error. */
async function unwrap<T>(output: Promise<ServiceOutput<T>>): Promise<T> {
    const { data, error } = await output;
    if (error) throw new Error(`${error.code}: ${error.message}`);
    return data as T;
}

/** The ids of the amenities named by slug. A slug the catalog lacks is an error. */
async function readAmenityIds({
    slugs,
    db
}: {
    readonly slugs: readonly string[];
    readonly db: DrizzleClient;
}): Promise<readonly string[]> {
    const rows = await db
        .select({ id: amenities.id, slug: amenities.slug })
        .from(amenities)
        .where(inArray(amenities.slug, [...slugs]));
    const found = new Set(rows.map(({ slug }) => slug));
    const unknown = slugs.filter((slug) => !found.has(slug));
    if (unknown.length > 0) {
        throw new Error(`Unknown amenities (run the required seed): ${unknown.join(', ')}`);
    }
    return rows.map(({ id }) => id);
}

interface Context {
    readonly listing: UnitListingData;
    readonly accommodationId: string;
    readonly actor: Actor;
    readonly db: DrizzleClient;
}

/** Creates the listing row in draft, unless it is there. */
async function ensureListingRow({
    listing,
    accommodationId,
    actor
}: Context): Promise<{ status: string; isDeleted: boolean; destinationId: string }> {
    const model = new AccommodationModel();
    const existing = await model.findOne({ id: accommodationId });
    if (existing) {
        return {
            status: existing.publicationStatus,
            isDeleted: Boolean(existing.deletedAt),
            destinationId: existing.destinationId
        };
    }
    const { destinationId, coordinates } = await resolveHostAccommodationDestination();
    const slugPart = listing.ownerEmail.split('@')[0] ?? listing.key;
    const row = AccommodationCreateInputSchema.parse({
        slug: listing.slug,
        name: listing.name,
        summary: listing.summary,
        description: listing.description,
        type: listing.type,
        family: listing.family,
        unitNoun: listing.unitNoun,
        plannedUnitCount: listing.groups.reduce((sum, { unitCount }) => sum + unitCount, 0),
        ownerId: actor.id,
        destinationId,
        contactInfo: {
            personalEmail: `contacto+${slugPart}@hospeda-seed.test`,
            mobilePhone: '+5493442100000',
            preferredEmail: PreferredContactEnum.HOME,
            preferredPhone: PreferredContactEnum.MOBILE
        },
        location: { coordinates, street: listing.street, number: listing.number },
        policies: { paymentMethods: ['cash'], smokingAllowed: 'no', minNights: 2, maxNights: 20 },
        reviewsCount: 0,
        averageRating: 0
    });
    await model.create({
        ...row,
        id: accommodationId,
        publicationStatus: PublicationStatusEnum.DRAFT,
        createdById: actor.id,
        updatedById: actor.id
    } as Parameters<AccommodationModel['create']>[0]);
    return { status: PublicationStatusEnum.DRAFT, isDeleted: false, destinationId };
}

/** The amenities of the whole listing and its gallery. */
async function ensureListingContent({ listing, accommodationId, db }: Context): Promise<void> {
    const amenityIds = await readAmenityIds({ slugs: listing.amenities, db });
    await db
        .insert(rAccommodationAmenity)
        .values(amenityIds.map((amenityId) => ({ accommodationId, amenityId, isOptional: false })))
        .onConflictDoNothing();

    const pool = IMAGE_POOL_BY_TYPE[listing.type as keyof typeof IMAGE_POOL_BY_TYPE];
    const [featuredImage, ...gallery] = pool.slice(0, GALLERY_SIZE);
    if (!featuredImage) return;
    const mediaModel = new AccommodationMediaModel();
    const rows = buildAccommodationMediaRows({
        accommodationId,
        media: { featuredImage, gallery }
    });
    for (const [index, row] of rows.entries()) {
        const id = fixtureId(listing.key, 'photo', String(index));
        if (await mediaModel.findOne({ id, unitGroupId: null })) continue;
        await mediaModel.create({ ...row, id });
    }
}

/** The groups with their units and photos. */
async function ensureGroups({ listing, accommodationId, actor, db }: Context): Promise<void> {
    const groups = await new AccommodationUnitGroupModel().findByAccommodation({
        accommodationId
    });
    const live = new Set(groups.map(({ id }) => id));
    const media = new AccommodationUnitGroupMediaService({});
    const mediaModel = new AccommodationMediaModel();
    for (const group of listing.groups) {
        const groupId = exampleUnitGroupId({ listingKey: listing.key, groupKey: group.key });
        if (!live.has(groupId)) {
            const { key: _key, amenities: slugs, photos: _photos, priceMinor, ...values } = group;
            const amenityIds = await readAmenityIds({ slugs, db });
            const service = new AccommodationUnitGroupService(
                {},
                { groupModel: new SeededGroupModel(groupId) }
            );
            await unwrap(
                service.create({
                    actor,
                    accommodationId,
                    // The service takes pesos and stores centavos.
                    data: { ...values, price: priceMinor / 100 },
                    amenityIds
                })
            );
        }
        const { items } = await mediaModel.findByAccommodation({
            accommodationId,
            owner: { unitGroupId: groupId },
            state: 'visible',
            pageSize: 200
        });
        const urls = new Set(items.map(({ url }) => url));
        for (const photo of group.photos.filter(({ url }) => !urls.has(url))) {
            await unwrap(
                media.add({
                    actor,
                    accommodationId,
                    groupId,
                    media: { ...photo, moderationState: ModerationStatusEnum.APPROVED },
                    maxPhotos: UNLIMITED_LIMIT_VALUE
                })
            );
        }
    }
}

/** The shared spaces. */
async function ensureCommonAreas({ listing, accommodationId, actor }: Context): Promise<void> {
    const areas = await new AccommodationCommonAreaModel().findByAccommodation({
        accommodationId
    });
    const live = new Set(areas.map(({ id }) => id));
    for (const area of listing.commonAreas) {
        const areaId = fixtureId(listing.key, 'area', area.kind);
        if (live.has(areaId)) continue;
        const service = new AccommodationCommonAreaService(
            {},
            { areaModel: new SeededAreaModel(areaId) }
        );
        await unwrap(service.create({ actor, accommodationId, data: area }));
    }
}

/** Finds the units the data names by group and position. */
async function readUnitResolver({
    listing,
    accommodationId
}: Context): Promise<(ref: { group: string; unit: number }) => SelectAccommodationUnit> {
    const units = await accommodationUnitModel.findByAccommodation({ accommodationId });
    return ({ group, unit }) => {
        const groupId = exampleUnitGroupId({ listingKey: listing.key, groupKey: group });
        const found = units.filter(({ unitGroupId }) => unitGroupId === groupId)[unit - 1];
        if (!found) throw new Error(`The listing ${listing.key} lacks the unit ${group}#${unit}`);
        return found;
    };
}

/** `YYYY-MM-DD` of a day counted from another, in UTC. */
const dayAfter = (from: Date, days: number): string =>
    new Date(from.getTime() + days * 86_400_000).toISOString().slice(0, 10);

/**
 * Blocks the example nights from today. Units that already have some occupancy are left alone, so
 * running it another day adds nothing.
 */
async function ensureOccupancy(context: Context): Promise<void> {
    const { listing, accommodationId, actor, db } = context;
    if (listing.occupancy.length === 0) return;
    const resolve = await readUnitResolver(context);
    const service = new UnitOccupancyService({});
    const today = new Date();
    for (const stay of listing.occupancy) {
        const unitIds = stay.units.map((ref) => resolve(ref).id);
        const [taken] = await db
            .select({ id: accommodationOccupancy.id })
            .from(accommodationOccupancy)
            .where(inArray(accommodationOccupancy.unitId, unitIds))
            .limit(1);
        if (taken) continue;
        if (await allowSameNightInTwoUnits({ db, databaseUrl: process.env.HOSPEDA_DATABASE_URL })) {
            logger.warn(
                `${STATUS_ICONS.Warning}  Dropped the pre-units occupancy index on this local database (HOS-55 U14.9 removes it for good)`
            );
        }
        await unwrap(
            service.applyBatch({
                actor,
                accommodationId,
                unitIds,
                from: dayAfter(today, stay.startsInDays),
                to: dayAfter(today, stay.startsInDays + stay.nights),
                action: 'block',
                note: stay.note
            })
        );
    }
}

/**
 * Ensures the example listing of a test user exists, complete and published.
 *
 * A listing somebody already moved out of draft is not rebuilt: only its occupancy is ensured.
 * A soft-deleted one is left deleted.
 *
 * @param input.ownerId - The test user
 * @param input.listing - The example data of the listing
 * @param input.db - The client the seed writes with
 * @returns `'published'` when this run published it, `'skipped'` otherwise
 * @throws {Error} When a service refuses, or the required seed is missing
 */
export async function ensureUnitListing({
    ownerId,
    listing,
    db
}: {
    readonly ownerId: string;
    readonly listing: UnitListingData;
    readonly db: DrizzleClient;
}): Promise<'published' | 'skipped'> {
    const actor: Actor = {
        id: ownerId,
        roles: [RoleEnum.HOST],
        permissions: [
            PermissionEnum.ACCOMMODATION_UPDATE_OWN,
            PermissionEnum.ACCOMMODATION_OCCUPANCY_MANAGE
        ]
    };
    const accommodationId = exampleUnitListingId(listing);
    const context: Context = { listing, accommodationId, actor, db };
    const { status, isDeleted, destinationId } = await ensureListingRow(context);
    if (isDeleted) return 'skipped';

    const isDraft = status === PublicationStatusEnum.DRAFT;
    if (isDraft) {
        await ensureListingContent(context);
        await ensureGroups(context);
        await ensureCommonAreas(context);
        const resolve = await readUnitResolver(context);
        const unitService = new AccommodationUnitService({});
        for (const ref of listing.outOfService) {
            await unwrap(
                unitService.patch({
                    actor,
                    accommodationId,
                    unitId: resolve(ref).id,
                    data: { outOfService: true }
                })
            );
        }
        await publishSeedListing({
            listingId: accommodationId,
            ownerId,
            storedUnitIds: new Set(listing.stored.map((ref) => resolve(ref).id))
        });
    }
    await new DestinationService({}).updateAccommodationsCount(destinationId);
    await ensureOccupancy(context);

    logger.info(
        `${STATUS_ICONS.Success}    Example listing "${listing.name}" for ${listing.ownerEmail} (${isDraft ? 'published' : 'already there'})`
    );
    return isDraft ? 'published' : 'skipped';
}
