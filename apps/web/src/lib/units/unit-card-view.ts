/**
 * @file unit-card-view.ts
 * @description What the card of a complex or hotel says about its units (HOS-55), as plain text
 * ready to draw. The search card, the map sidebar and the map popup draw the same view.
 *
 * It runs in the browser too, when the map moves, so it only reads keys that ship to the
 * islands: never `unit-group-view.ts`, which needs the full catalog.
 */

import {
    ACCOMMODATION_FAMILIES,
    type AccommodationPublicListItem,
    UNIT_NOUNS
} from '@repo/schemas';
import { readUnitWords } from '@/components/host/editor/units/unit-words';
import type { CardPrice, CardUnitGroup, CardUnits } from '@/data/types';
import { getAccommodationTypeLabel } from '@/lib/colors';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale } from '@/lib/i18n';

const ROOT = 'accommodations.units.listing';

/** The API fields the view reads. The item is not validated, so any of them may be missing. */
type UnitFields = Partial<
    Pick<
        AccommodationPublicListItem,
        | 'family'
        | 'unitNoun'
        | 'unitCount'
        | 'unitGroupSummaries'
        | 'fromPriceSaleMode'
        | 'matchedPlaces'
    >
> & { readonly extraInfo?: { readonly capacity?: number | null } | null };

/** Input of {@link buildUnitCardView}. */
export interface BuildUnitCardViewInput {
    /** The raw list item. */
    readonly item: Record<string, unknown>;
    /** The type of the listing, which names a hotel ("Hotel", "Hostel"). */
    readonly type: string;
    /** The price of the listing: the one of its cheapest group. */
    readonly price: CardPrice | undefined;
    readonly locale: SupportedLocale;
    /** People the visitor searched for, if any. */
    readonly searchedGuests?: number;
}

/**
 * Builds what a card says about the units of a complex or hotel.
 *
 * @param input - {@link BuildUnitCardViewInput}
 * @returns The texts, or `undefined` for a common listing, which has no `family` in the list
 *
 * @example
 * ```ts
 * buildUnitCardView({ item, type: 'CABIN', price, locale: 'es', searchedGuests: 20 })?.badgeLabel;
 * // 'Complejo, 12 cabañas'
 * ```
 */
export function buildUnitCardView({
    item,
    type,
    price,
    locale,
    searchedGuests
}: BuildUnitCardViewInput): CardUnits | undefined {
    const fields = item as UnitFields;
    const family = ACCOMMODATION_FAMILIES.find((value) => value === fields.family) ?? 'SINGLE';
    if (family === 'SINGLE') return undefined;

    const { t, tPlural } = createTranslations(locale);
    const unitNoun = UNIT_NOUNS.find((value) => value === fields.unitNoun);
    const words = unitNoun === undefined ? undefined : readUnitWords({ unitNoun, t });
    const count = fields.unitCount ?? 0;
    const kind =
        family === 'COMPLEX' ? t(`${ROOT}.complex`) : getAccommodationTypeLabel({ type, t });
    const currency = price?.currency;
    const perNight = t('home.accommodations.price.perNight');
    const bedLabel = fields.fromPriceSaleMode === 'BED' ? t(`${ROOT}.perBed`) : undefined;

    const groups = (fields.unitGroupSummaries ?? []).map(
        ({ name, price: amount, saleMode }): CardUnitGroup => ({
            name,
            ...(isPrice(amount)
                ? {
                      priceLabel: formatPrice({ amount, currency, locale }),
                      ...(saleMode === 'BED' ? { priceUnitLabel: t(`${ROOT}.perBed`) } : {})
                  }
                : {})
        })
    );

    // The places the API adds up are free and pass every other filter, so the sum is a promise
    // the search can keep. It is only news when no single unit is big enough.
    const largestUnit = fields.extraInfo?.capacity ?? 0;
    const places = fields.matchedPlaces ?? 0;
    const mustCombine =
        searchedGuests !== undefined &&
        largestUnit > 0 &&
        searchedGuests > largestUnit &&
        places >= searchedGuests;

    return {
        badgeLabel:
            words === undefined || count === 0
                ? kind
                : t(`${ROOT}.badge`, undefined, {
                      kind,
                      units: `${count} ${count === 1 ? words.noun : words.nouns}`
                  }),
        groups,
        ...(isPrice(price?.amount)
            ? { priceLabel: formatPrice({ amount: price?.amount ?? 0, currency, locale }) }
            : {}),
        priceUnitLabel: bedLabel ? `${perNight} ${bedLabel}` : perNight,
        ...(bedLabel ? { bedLabel } : {}),
        ...(mustCombine && words !== undefined
            ? {
                  combinedLabel: tPlural(`${ROOT}.combined`, places, {
                      nouns: words.nouns
                  })
              }
            : {})
    };
}

/**
 * How many people fit, for the comparison. In a complex or hotel it is about the largest unit and
 * not about the whole place, so it names the unit. In a common listing it is the whole place.
 *
 * @param input.item - The raw compared item.
 * @param input.locale - Language of the page.
 * @returns The text, or `undefined` for a missing capacity.
 *
 * @example
 * ```ts
 * buildCapacityLabel({ item, locale: 'es' }); // 'Hasta 6 por cabaña'
 * ```
 */
export function buildCapacityLabel({
    item,
    locale
}: {
    readonly item: Record<string, unknown>;
    readonly locale: SupportedLocale;
}): string | undefined {
    const fields = item as UnitFields;
    const capacity = fields.extraInfo?.capacity ?? 0;
    if (capacity <= 0) return undefined;

    const { t, tPlural } = createTranslations(locale);
    const unitNoun = UNIT_NOUNS.find((value) => value === fields.unitNoun);
    // A common listing has no word for units: its capacity is the one of the whole place.
    if (unitNoun === undefined) return tPlural('accommodations.units.card.guests', capacity);
    return t(`${ROOT}.capacity`, undefined, {
        count: capacity,
        noun: readUnitWords({ unitNoun, t }).noun
    });
}

/** Whether an amount is a price to show: a missing or zero one is not. */
function isPrice(amount: number | null | undefined): amount is number {
    return typeof amount === 'number' && Number.isFinite(amount) && amount > 0;
}
