/**
 * @file gallery-filters.ts
 * @description The chips that filter the photos of a complex or hotel (HOS-55): all of them, the
 * ones of the place and the ones of each group of units. Pure and browser safe: every label
 * arrives translated.
 */

/** The chip that shows every photo. */
export const ALL_PHOTOS = 'all';

/** The chip of the photos of the place itself, common areas included. */
export const PLACE_PHOTOS = 'place';

/** The photos of one group of units. */
export interface PhotoGroup<Photo> {
    readonly id: string;
    /** The name the owner gave the group. */
    readonly label: string;
    /** Language of the label when it is not the one of the page. */
    readonly labelLang?: string;
    readonly images: readonly Photo[];
}

/** One chip and the photos it leaves on show. */
export interface PhotoFilter<Photo> extends PhotoGroup<Photo> {
    readonly count: number;
    /** URL of the first photo, for the thumbnail of the chip. */
    readonly cover: string;
}

/**
 * Builds the chips of a gallery.
 *
 * @param input.general - The photos of the place, in order.
 * @param input.groups - The groups of units with their photos, in the owner's order.
 * @param input.allLabel - "All".
 * @param input.placeLabel - "The complex", "The hotel" or "The hostel".
 * @returns The chips; none when no group has a photo, and none for a part without photos.
 */
export function buildPhotoFilters<Photo extends { readonly url: string }>({
    general,
    groups,
    allLabel,
    placeLabel
}: {
    readonly general: readonly Photo[];
    readonly groups: readonly PhotoGroup<Photo>[];
    readonly allLabel: string;
    readonly placeLabel: string;
}): readonly PhotoFilter<Photo>[] {
    const withPhotos = groups.filter(({ images }) => images.length > 0);
    if (withPhotos.length === 0) return [];
    const parts: readonly PhotoGroup<Photo>[] = [
        {
            id: ALL_PHOTOS,
            label: allLabel,
            images: [...general, ...withPhotos.flatMap(({ images }) => images)]
        },
        { id: PLACE_PHOTOS, label: placeLabel, images: general },
        ...withPhotos
    ];
    return parts.flatMap((part) => {
        const [first] = part.images;
        return first ? [{ ...part, count: part.images.length, cover: first.url }] : [];
    });
}
