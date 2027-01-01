/**
 * @file unit-finder-data.ts
 * @description The little the unit finder needs of a complex or hotel (HOS-55), built by the server
 * from the cards it already drew: no photos or descriptions travel twice.
 */

import { unitNounWord } from '@repo/i18n/web';
import type { AccommodationPublicUnitFields } from '@repo/schemas';
import type { SupportedLocale } from '../i18n';
import { QUICK_AMENITIES, type QuickAmenity } from './search-carryover';
import type { UnitFinderGroup } from './unit-finder-model';
import type { UnitGroupSectionView } from './unit-group-view';

/** With more amenities than this the filter is longer than the list. */
const MAX_AMENITIES = 8;

/**
 * The amenities each toggle of the search stands for, by slug: having one of them is enough. The
 * search resolves them in the API (`quick-amenity-resolver.ts`); a test keeps both the same.
 */
export const QUICK_AMENITY_SLUGS: Readonly<Record<QuickAmenity, readonly string[]>> = {
    hasWifi: ['wifi'],
    hasPool: ['pool', 'heated_pool'],
    hasParking: ['parking', 'covered_parking', 'motorhome_parking', 'security_parking']
};

/** An amenity as the API names it. */
interface ListedAmenity {
    readonly amenityId: string;
    readonly slug: string;
}

/** Everything the finder island receives about the listing. */
export interface UnitFinderData {
    readonly accommodationId: string;
    readonly groups: readonly UnitFinderGroup[];
    /** The currency of every price in `groups`. */
    readonly currency: string;
    readonly amenities: readonly { readonly id: string; readonly label: string }[];
    /** More amenities of the units, offered only to who arrives from a search that asked for them. */
    readonly searchAmenities: readonly { readonly id: string; readonly label: string }[];
    /**
     * What each toggle of the search asks of the units: one amenity, or the toggle itself when
     * several do. A toggle that is not here is already met by the whole place, or is unknown.
     */
    readonly quickAmenities: Readonly<Partial<Record<QuickAmenity, string>>>;
    /** The owner's word for the units, in the language of the page. */
    readonly noun: {
        readonly singular: string;
        readonly plural: string;
        readonly gender: 'feminine' | 'masculine';
    };
    readonly hasDorms: boolean;
}

/** Whether the owner set a price to show. */
function hasPrice(price: number | null): price is number {
    return price !== null && Number.isFinite(price) && price > 0;
}

/** Resolves {@link UnitFinderData.quickAmenities}. */
function readQuickAmenityIds({
    unitGroups,
    listingAmenities
}: {
    readonly unitGroups: AccommodationPublicUnitFields['unitGroups'];
    readonly listingAmenities: readonly ListedAmenity[];
}): UnitFinderData['quickAmenities'] {
    return Object.fromEntries(
        QUICK_AMENITIES.flatMap((name) => {
            const isVariant = ({ slug }: ListedAmenity): boolean =>
                QUICK_AMENITY_SLUGS[name].includes(slug);
            if (listingAmenities.some(isVariant)) return [];
            const ids = new Set(
                unitGroups.flatMap(({ amenities }) =>
                    amenities.filter(isVariant).map(({ amenityId }) => amenityId)
                )
            );
            const [id] = ids;
            return id ? [[name, ids.size === 1 ? id : name]] : [];
        })
    );
}

/**
 * Builds the data of the finder.
 *
 * @param input.accommodationId - The listing.
 * @param input.units - The public unit fields; absent for a common listing.
 * @param input.section - The cards of the same units.
 * @param input.listingAmenities - What the whole place has: every unit already meets it.
 * @param input.locale - The language of the page.
 * @returns The data, or `null` when there is nothing to choose: a common listing, or a complex with
 * a single unit in service.
 */
export function buildUnitFinderData({
    accommodationId,
    units,
    section,
    listingAmenities,
    locale
}: {
    readonly accommodationId: string;
    readonly units: AccommodationPublicUnitFields | undefined;
    readonly section: UnitGroupSectionView | null;
    readonly listingAmenities: readonly ListedAmenity[];
    readonly locale: SupportedLocale;
}): UnitFinderData | null {
    if (!units || !section) return null;
    const { unitGroups } = units;
    const unitCount = unitGroups.reduce((total, { operativeCount }) => total + operativeCount, 0);
    if (unitCount < 2) return null;

    // The API keeps one currency for each listing. A price in another one is left out, never added.
    const currency = unitGroups.find(({ price }) => hasPrice(price))?.currency ?? 'ARS';
    const cards = new Map(section.groups.map((card) => [card.id, card]));

    const listingAmenityIds = new Set(listingAmenities.map(({ amenityId }) => amenityId));
    const amenities = new Map<string, string>();
    // A single group has all of its amenities or none: there is nothing to filter.
    if (unitGroups.length > 1) {
        for (const group of unitGroups) {
            group.amenities.forEach(({ amenityId }, index) => {
                const label = cards.get(group.id)?.amenities[index];
                if (label && !listingAmenityIds.has(amenityId)) {
                    amenities.set(amenityId, label);
                }
            });
        }
    }
    const offered = [...amenities].map(([id, label]) => ({ id, label }));
    const shown = offered.slice(0, MAX_AMENITIES);
    const quickIds =
        amenities.size > 0 ? readQuickAmenityIds({ unitGroups, listingAmenities }) : {};
    if (shown.length === 0 && unitGroups.every(({ capacity }) => !capacity)) return null;

    return {
        accommodationId,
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
                bedrooms: group.bedrooms,
                bathrooms: group.bathrooms,
                available: group.operativeCount,
                saleMode: group.saleMode,
                amenityIds: [
                    ...group.amenities
                        .map(({ amenityId }) => amenityId)
                        .filter((id) => amenities.has(id)),
                    ...QUICK_AMENITIES.filter(
                        (name) =>
                            quickIds[name] === name &&
                            group.amenities.some(({ slug }) =>
                                QUICK_AMENITY_SLUGS[name].includes(slug)
                            )
                    )
                ]
            };
        }),
        currency,
        amenities: shown,
        searchAmenities: offered.slice(MAX_AMENITIES),
        quickAmenities: quickIds,
        noun: unitNounWord({ noun: units.unitNoun ?? 'ROOM', locale }),
        hasDorms: unitGroups.some(({ saleMode }) => saleMode === 'BED')
    };
}
