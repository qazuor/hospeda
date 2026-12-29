/**
 * Rows of a complex for the public read suites (HOS-55): groups, units, areas and photos.
 */
import {
    accommodationCommonAreas,
    accommodationMedia,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    amenities,
    eq,
    getDb,
    rAccommodationUnitGroupAmenity
} from '@repo/db';
import { AmenitiesTypeEnum, PublicationStatusEnum } from '@repo/schemas';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from './seed-public-accommodation';

/** Every seeded unit has it in its name, which no public answer may carry. */
export const UNIT_NAME_MARK = 'SECRETO';

/** The whole public shape. A new key here is a decision, not a side effect. */
export const PUBLIC_GROUP_KEYS = [
    'amenities',
    'areaM2',
    'bathroomKind',
    'bathrooms',
    'bedrooms',
    'beds',
    'capacity',
    'currency',
    'description',
    'descriptionI18n',
    'id',
    'name',
    'nameI18n',
    'operativeCount',
    'photos',
    'price',
    'saleMode'
];
export const PUBLIC_AREA_KEYS = [
    'description',
    'descriptionI18n',
    'id',
    'isPaidExtra',
    'kind',
    'name',
    'nameI18n',
    'photos',
    'schedule'
];
export const PUBLIC_PHOTO_KEYS = ['alt', 'attribution', 'caption', 'description', 'url'];
export const PUBLIC_AMENITY_KEYS = ['amenityId', 'icon', 'slug'];
/** What the seeded common listing answered before the units existed. */
export const COMMON_LISTING_KEYS = [
    'averageRating',
    'cityDestination',
    'contactInfo',
    'createdAt',
    'description',
    'descriptionI18n',
    'destinationId',
    'extraInfo',
    'hasWhatsapp',
    'id',
    'isFeatured',
    'isVerified',
    'location',
    'media',
    'name',
    'nameI18n',
    'owner',
    'policies',
    'price',
    'reviewsCount',
    'seo',
    'slug',
    'socialNetworks',
    'summary',
    'summaryI18n',
    'type'
];
/** What it carries since. */
export const NO_UNITS = {
    family: 'SINGLE',
    unitNoun: null,
    unitCount: 0,
    unitGroups: [],
    commonAreas: []
};

/** The address of a test photo. */
export const urlOf = (name: string) =>
    `https://res.cloudinary.com/hospeda/image/upload/v1/${name}.jpg`;

/** Inserts a photo: visible, approved and of the general gallery, unless told otherwise. */
export async function addPhoto(
    accommodationId: string,
    name: string,
    values: Partial<typeof accommodationMedia.$inferInsert> = {}
): Promise<void> {
    await getDb()
        .insert(accommodationMedia)
        .values({
            accommodationId,
            url: urlOf(name),
            sortOrder: 0,
            moderationState: 'APPROVED',
            state: 'visible',
            ...values
        });
}

/** Adds a group with a price; its units go apart. */
export async function addGroup(
    accommodationId: string,
    values: Partial<typeof accommodationUnitGroups.$inferInsert> = {}
): Promise<string> {
    const [group] = await getDb()
        .insert(accommodationUnitGroups)
        .values({ accommodationId, name: 'Cabaña', priceMinor: 5_000_050, ...values })
        .returning({ id: accommodationUnitGroups.id });
    if (!group) throw new Error('group was not inserted');
    return group.id;
}

/** Adds `count` units, published and in service unless told otherwise. */
export async function addUnits(
    accommodationId: string,
    unitGroupId: string,
    count: number,
    values: Partial<typeof accommodationUnits.$inferInsert> = {}
): Promise<string[]> {
    const rows = await getDb()
        .insert(accommodationUnits)
        .values(
            Array.from({ length: count }, () => ({
                accommodationId,
                unitGroupId,
                name: `${UNIT_NAME_MARK} ${crypto.randomUUID().slice(0, 8)}`,
                status: 'PUBLISHED' as const,
                ...values
            }))
        )
        .returning({ id: accommodationUnits.id });
    return rows.map(({ id }) => id);
}

/** Adds a common area. */
export async function addArea(
    accommodationId: string,
    values: Partial<typeof accommodationCommonAreas.$inferInsert> = {}
): Promise<string> {
    const [area] = await getDb()
        .insert(accommodationCommonAreas)
        .values({ accommodationId, kind: 'POOL', name: 'Pileta', ...values })
        .returning({ id: accommodationCommonAreas.id });
    if (!area) throw new Error('area was not inserted');
    return area.id;
}

/** Creates an amenity and gives it to a group. */
export async function addGroupAmenity(unitGroupId: string) {
    const [amenity] = await getDb()
        .insert(amenities)
        .values({
            slug: `hos55-${unitGroupId.slice(0, 8)}`,
            icon: 'Fan',
            type: AmenitiesTypeEnum.CLIMATE_CONTROL
        })
        .returning({ id: amenities.id, slug: amenities.slug });
    if (!amenity) throw new Error('amenity was not inserted');
    await getDb()
        .insert(rAccommodationUnitGroupAmenity)
        .values({ unitGroupId, amenityId: amenity.id });
    return amenity;
}

/** A published complex without groups. */
export async function seedComplex(
    { ownerId, destinationId }: Pick<SeededPublicAccommodation, 'ownerId' | 'destinationId'>,
    publicationStatus = PublicationStatusEnum.PUBLISHED
) {
    const listing = await seedPublicAccommodation({ ownerId, destinationId });
    await getDb()
        .update(accommodations)
        .set({ family: 'COMPLEX', unitNoun: 'CABIN', plannedUnitCount: 97, publicationStatus })
        .where(eq(accommodations.id, listing.id));
    return listing;
}

/** A complex with one group of one operative unit. */
export async function seedSmallComplex(
    owner: Pick<SeededPublicAccommodation, 'ownerId' | 'destinationId'>
) {
    const listing = await seedComplex(owner);
    const groupId = await addGroup(listing.id);
    const [unitId] = await addUnits(listing.id, groupId, 1);
    return { ...listing, groupId, unitId: unitId as string };
}
