/**
 * @file useUnitPhotoFilter.ts
 * @description The chosen chip of a gallery with photos of units (HOS-55). Without groups the
 * gallery keeps the list it was given.
 */

import { type RefObject, useEffect, useMemo, useState } from 'react';
import { flushSync } from 'react-dom';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';
import {
    ALL_PHOTOS,
    buildPhotoFilters,
    type PhotoFilter,
    type PhotoGroup
} from '@/lib/units/gallery-filters';
import { bindUnitPhotoButtons } from '@/lib/units/unit-photo-buttons';

/** The photos of the units of a complex or hotel, as the island receives them. */
export interface UnitPhotoChoices<Photo> {
    readonly placeLabel: string;
    readonly groups: readonly PhotoGroup<Photo>[];
}

/**
 * Keeps the chosen chip and the photos it leaves on show.
 *
 * @param input.images - The photos of the place.
 * @param input.unitPhotos - The photos of the units; absent for a common listing.
 * @param input.rootRef - The gallery, where the chips are.
 * @param input.onFilter - Runs with each choice, before the chip is pressed.
 * @returns The chips, the chosen one, the photos on show and how many there are in all.
 */
export function useUnitPhotoFilter<Photo extends { readonly url: string }>({
    images,
    unitPhotos,
    locale,
    rootRef,
    onFilter
}: {
    readonly images: readonly Photo[];
    readonly unitPhotos: UnitPhotoChoices<Photo> | undefined;
    readonly locale: SupportedLocale;
    readonly rootRef: RefObject<HTMLElement | null>;
    readonly onFilter: () => void;
}): {
    readonly filters: readonly PhotoFilter<Photo>[];
    readonly activeId: string;
    readonly select: (id: string) => void;
    readonly visible: readonly Photo[];
    readonly total: number;
} {
    const filters = useMemo(
        () =>
            unitPhotos
                ? buildPhotoFilters({
                      general: images,
                      groups: unitPhotos.groups,
                      allLabel: createTranslations(locale).t('accommodations.units.gallery.all'),
                      placeLabel: unitPhotos.placeLabel
                  })
                : [],
        [images, unitPhotos, locale]
    );
    const [activeId, setActiveId] = useState(ALL_PHOTOS);
    const visible = filters.find(({ id }) => id === activeId)?.images ?? filters[0]?.images;
    const select = (id: string): void => {
        onFilter();
        setActiveId(id);
    };

    // biome-ignore lint/correctness/useExhaustiveDependencies: `select` only calls state setters; binding it again on each render would hide and show the buttons.
    useEffect(() => {
        const root = rootRef.current;
        if (!root || !unitPhotos) return;
        return bindUnitPhotoButtons({
            root,
            groupIds: unitPhotos.groups.map(({ id }) => id),
            select: (id) => flushSync(() => select(id))
        }).cleanup;
    }, [unitPhotos, rootRef]);

    return {
        filters,
        activeId,
        select,
        visible: visible ?? images,
        total: filters[0]?.count ?? images.length
    };
}
