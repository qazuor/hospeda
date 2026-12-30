/**
 * Where each photo of a conversion ends (HOS-55, U13.9). The preview counts with it and the
 * application writes it, so what the owner was told is what happens. Pure.
 *
 * @module services/accommodation-conversion/photo-placement
 */
import type { ConversionPlan } from '@repo/schemas';
import type { ConversionPhoto, ConversionSource } from './conversion-source-reader';

/**
 * The photo caps of the owner's plan, as the API reads them for any upload: `-1` is unlimited and
 * `0` means the plan grants none.
 */
export interface ConversionPhotoCaps {
    /** Of the general gallery. The cover does not count. */
    readonly gallery: number;
    /** Of each group. Its first photo counts too. */
    readonly unitGroup: number;
}

/** Reads the caps that rule the listing that stays. */
export type ReadConversionPhotoCaps = (args: {
    readonly listingId: string;
}) => Promise<ConversionPhotoCaps>;

/** Where one photo ends. */
export interface ConversionPhotoPlacement {
    readonly photo: ConversionPhoto;
    /** The listing it is in before the conversion. */
    readonly listingId: string;
    readonly isArchived: boolean;
    /** Its group, also when it is archived for being over the cap of that group. */
    readonly unitGroupId: string | null;
    readonly sortOrder: number;
}

/**
 * The room of a gallery. A plan that grants nothing is not a cap: the owner still has to contract
 * one that covers units, and the preview gives notice of it. When it is applied it only happens with
 * drafts, where archiving would hide every photo and nothing brings them back when a plan arrives.
 */
const roomOf = (cap: number | undefined): number =>
    cap === undefined || cap <= 0 ? Number.POSITIVE_INFINITY : cap;

/**
 * Places every photo: the ones of the listing that stays first, and then those of each origin, in
 * the order of the units of the plan. Each gallery is numbered without holes, and what does not
 * fit in its cap is archived from the end.
 *
 * An origin gives its old cover first: it was the photo the owner had chosen to show.
 *
 * @param input.source - The listings, as they were read
 * @param input.plan - A plan that fits them
 * @param input.caps - The caps. Without them nothing is archived but what the plan says
 * @throws {Error} When the plan has no place for a photo
 */
export function placeConversionPhotos({
    source,
    plan,
    caps
}: {
    readonly source: ConversionSource;
    readonly plan: ConversionPlan;
    readonly caps?: ConversionPhotoCaps;
}): readonly ConversionPhotoPlacement[] {
    const places = new Map(plan.photos.map((place) => [place.photoId as string, place]));
    const unitOrder = new Map(
        plan.units.map(({ sourceListingId }, index) => [sourceListingId as string | null, index])
    );
    const orderOf = (id: string) =>
        id === source.targetId ? -1 : (unitOrder.get(id) ?? plan.units.length);
    const listings = [...source.listings].sort((a, b) => orderOf(a.id) - orderOf(b.id));

    const nextIn = new Map<string | null, number>();
    const usedIn = new Map<string | null, number>();
    return listings.flatMap(({ id: listingId, photos }) =>
        [...photos]
            .sort(
                (a, b) =>
                    (listingId === source.targetId
                        ? 0
                        : Number(b.isFeatured) - Number(a.isFeatured)) || a.sortOrder - b.sortOrder
            )
            .map((photo): ConversionPhotoPlacement => {
                const place = places.get(photo.id);
                if (!place) throw new Error(`The plan has no place for the photo ${photo.id}`);
                if (place.destination === 'ARCHIVED') {
                    const { sortOrder } = photo;
                    return { photo, listingId, isArchived: true, unitGroupId: null, sortOrder };
                }
                const unitGroupId = place.destination === 'GROUP' ? place.groupId : null;
                if (photo.id !== plan.coverPhotoId) {
                    const used = usedIn.get(unitGroupId) ?? 0;
                    if (used >= roomOf(unitGroupId ? caps?.unitGroup : caps?.gallery)) {
                        const { sortOrder } = photo;
                        return { photo, listingId, isArchived: true, unitGroupId, sortOrder };
                    }
                    usedIn.set(unitGroupId, used + 1);
                }
                const sortOrder = nextIn.get(unitGroupId) ?? 0;
                nextIn.set(unitGroupId, sortOrder + 1);
                return { photo, listingId, isArchived: false, unitGroupId, sortOrder };
            })
    );
}
