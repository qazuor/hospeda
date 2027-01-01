/**
 * @file unit-group-view.ts
 * @description What the public page of a complex or hotel says about its units and common areas
 * (HOS-55), as plain text ready to draw. It decides nothing about the units: the API already left
 * out the ones that are not for rent and counted the rest.
 *
 * A missing value has no label, never an empty or zero one. Server code only: the word for the
 * units reads the full translation catalog.
 */

import { type UnitNounWord, unitNounLabel, unitNounWord } from '@repo/i18n/web';
import type {
    AccommodationPublicUnitFields,
    PublicCommonArea,
    PublicUnitGroup,
    PublicUnitPhoto
} from '@repo/schemas';
import { translateAmenityName } from '../catalog-names';
import {
    createTranslations,
    type SupportedLocale,
    type Translations,
    toRegionalLocaleTag
} from '../i18n';
import {
    getListingContactPrice,
    hasListingPrice,
    type ListingContactPrice
} from '../listing-contact/listing-contact-price';
import { extractGalleryItems, type GalleryItem } from '../media';
import { describeBeds, joinList } from './unit-beds';

const ROOT = 'accommodations.units';

/** With more different sizes than this, the summary only gives the total. */
const MAX_SUMMARY_SIZES = 4;

/** A text the owner wrote, and its language when it is not the one of the page. */
export interface OwnerText {
    readonly text: string;
    readonly lang?: string;
}

/** The photo a card opens with. */
export interface UnitCoverView {
    readonly url: string;
    readonly alt: string;
    readonly attribution?: GalleryItem['attribution'];
}

/** One card: a group of identical units. A `null` label is not drawn. */
export interface UnitGroupCardView {
    readonly id: string;
    readonly saleMode: PublicUnitGroup['saleMode'];
    readonly name: OwnerText;
    readonly description: OwnerText | null;
    readonly cover: UnitCoverView | null;
    /** "See its photos", only for a group that has them. */
    readonly photos: { readonly label: string; readonly ariaLabel: string } | null;
    /** "Dormi de 6 camas" or "Habitación completa", where both are on offer. */
    readonly kindLabel: string | null;
    /** "Hay 6 iguales, 2 dormitorios". */
    readonly countLabel: string;
    readonly guestsLabel: string | null;
    readonly bedsLabel: string | null;
    readonly bathroomLabel: string | null;
    readonly areaLabel: string | null;
    readonly amenities: readonly string[];
    readonly amenitiesLabel: string;
    readonly price: { readonly amount: string; readonly unit: string } | null;
    readonly consultLabel: string;
    readonly consultAriaLabel: string;
}

/** The section "Elegí tu cabaña". */
export interface UnitGroupSectionView {
    readonly title: string;
    readonly summary: string;
    readonly groups: readonly UnitGroupCardView[];
}

/** One shared space of the place. */
export interface CommonAreaView {
    readonly id: string;
    readonly name: OwnerText;
    readonly description: OwnerText | null;
    readonly schedule: OwnerText | null;
    readonly costLabel: string;
    readonly cover: UnitCoverView | null;
}

/** What every label needs to know of the page. */
interface ViewContext extends Translations {
    readonly locale: SupportedLocale;
    readonly noun: UnitNounWord;
    /** The units are rooms: "studio" or "1 bedroom" would only repeat it. */
    readonly isRoom: boolean;
    readonly hasDorms: boolean;
}

