/**
 * The units and common areas in the public detail of a listing (HOS-55).
 *
 * The answer is shared-cached: nothing here reads who asks. A failed read is an error, never an
 * empty list, or a complex would look like a place without units.
 *
 * @module services/accommodation-units/public-unit-projection
 */
import {
    accommodationCommonAreaModel,
    accommodationMediaModel,
    findPublicUnitGroups
} from '@repo/db';
import {
    type AccommodationFamily,
    type AccommodationMedia,
    type AccommodationPublicUnitFields,
    ModerationStatusEnum,
    PublicationStatusEnum,
    type PublicUnitPhoto,
    partitionGalleryByCap,
    type UnitNoun
} from '@repo/schemas';
import { readPhotoCommonAreaId, readPhotoUnitGroupId } from '@repo/service-core';

/** The columns of the listing row that say what it is and whether it was published. */
interface ListingFamilyColumns {
    readonly family?: AccommodationFamily;
    readonly unitNoun?: UnitNoun | null;
    readonly publicationStatus?: string;
}

/** Keeps only what a visitor may know of a photo. */
function toPublicPhoto(row: AccommodationMedia): PublicUnitPhoto {
    return {
        url: row.url,
        caption: row.caption ?? null,
        description: row.description ?? null,
        alt: row.alt ?? null,
        attribution: row.attribution ?? null
    };
}

/** The addresses of the photos the general gallery shows, its cover included. */
function readShownUrls(media: unknown): ReadonlySet<string> {
    const { featuredImage, gallery } = (media ?? {}) as {
        readonly featuredImage?: { readonly url: string } | null;
        readonly gallery?: readonly { readonly url: string }[] | null;
    };
    return new Set(
        [...(featuredImage ? [featuredImage] : []), ...(gallery ?? [])].map(({ url }) => url)
    );
}

/** Groups photos by an owner id, in their order. Photos without that owner are left out. */
function groupPhotos({
    photos,
    readOwnerId
}: {
    readonly photos: readonly AccommodationMedia[];
    readonly readOwnerId: (input: { readonly photo: AccommodationMedia }) => string | null;
}): ReadonlyMap<string, readonly AccommodationMedia[]> {
    const byOwner = new Map<string, AccommodationMedia[]>();
    for (const photo of photos) {
        const ownerId = readOwnerId({ photo });
        if (ownerId === null) continue;
        const list = byOwner.get(ownerId);
        if (list) list.push(photo);
        else byOwner.set(ownerId, [photo]);
    }
    return byOwner;
}

/**
 * Reads the public family, unit groups and common areas of one listing. A common listing answers
 * the empty shape without any query; a complex or hotel costs three, whatever its number of groups.
 *
 * The photos of a group are cut at the owner's `max_photos_per_unit`, its cover included. The ones
 * of a common area belong to the general gallery and share its cap, so an area shows only those
 * the projected gallery still has.
 *
 * A listing in DRAFT only gets here through its preview link, and shows the units it would publish.
 *
 * @param input.listing - The listing row with its gallery already projected for the public.
 * @param input.unitPhotoCap - The owner's effective `max_photos_per_unit`; 0 without the key.
 * @param input.includePhotos - `false` saves the photo query for a reader that shows none (the AI
 *   chat); every photo list is then empty.
 * @returns The five public fields.
 */
export async function buildPublicUnitFields({
    listing,
    unitPhotoCap,
    includePhotos = true
}: {
    readonly listing: { readonly id: string; readonly media?: unknown };
    readonly unitPhotoCap: number;
    readonly includePhotos?: boolean;
}): Promise<AccommodationPublicUnitFields> {
    // TYPE-WORKAROUND: the row carries these columns, which the entity schema does not declare.
    const {
        family = 'SINGLE',
        unitNoun = null,
        publicationStatus
    } = listing as ListingFamilyColumns;
    if (family === 'SINGLE') {
        return { family, unitNoun: null, unitCount: 0, unitGroups: [], commonAreas: [] };
    }

    const accommodationId = listing.id;
    const [groups, areas, media] = await Promise.all([
        findPublicUnitGroups({
            accommodationId,
            forDraftPreview: publicationStatus === PublicationStatusEnum.DRAFT
        }),
        accommodationCommonAreaModel.findByAccommodation({ accommodationId }),
        includePhotos
            ? accommodationMediaModel.findByAccommodations({
                  accommodationIds: [accommodationId],
                  owner: 'all',
                  state: 'visible'
              })
            : new Map<string, AccommodationMedia[]>()
    ]);
    const approved = (media.get(accommodationId) ?? []).filter(
        ({ moderationState }) => moderationState === ModerationStatusEnum.APPROVED
    );
    const photosByGroup = groupPhotos({ photos: approved, readOwnerId: readPhotoUnitGroupId });
    const shownUrls = readShownUrls(listing.media);
    const photosByArea = groupPhotos({
        photos: approved.filter(({ url }) => shownUrls.has(url)),
        readOwnerId: readPhotoCommonAreaId
    });

    return {
        family,
        unitNoun,
        unitCount: groups.reduce((total, { operativeCount }) => total + operativeCount, 0),
        unitGroups: groups.map((group) => ({
            ...group,
            photos: partitionGalleryByCap({
                items: photosByGroup.get(group.id) ?? [],
                cap: unitPhotoCap
            }).shown.map(toPublicPhoto)
        })),
        commonAreas: areas.map((area) => ({
            id: area.id,
            kind: area.kind,
            name: area.name,
            nameI18n: area.nameI18n,
            description: area.description,
            descriptionI18n: area.descriptionI18n,
            schedule: area.schedule,
            isPaidExtra: area.isPaidExtra,
            photos: (photosByArea.get(area.id) ?? []).map(toPublicPhoto)
        }))
    };
}
