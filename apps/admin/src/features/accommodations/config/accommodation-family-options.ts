/**
 * How the panel names the category of an accommodation (HOS-55): the filter and the column of the
 * list read it from here, so they cannot drift apart.
 */
import type { TranslationKey } from '@repo/i18n';
import { ACCOMMODATION_FAMILIES, type AccommodationFamily } from '@repo/schemas';
import type { ColumnTFunction } from '@/components/entity-list/types';
import { BadgeColor, type BadgeOption } from '@/components/table/DataTable';

/** A `Record` over the families, so a new one cannot be added without its name here. */
const FAMILY_PRESENTATION: Readonly<
    Record<AccommodationFamily, { readonly labelKey: TranslationKey; readonly color: BadgeColor }>
> = {
    SINGLE: { labelKey: 'admin-filters.accommodationFamily.single', color: BadgeColor.GRAY },
    COMPLEX: { labelKey: 'admin-filters.accommodationFamily.complex', color: BadgeColor.TEAL },
    HOTEL: { labelKey: 'admin-filters.accommodationFamily.hotel', color: BadgeColor.INDIGO }
};

/**
 * Options of the category filter.
 *
 * @returns One option per category.
 */
export function getAccommodationFamilyFilterOptions(): ReadonlyArray<{
    readonly value: AccommodationFamily;
    readonly labelKey: TranslationKey;
}> {
    return ACCOMMODATION_FAMILIES.map((value) => ({
        value,
        labelKey: FAMILY_PRESENTATION[value].labelKey
    }));
}

/**
 * Localized badge options of the category column.
 *
 * @param args.t - The panel's translation function.
 * @returns One badge option per category.
 */
export function getAccommodationFamilyBadgeOptions({
    t
}: {
    readonly t: ColumnTFunction;
}): readonly BadgeOption[] {
    return ACCOMMODATION_FAMILIES.map((value) => ({
        value,
        label: t(FAMILY_PRESENTATION[value].labelKey),
        color: FAMILY_PRESENTATION[value].color
    }));
}
