/**
 * @file unit-page-facts.ts
 * @description What the public page of a complex or hotel says outside its unit cards (HOS-55):
 * quick facts, the "From" price, the lines under it, the units tab and the amenities subtitle.
 *
 * Nothing here applies to a common listing, which gets `null`. Beds in dorms and private rooms are
 * never added up. Server code only: the word for the units reads the full translation catalog.
 */

import { type UnitNounWord, unitNounLabel, unitNounWord } from '@repo/i18n/web';
import type { AccommodationPublicUnitFields, PublicUnitGroup } from '@repo/schemas';
import { createTranslations, type SupportedLocale, type Translations } from '../i18n';
import type { ListingPolicyValues } from '../listing/listing-policies';
import type { ListingContactPrice } from '../listing-contact/listing-contact-price';
import { joinList } from './unit-beds';
import { capitalize, countDormBeds, countUnits, describeDormsAndPrivates } from './unit-group-view';

const ROOT = 'accommodations.units';
const UNITS_KEY = 'accommodations.detail.listingContact.units';

/** The catalog slug of the amenity that says the reception never closes. */
const RECEPTION_24H_SLUG = '24h_reception';

/** One pill of the quick facts row. */
export interface UnitQuickFact {
    readonly icon: 'units' | 'beds' | 'private' | 'checkIn' | 'checkOut' | 'reception';
    readonly value: string;
    readonly label: string | null;
}

/** Everything the page of a complex or hotel says about its units outside the cards. */
export interface UnitPageFacts {
    /** The cheapest group's price; `onRequest` when no group has one. */
    readonly price: NonNullable<ListingContactPrice>;
    readonly quickFacts: {
        /** The one-line row of the narrow layout. */
        readonly compact: readonly string[];
        readonly pills: readonly UnitQuickFact[];
    };
    /** Under the price in the sidebar. */
    readonly priceLines: readonly string[];
    /** Label of the section tab that leads to the unit cards. */
    readonly tabLabel: string;
    readonly amenitiesSubtitle: string;
}

/** Which kind of place the visitor is looking at. */
export function placeOf({
    family,
    type
}: {
    readonly family: AccommodationPublicUnitFields['family'];
    readonly type: string;
}): 'complex' | 'hotel' | 'hostel' {
    if (family === 'COMPLEX') return 'complex';
    return type === 'HOSTEL' ? 'hostel' : 'hotel';
}

/** Whether the owner set a price to show. */
function isPriced(group: PublicUnitGroup): group is PublicUnitGroup & { readonly price: number } {
    return group.price !== null && Number.isFinite(group.price) && group.price > 0;
}

/** The groups with a price, the cheapest first. */
function cheapestFirst(unitGroups: readonly PublicUnitGroup[]) {
    return unitGroups
        .filter(isPriced)
        .sort(
            (a, b) =>
                a.price - b.price || Number(a.saleMode === 'BED') - Number(b.saleMode === 'BED')
        );
}

/**
 * The cheapest published group, which is the "From" price of the listing. At the same price a whole
 * unit goes before a bed, as on the search cards (`unit-group-summaries.ts` in `@repo/db`).
 *
 * @param input.unitGroups - The public groups of the listing.
 * @returns The price; `onRequest` when no group has one.
 */
export function resolveFromPrice({
    unitGroups
}: {
    readonly unitGroups: readonly PublicUnitGroup[];
}): UnitPageFacts['price'] {
    const [cheapest] = cheapestFirst(unitGroups);
    return {
        amount: cheapest?.price ?? null,
        currency: cheapest?.currency ?? null,
        unitLabelKey: `${UNITS_KEY}.${cheapest?.saleMode === 'BED' ? 'perBed' : 'perNight'}`,
        onRequest: !cheapest,
        isFrom: true
    };
}

/**
 * The lowest and highest loaded prices, in the currency of the "From" price: amounts of two
 * currencies are never compared.
 *
 * @param input.unitGroups - The public groups of the listing.
 * @returns The range, or `null` when no group has a price.
 */
export function resolveUnitPriceRange({
    unitGroups
}: {
    readonly unitGroups: readonly PublicUnitGroup[];
}): { readonly from: number; readonly to: number; readonly currency: string } | null {
    const priced = cheapestFirst(unitGroups);
    const [cheapest] = priced;
    if (!cheapest) return null;
    const amounts = priced
        .filter(({ currency }) => currency === cheapest.currency)
        .map(({ price }) => price);
    return { from: cheapest.price, to: Math.max(...amounts), currency: cheapest.currency };
}

/** "For 2, 4 and 6 people", from the sizes that are loaded; `null` when none is. */
function describeSizes({
    groups,
    locale,
    tPlural
}: {
    readonly groups: readonly PublicUnitGroup[];
    readonly locale: SupportedLocale;
    readonly tPlural: Translations['tPlural'];
}): string | null {
    const sizes = [...new Set(groups.flatMap(({ capacity }) => (capacity ? [capacity] : [])))].sort(
        (a, b) => a - b
    );
    const [first] = sizes;
    if (first === undefined) return null;
    // Only a single size of one person reads in singular.
    return tPlural(`${ROOT}.page.forSizes`, sizes.length === 1 ? first : sizes.length, {
        sizes: joinList({ items: sizes.map(String), locale })
    });
}

