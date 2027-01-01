/**
 * @file requestable-units.ts
 * @description The little the contact panel needs to ask about the units of a complex or hotel
 * (HOS-55). Server code only: the word for the units reads the full translation catalog.
 */

import { unitNounWord } from '@repo/i18n/web';
import type { AccommodationPublicUnitFields } from '@repo/schemas';
import type { SupportedLocale } from '../i18n';
import type { RequestableUnits } from './requested-units-draft';
import type { UnitGroupSectionView } from './unit-group-view';

/**
 * Builds the units a visitor can ask about, named like their cards.
 *
 * @param input.units - The public unit fields; absent for a common listing.
 * @param input.section - The cards of the same units.
 * @param input.locale - The language of the page.
 * @returns The units, or `null` when the listing has none to show.
 */
export function buildRequestableUnits({
    units,
    section,
    locale
}: {
    readonly units: AccommodationPublicUnitFields | undefined;
    readonly section: UnitGroupSectionView | null;
    readonly locale: SupportedLocale;
}): RequestableUnits | null {
    if (!units || !section) return null;
    const names = new Map(section.groups.map(({ id, name }) => [id, name.text]));
    const { singular, plural } = unitNounWord({ noun: units.unitNoun ?? 'ROOM', locale });
    return {
        noun: { singular, plural },
        groups: units.unitGroups.map(({ id, name, saleMode }) => ({
            id,
            name: names.get(id) ?? name,
            saleMode
        }))
    };
}
