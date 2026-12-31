/**
 * @file unit-finder-data.ts
 * @description The little the unit finder needs of a complex or hotel (HOS-55), built by the server
 * from the cards it already drew: no photos or descriptions travel twice.
 */

import { unitNounWord } from '@repo/i18n/web';
import type { AccommodationPublicUnitFields } from '@repo/schemas';
import type { SupportedLocale } from '../i18n';
import type { UnitFinderGroup } from './unit-finder-model';
import type { UnitGroupSectionView } from './unit-group-view';

/** With more amenities than this the filter is longer than the list. */
const MAX_AMENITIES = 8;

/** Everything the finder island receives about the listing. */
export interface UnitFinderData {
    readonly groups: readonly UnitFinderGroup[];
    /** The currency of every price in `groups`. */
    readonly currency: string;
    readonly amenities: readonly { readonly id: string; readonly label: string }[];
    /** The owner's word for the units, in the language of the page. */
    readonly noun: {
        readonly singular: string;
        readonly plural: string;
        readonly gender: 'feminine' | 'masculine';
    };
    readonly hasDorms: boolean;
    readonly hasWholeUnits: boolean;
}

/** Whether the owner set a price to show. */
function hasPrice(price: number | null): price is number {
    return price !== null && Number.isFinite(price) && price > 0;
}

/**
 * Builds the data of the finder.
 *
 * @param input.units - The public unit fields; absent for a common listing.
 * @param input.section - The cards of the same units.
 * @param input.listingAmenityIds - What the whole place has: every unit already meets it.
 * @param input.locale - The language of the page.
 * @returns The data, or `null` when there is nothing to choose: a common listing, or a complex with
 * a single unit in service.
 */
export function buildUnitFinderData({
    units,
    section,
    listingAmenityIds,
    locale
}: {
    readonly units: AccommodationPublicUnitFields | undefined;
    readonly section: UnitGroupSectionView | null;
    readonly listingAmenityIds: readonly string[];
    readonly locale: SupportedLocale;
}): UnitFinderData | null {
    if (!units || !section) return null;
    const { unitGroups } = units;
    const unitCount = unitGroups.reduce((total, { operativeCount }) => total + operativeCount, 0);
    if (unitCount < 2) return null;

    // The API keeps one currency for each listing. A price in another one is left out, never added.
    const currency = unitGroups.find(({ price }) => hasPrice(price))?.currency ?? 'ARS';
    const cards = new Map(section.groups.map((card) => [card.id, card]));

    const amenities = new Map<string, string>();
    // A single group has all of its amenities or none: there is nothing to filter.
    if (unitGroups.length > 1) {
        for (const group of unitGroups) {
            group.amenities.forEach(({ amenityId }, index) => {
                const label = cards.get(group.id)?.amenities[index];
                if (label && !listingAmenityIds.includes(amenityId)) {
                    amenities.set(amenityId, label);
                }
            });
        }
    }
    const shown = [...amenities].slice(0, MAX_AMENITIES).map(([id, label]) => ({ id, label }));
    if (shown.length === 0 && unitGroups.every(({ capacity }) => !capacity)) return null;

    return {
        groups: unitGroups.map((group) => {
            const name = cards.get(group.id)?.name ?? { text: group.name };
            return {
                id: group.id,
                name: name.text,
                ...(name.lang ? { nameLang: name.lang } : {}),
                capacity: group.capacity,
                priceMinor:
                    hasPrice(group.price) && group.currency === currency
                        ? Math.round(group.price * 100)
                        : null,
                available: group.operativeCount,
                saleMode: group.saleMode,
                amenityIds: group.amenities
                    .map(({ amenityId }) => amenityId)
                    .filter((id) => shown.some((amenity) => amenity.id === id))
            };
        }),
        currency,
        amenities: shown,
        noun: unitNounWord({ noun: units.unitNoun ?? 'ROOM', locale }),
        hasDorms: unitGroups.some(({ saleMode }) => saleMode === 'BED'),
        hasWholeUnits: unitGroups.some(({ saleMode }) => saleMode === 'UNIT')
    };
}