/** The pills that count the units, before the ones of the house rules. */
function describeUnitPills({
    units,
    noun,
    place,
    locale,
    translations
}: {
    readonly units: AccommodationPublicUnitFields;
    readonly noun: UnitNounWord;
    readonly place: ReturnType<typeof placeOf>;
    readonly locale: SupportedLocale;
    readonly translations: Translations;
}): readonly UnitQuickFact[] {
    const { t, tPlural } = translations;
    const dorms = units.unitGroups.filter(({ saleMode }) => saleMode === 'BED');
    if (dorms.length === 0) {
        if (units.unitCount === 0) return [];
        return [
            {
                icon: 'units',
                value: unitNounLabel({
                    noun: units.unitNoun ?? 'ROOM',
                    count: units.unitCount,
                    locale
                }),
                label: t(`${ROOT}.page.location.${place}`)
            }
        ];
    }
    const whole = units.unitGroups.filter(({ saleMode }) => saleMode === 'UNIT');
    const beds = countDormBeds(dorms);
    const privateUnits = countUnits(whole);
    return [
        ...(beds > 0
            ? [
                  {
                      icon: 'beds' as const,
                      value: tPlural(`${ROOT}.beds`, beds),
                      label: tPlural(`${ROOT}.page.inDormCount`, countUnits(dorms))
                  }
              ]
            : []),
        ...(privateUnits > 0
            ? [
                  {
                      icon: 'private' as const,
                      value: tPlural(`${ROOT}.page.privateCount.${noun.gender}`, privateUnits),
                      label: capitalizeOrNull(describeSizes({ groups: whole, locale, tPlural }))
                  }
              ]
            : [])
    ];
}

/** {@link capitalize} for a text that may be missing. */
function capitalizeOrNull(text: string | null): string | null {
    return text === null ? null : capitalize(text);
}

/** Check-in, check-out and the round-the-clock reception, only what is declared. */
function describeStayPills({
    policies,
    hasReception,
    t
}: {
    readonly policies: ListingPolicyValues;
    readonly hasReception: boolean;
    readonly t: Translations['t'];
}): readonly UnitQuickFact[] {
    const checkIn = policies.checkIn?.from ?? policies.checkIn?.to;
    const checkOut = policies.checkOut?.to ?? policies.checkOut?.from;
    return [
        ...(checkIn
            ? [
                  {
                      icon: 'checkIn' as const,
                      value: checkIn,
                      label: t('listing.policies.checkIn.label')
                  }
              ]
            : []),
        ...(checkOut
            ? [
                  {
                      icon: 'checkOut' as const,
                      value: checkOut,
                      label: t('listing.policies.checkOut.label')
                  }
              ]
            : []),
        ...(hasReception
            ? [
                  {
                      icon: 'reception' as const,
                      value: t(`${ROOT}.page.receptionHours`),
                      label: t(`${ROOT}.page.reception`)
                  }
              ]
            : [])
    ];
}

/**
 * Builds what the page of a complex or hotel says about its units outside the cards.
 *
 * @param input.units - The public unit fields; absent for a common listing.
 * @param input.type - The type of the listing, which tells a hostel from a hotel.
 * @param input.amenitySlugs - The amenities of the whole place.
 * @param input.policies - The house rules, for check-in and check-out.
 * @param input.locale - The language of the page.
 * @returns The texts and the price, or `null` for a common listing.
 */
export function buildUnitPageFacts({
    units,
    type,
    amenitySlugs,
    policies,
    locale
}: {
    readonly units: AccommodationPublicUnitFields | undefined;
    readonly type: string;
    readonly amenitySlugs: readonly string[];
    readonly policies: ListingPolicyValues;
    readonly locale: SupportedLocale;
}): UnitPageFacts | null {
    if (!units) return null;
    const translations = createTranslations(locale);
    const { t, tPlural } = translations;
    // The database keeps a word on every complex and hotel; the fallback only satisfies the type.
    const unitNoun = units.unitNoun ?? 'ROOM';
    const noun = unitNounWord({ noun: unitNoun, locale });
    const place = placeOf({ family: units.family, type });
    const dorms = units.unitGroups.filter(({ saleMode }) => saleMode === 'BED');
    const hasWholeUnits = units.unitGroups.some(({ saleMode }) => saleMode === 'UNIT');
    const hasReception = place !== 'complex' && amenitySlugs.includes(RECEPTION_24H_SLUG);

    const unitPills = describeUnitPills({ units, noun, place, locale, translations });
    const dormParts =
        dorms.length > 0
            ? describeDormsAndPrivates({ unitGroups: units.unitGroups, noun, tPlural })
            : [];
    const count =
        units.unitCount > 0
            ? unitNounLabel({ noun: unitNoun, count: units.unitCount, locale })
            : null;
    const stayPills = describeStayPills({ policies, hasReception, t });
    const unitTexts = dorms.length > 0 ? dormParts : count ? [count] : [];

    const sizes = describeSizes({ groups: units.unitGroups, locale, tPlural });
    const priceLines =
        dorms.length > 0
            ? [
                  ...(dormParts.length > 0 ? [joinList({ items: dormParts, locale })] : []),
                  ...(dorms.some(isPriced) ? [t(`${ROOT}.page.bedPriceNote`)] : [])
              ]
            : count
              ? [[count, sizes].filter(Boolean).join(', ')]
              : [];

    return {
        price: resolveFromPrice({ unitGroups: units.unitGroups }),
        quickFacts: {
            // The narrow layout hides the pills: this row has to say the same.
            compact: [
                ...unitTexts,
                ...stayPills.map(({ icon, value, label }) =>
                    icon === 'reception' ? t(`${ROOT}.page.receptionCompact`) : `${label} ${value}`
                )
            ],
            pills: [...unitPills, ...stayPills]
        },
        priceLines,
        tabLabel:
            dorms.length === 0
                ? capitalize(noun.plural)
                : hasWholeUnits
                  ? t(`${ROOT}.page.tabBedsAndUnits`, undefined, { nouns: noun.plural })
                  : t(`${ROOT}.page.tabBeds`),
        amenitiesSubtitle: t(`${ROOT}.page.wholePlace.${place}`)
    };
}
