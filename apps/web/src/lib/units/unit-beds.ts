/**
 * @file unit-beds.ts
 * @description How the beds of a unit are told (HOS-55), on the public page and in the owner's
 * list. Safe in the browser: it reads only the keys the page ships.
 */

import type { BedKind, PublicUnitGroup } from '@repo/schemas';
import { createTranslations, type SupportedLocale, toRegionalLocaleTag } from '../i18n';

/** Beds whose second mention can drop the word "bed": "1 double bed and 2 singles". */
const ELIDABLE_BEDS: ReadonlySet<BedKind> = new Set(['SINGLE', 'DOUBLE', 'QUEEN', 'KING']);

/**
 * Joins with the "and" of the language: "a, b y c".
 *
 * @param input.items - The texts, in order
 * @param input.locale - The language of the page
 */
export function joinList({
    items,
    locale
}: {
    readonly items: readonly string[];
    readonly locale: SupportedLocale;
}): string {
    return new Intl.ListFormat(toRegionalLocaleTag({ locale }), { type: 'conjunction' }).format(
        items
    );
}

/**
 * "1 cama doble y 2 simples".
 *
 * @param input.beds - The beds of one unit
 * @param input.locale - The language of the page
 * @returns The text, or `null` when no bed is loaded
 */
export function describeBeds({
    beds,
    locale
}: {
    readonly beds: PublicUnitGroup['beds'];
    readonly locale: SupportedLocale;
}): string | null {
    const { tPlural } = createTranslations(locale);
    const items = beds
        .filter(({ count }) => count > 0)
        .map(({ kind, count }, index, shown) => {
            const previous = shown[index - 1]?.kind;
            const isElided =
                previous !== undefined && ELIDABLE_BEDS.has(previous) && ELIDABLE_BEDS.has(kind);
            return tPlural(
                `accommodations.units.bed.${kind}.${isElided ? 'short' : 'full'}`,
                count
            );
        });
    return items.length > 0 ? joinList({ items, locale }) : null;
}
