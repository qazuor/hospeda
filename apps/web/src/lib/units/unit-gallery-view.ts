/**
 * @file unit-gallery-view.ts
 * @description The photos of the units of a complex or hotel (HOS-55), ready for the gallery and
 * the photo page. Server code only: the translator reads the full catalog.
 *
 * They are for showing only: the cover, the image to share and the structured data of a listing
 * keep using the photos of the place.
 */

import type { AccommodationPublicUnitFields } from '@repo/schemas';
import { createTranslations, type SupportedLocale } from '../i18n';
import { extractGalleryItems, type GalleryItem } from '../media';
import { resolveOwnerText } from './unit-group-view';
import { placeOf } from './unit-page-facts';

/** A photo of a group, always with a text that describes it. */
export type UnitPhoto = GalleryItem & { readonly alt: string };

/** The photos of one group, under the name its card has. */
export interface UnitPhotoGroup {
    readonly id: string;
    readonly label: string;
    readonly labelLang?: string;
    readonly images: readonly UnitPhoto[];
}

/** What a gallery needs to offer the chips of a complex or hotel. */
export interface UnitPhotos {
    readonly placeLabel: string;
    readonly groups: readonly UnitPhotoGroup[];
}

/**
 * Reads the photos of the groups.
 *
 * @param input.units - The public unit fields; absent for a common listing.
 * @param input.type - The type of the listing, which tells a hostel from a hotel.
 * @param input.locale - The language of the page.
 * @returns The photos by group, or `null` when no group has any.
 */
export function buildUnitPhotos({
    units,
    type,
    locale
}: {
    readonly units: AccommodationPublicUnitFields | undefined;
    readonly type: string;
    readonly locale: SupportedLocale;
}): UnitPhotos | null {
    if (!units) return null;
    const { t } = createTranslations(locale);
    const groups = units.unitGroups.flatMap((group): UnitPhotoGroup[] => {
        const name = resolveOwnerText({ text: group.name, i18n: group.nameI18n, locale }) ?? {
            text: group.name
        };
        const images = extractGalleryItems({ media: { gallery: group.photos } }).map((photo) => ({
            ...photo,
            alt:
                photo.alt ??
                photo.caption ??
                t('accommodations.units.card.photoAlt', undefined, { name: name.text })
        }));
        if (images.length === 0) return [];
        return [
            {
                id: group.id,
                label: name.text,
                ...(name.lang ? { labelLang: name.lang } : {}),
                images
            }
        ];
    });
    if (groups.length === 0) return null;
    const place = placeOf({ family: units.family, type });
    return { placeLabel: t(`accommodations.units.gallery.place.${place}`), groups };
}