/** "habitación completa" to "Habitación completa". */
export function capitalize(text: string): string {
    return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * An owner text in the page's language when it is translated, else in Spanish, the language it was
 * written in. It never shows a third language: the plain field is always there.
 */
export function resolveOwnerText({
    text,
    i18n,
    locale
}: {
    readonly text: string | null;
    readonly i18n?: PublicUnitGroup['nameI18n'];
    readonly locale: SupportedLocale;
}): OwnerText | null {
    if (locale !== 'es') {
        const translated = i18n?.[locale]?.trim();
        if (translated) return { text: translated };
    }
    const original = text?.trim();
    if (!original) return null;
    return locale === 'es'
        ? { text: original }
        : { text: original, lang: toRegionalLocaleTag({ locale: 'es' }) };
}

/** The first photo, with the text its owner wrote for it or one that names what it shows. */
function resolveCover({
    photos,
    name,
    t
}: {
    readonly photos: readonly PublicUnitPhoto[];
    readonly name: string;
    readonly t: Translations['t'];
}): UnitCoverView | null {
    const [photo] = extractGalleryItems({ media: { gallery: photos } }, 'galleryHalf');
    if (!photo) return null;
    return {
        url: photo.url,
        alt: photo.alt ?? photo.caption ?? t(`${ROOT}.card.photoAlt`, undefined, { name }),
        ...(photo.attribution ? { attribution: photo.attribution } : {})
    };
}

/**
 * "2 baños", "Baño privado", "Baño compartido" or "Baño en el dormi". Private and none at all
 * contradict each other: the card says neither.
 */
function describeBathroom({
    group: { bathroomKind, bathrooms, saleMode },
    context: { t, tPlural }
}: {
    readonly group: PublicUnitGroup;
    readonly context: ViewContext;
}): string | null {
    if (bathroomKind === 'SHARED') return t(`${ROOT}.card.sharedBathroom`);
    if (bathrooms === 0) return null;
    if (saleMode === 'BED') return t(`${ROOT}.card.dormBathroom`);
    return bathrooms
        ? tPlural(`${ROOT}.card.bathrooms`, bathrooms)
        : t(`${ROOT}.card.privateBathroom`);
}

/** The labels that change between a unit that is rented whole and a dorm sold by the bed. */
function describeSale({
    group,
    context
}: {
    readonly group: PublicUnitGroup;
    readonly context: ViewContext;
}): Pick<UnitGroupCardView, 'kindLabel' | 'guestsLabel' | 'bedsLabel'> & {
    readonly bedroomsLabel: string | null;
} {
    const { t, tPlural, noun, isRoom, hasDorms } = context;
    const { capacity, bedrooms } = group;
    if (group.saleMode === 'BED') {
        return {
            kindLabel: capacity
                ? tPlural(`${ROOT}.card.dormBeds`, capacity)
                : t(`${ROOT}.card.dorm`),
            guestsLabel: t(`${ROOT}.card.guestPerBed`),
            bedsLabel: capacity
                ? tPlural(`${ROOT}.card.soldByBedCount`, capacity)
                : t(`${ROOT}.card.soldByBed`),
            bedroomsLabel: null
        };
    }
    return {
        kindLabel: hasDorms
            ? capitalize(
                  t(`${ROOT}.card.wholeUnit.${noun.gender}`, undefined, { noun: noun.singular })
              )
            : null,
        guestsLabel: capacity ? tPlural(`${ROOT}.card.guests`, capacity) : null,
        bedsLabel: describeBeds({ beds: group.beds, locale: context.locale }),
        bedroomsLabel:
            bedrooms === null || (isRoom && bedrooms < 2)
                ? null
                : bedrooms === 0
                  ? t(`${ROOT}.card.studio`)
                  : tPlural(`${ROOT}.card.bedrooms`, bedrooms)
    };
}

/** The price of a group with its unit, or `null` when the owner set none. */
function describePrice({
    group: { price: amount, currency, saleMode },
    locale
}: {
    readonly group: PublicUnitGroup;
    readonly locale: SupportedLocale;
}): UnitGroupCardView['price'] {
    const price: ListingContactPrice = {
        amount,
        currency,
        unitLabelKey: `${ROOT}.card.${saleMode === 'BED' ? 'perBedAndNight' : 'perNight'}`,
        onRequest: false
    };
    if (!hasListingPrice({ price })) return null;
    const display = getListingContactPrice({ price, locale });
    return display ? { amount: display.amount, unit: display.unit ?? '' } : null;
}

/** Builds the card of one group. */
function buildCard({
    group,
    context
}: {
    readonly group: PublicUnitGroup;
    readonly context: ViewContext;
}): UnitGroupCardView {
    const { t, tPlural, locale } = context;
    const name = resolveOwnerText({ text: group.name, i18n: group.nameI18n, locale }) ?? {
        text: group.name
    };
    const { bedroomsLabel, ...sale } = describeSale({ group, context });
    const cover = resolveCover({ photos: group.photos, name: name.text, t });
    return {
        id: group.id,
        saleMode: group.saleMode,
        name,
        description: resolveOwnerText({
            text: group.description,
            i18n: group.descriptionI18n,
            locale
        }),
        cover,
        photos: cover
            ? {
                  label: t(`${ROOT}.card.viewPhotos`),
                  ariaLabel: t(`${ROOT}.card.viewPhotosOf`, undefined, { name: name.text })
              }
            : null,
        ...sale,
        countLabel: [
            tPlural(`${ROOT}.card.identical`, group.operativeCount),
            ...(bedroomsLabel ? [bedroomsLabel] : [])
        ].join(', '),
        bathroomLabel: describeBathroom({ group, context }),
        areaLabel: group.areaM2 ? t(`${ROOT}.card.area`, undefined, { count: group.areaM2 }) : null,
        amenities: group.amenities.map(({ slug }) => translateAmenityName({ t, name: slug })),
        amenitiesLabel: t(`${ROOT}.card.amenities`, undefined, { name: name.text }),
        price: describePrice({ group, locale }),
        consultLabel: t('accommodations.detail.listingContact.bar.inquire'),
        consultAriaLabel: t(`${ROOT}.card.consultAbout`, undefined, { name: name.text })
    };
}

/** Adds up the beds of the given dorms. A dorm without a capacity counts none. */
export function countDormBeds(dorms: readonly PublicUnitGroup[]): number {
    return dorms.reduce(
        (total, { capacity, operativeCount }) => total + (capacity ?? 0) * operativeCount,
        0
    );
}

/** Adds up the units of the given groups. */
export function countUnits(groups: readonly PublicUnitGroup[]): number {
    return groups.reduce((total, { operativeCount }) => total + operativeCount, 0);
}

/** "6 cabañas para 4", one entry for each different size, in the owner's order. */
function describeSizes({
    groups,
    unitNoun,
    context: { t, locale }
}: {
    readonly groups: readonly PublicUnitGroup[];
    readonly unitNoun: NonNullable<AccommodationPublicUnitFields['unitNoun']>;
    readonly context: ViewContext;
}): readonly string[] {
    const bySize = new Map<number | null, number>();
    for (const { capacity, operativeCount } of groups) {
        bySize.set(capacity, (bySize.get(capacity) ?? 0) + operativeCount);
    }
    const label = (count: number): string => unitNounLabel({ noun: unitNoun, count, locale });
    if (bySize.size > MAX_SUMMARY_SIZES) return [label(countUnits(groups))];
    return [...bySize].map(([capacity, count]) =>
        capacity
            ? t(`${ROOT}.forGuests`, undefined, { units: label(count), capacity })
            : label(count)
    );
}

/** The line under the title. Beds in dorms and private rooms are never added up. */
function describeSummary({
    units: { family, unitGroups },
    unitNoun,
    context
}: {
    readonly units: AccommodationPublicUnitFields;
    readonly unitNoun: NonNullable<AccommodationPublicUnitFields['unitNoun']>;
    readonly context: ViewContext;
}): string {
    const { t, tPlural, locale, noun } = context;
    const dorms = unitGroups.filter(({ saleMode }) => saleMode === 'BED');
    const whole = unitGroups.filter(({ saleMode }) => saleMode === 'UNIT');
    if (dorms.length === 0) {
        const list = joinList({
            items: describeSizes({ groups: whole, unitNoun, context }),
            locale
        });
        return family === 'COMPLEX' && countUnits(whole) > 1
            ? t(`${ROOT}.samePlace.${noun.gender}`, undefined, { units: list })
            : `${list}.`;
    }
    const parts = describeDormsAndPrivates({ unitGroups, noun, tPlural });
    return parts.length > 0 ? `${joinList({ items: parts, locale })}.` : '';
}

/**
 * "10 beds in dorms" and "3 private rooms", as two separate texts: beds and rooms are never added
 * up. A part with nothing to count is left out.
 *
 * @param input.unitGroups - The public groups of a place that sells dorm beds.
 * @param input.noun - The owner's word for the units.
 */
export function describeDormsAndPrivates({
    unitGroups,
    noun,
    tPlural
}: Pick<Translations, 'tPlural'> & {
    readonly unitGroups: readonly PublicUnitGroup[];
    readonly noun: UnitNounWord;
}): readonly string[] {
    const dorms = unitGroups.filter(({ saleMode }) => saleMode === 'BED');
    const beds = countDormBeds(dorms);
    const privateUnits = countUnits(unitGroups.filter(({ saleMode }) => saleMode === 'UNIT'));
    return [
        ...(beds > 0
            ? [
                  tPlural(`${ROOT}.inDorms`, countUnits(dorms), {
                      beds: tPlural(`${ROOT}.beds`, beds)
                  })
              ]
            : []),
        ...(privateUnits > 0
            ? [
                  tPlural(`${ROOT}.privateUnits.${noun.gender}`, privateUnits, {
                      noun: privateUnits === 1 ? noun.singular : noun.plural
                  })
              ]
            : [])
    ];
}

/**
 * Builds the units section of a complex or hotel.
 *
 * @param input.units - The public unit fields; absent for a common listing.
 * @param input.locale - The language of the page.
 * @returns The section, or `null` when there is nothing to draw.
 */
export function buildUnitGroupSection({
    units,
    locale
}: {
    readonly units: AccommodationPublicUnitFields | undefined;
    readonly locale: SupportedLocale;
}): UnitGroupSectionView | null {
    if (!units || units.unitGroups.length === 0) return null;
    // The database keeps a word on every complex and hotel; the fallback only satisfies the type.
    const unitNoun = units.unitNoun ?? 'ROOM';
    const noun = unitNounWord({ noun: unitNoun, locale });
    const hasDorms = units.unitGroups.some(({ saleMode }) => saleMode === 'BED');
    const hasWholeUnits = units.unitGroups.some(({ saleMode }) => saleMode === 'UNIT');
    const context: ViewContext = {
        ...createTranslations(locale),
        locale,
        noun,
        isRoom: unitNoun === 'ROOM',
        hasDorms
    };
    const titleKey = hasDorms
        ? hasWholeUnits
            ? 'titleBedsAndUnits'
            : 'titleBeds'
        : `title.${noun.gender}`;
    return {
        title: context.t(`${ROOT}.${titleKey}`, undefined, { noun: noun.singular }),
        summary: describeSummary({ units, unitNoun, context }),
        groups: units.unitGroups.map((group) => buildCard({ group, context }))
    };
}

/**
 * Builds the common areas of a complex or hotel, in the owner's order.
 *
 * @param input.areas - The public common areas.
 * @param input.locale - The language of the page.
 * @returns One entry for each area.
 */
export function buildCommonAreas({
    areas,
    locale
}: {
    readonly areas: readonly PublicCommonArea[];
    readonly locale: SupportedLocale;
}): readonly CommonAreaView[] {
    const { t } = createTranslations(locale);
    return areas.map((area) => {
        const name = resolveOwnerText({ text: area.name, i18n: area.nameI18n, locale }) ?? {
            text: area.name
        };
        return {
            id: area.id,
            name,
            description: resolveOwnerText({
                text: area.description,
                i18n: area.descriptionI18n,
                locale
            }),
            schedule: resolveOwnerText({ text: area.schedule, locale }),
            costLabel: t(`${ROOT}.commonAreas.${area.isPaidExtra ? 'paidExtra' : 'included'}`),
            cover: resolveCover({ photos: area.photos, name: name.text, t })
        };
    });
}
