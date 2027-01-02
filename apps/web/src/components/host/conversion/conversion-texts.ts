/**
 * @file conversion-texts.ts
 * @description The names, warnings and obstacles of a proposal to join listings, in words
 * (HOS-55). Nothing the API says is dropped: what this page does not know is told as such.
 */

import type { ConversionPreviewResponse } from '@repo/schemas';
import { formatPrice } from '@/lib/format-utils';
import { createTranslations, type SupportedLocale, type TranslationFn } from '@/lib/i18n';
import { joinList } from '@/lib/units/unit-beds';

/** Root of the texts of the proposal. */
export const CONVERSION_ROOT = 'accommodation-units.conversion';

/** The names the preview does not carry, by id. */
export interface ConversionNames {
    readonly destinations: Readonly<Record<string, string>>;
    readonly amenities: Readonly<Record<string, string>>;
    readonly features: Readonly<Record<string, string>>;
}

/** What every text of the proposal needs. */
export interface ConversionTextInput {
    readonly preview: ConversionPreviewResponse;
    readonly names: ConversionNames;
    readonly locale: SupportedLocale;
}

type Notice = ConversionPreviewResponse['notices'][number];
type Impediment = ConversionPreviewResponse['impediments'][number];

const KNOWN_ITEMS: readonly string[] = [
    'TEXTS',
    'SEO',
    'VIDEOS',
    'CONTACT',
    'SOCIAL_NETWORKS',
    'POLICIES',
    'PROMOTIONS',
    'STATS',
    'LOCATION_EXCEPTIONS',
    'PREVIEW_LINKS',
    'FIX_REQUESTS'
];

const KNOWN_IMPEDIMENTS: readonly string[] = [
    'DELETED',
    'MODERATED',
    'ARCHIVED',
    'NOT_SINGLE',
    'CONVERSION_ADDRESS_MISMATCH',
    'CONVERSION_CURRENCY_MISMATCH',
    'PAID_ADDON',
    'MIXED_OWNERS',
    'CALENDAR_ALREADY_CONNECTED',
    'GROUP_INCOMPLETE'
];

const KNOWN_MISSING: readonly string[] = [
    'name',
    'price',
    'capacity',
    'bedrooms',
    'bathrooms',
    'photo'
];

/** An amount in its currency, with cents only when it has them. */
export function formatAmount({
    amount,
    currency,
    locale
}: {
    readonly amount: number;
    readonly currency: string;
    readonly locale: SupportedLocale;
}): string {
    return formatPrice({ amount, currency, locale, showDecimals: !Number.isInteger(amount) });
}

/** The name of a listing of the proposal. The one that stays is called so: its name may change. */
function nameOfListing({
    id,
    preview,
    t
}: {
    readonly id: string;
    readonly preview: ConversionPreviewResponse;
    readonly t: TranslationFn;
}): string {
    if (id === preview.stays.listingId) return t(`${CONVERSION_ROOT}.warnings.targetName`);
    return (
        preview.lost.listings.find((listing) => listing.id === id)?.name ??
        t(`${CONVERSION_ROOT}.warnings.unnamedListing`)
    );
}

/** The name of a group of units. */
function nameOfGroup({
    id,
    preview,
    t
}: {
    readonly id: string;
    readonly preview: ConversionPreviewResponse;
    readonly t: TranslationFn;
}): string {
    const name = preview.stays.groups.find((group) => group.id === id)?.name;
    return name || t(`${CONVERSION_ROOT}.warnings.unnamedGroup`);
}

/** A name as it is compared: no outer spaces and no case. */
const comparable = (name: string): string => name.trim().toLowerCase();

/**
 * The group a listing falls in. The API does not say it, so it is only told when it cannot be
 * another: there is one group, or exactly one new unit has the name of exactly one listing.
 */
function groupOfListing({
    id,
    preview: { stays, lost, plan }
}: {
    readonly id: string;
    readonly preview: ConversionPreviewResponse;
}): ConversionPreviewResponse['stays']['groups'][number] | undefined {
    if (stays.groups.length === 1) return stays.groups[0];
    const name = lost.listings.find((listing) => listing.id === id)?.name;
    if (!name) return undefined;
    const isSame = (one: { readonly name: string }) => comparable(one.name) === comparable(name);
    const [unit, ...others] = plan.units.filter(isSame);
    if (!unit || others.length > 0 || lost.listings.filter(isSame).length > 1) return undefined;
    return stays.groups.find((group) => group.id === unit.groupId);
}

/**
 * A corrected price, sentence by sentence: whose it is, and the group and the price it ends up
 * with. The old price and the reason are two more sentences once the API sends them.
 */
function describePriceCorrection({
    listingId,
    preview,
    locale
}: Omit<ConversionTextInput, 'names'> & { readonly listingId: string }): string {
    const { t } = createTranslations(locale);
    const root = `${CONVERSION_ROOT}.warnings`;
    const group = groupOfListing({ id: listingId, preview });
    const sentences = [
        t(`${root}.PRICE_CORRECTED`, undefined, {
            name: nameOfListing({ id: listingId, preview, t })
        }),
        group && group.priceMinor !== null
            ? t(`${root}.priceGroup`, undefined, {
                  group: nameOfGroup({ id: group.id, preview, t }),
                  price: formatAmount({
                      amount: group.priceMinor / 100,
                      currency: group.currency,
                      locale
                  })
              })
            : t(`${root}.priceGroupUnknown`)
    ];
    return sentences.join(' ');
}

/** One warning of the team, in words. */
export function describeNotice({
    notice,
    preview,
    names,
    locale
}: ConversionTextInput & { readonly notice: Notice }): string {
    const { t } = createTranslations(locale);
    const root = `${CONVERSION_ROOT}.warnings`;
    switch (notice.code) {
        case 'ADDRESS_CORRECTED':
            return t(`${root}.ADDRESS_CORRECTED`, undefined, {
                name: nameOfListing({ id: notice.listingId, preview, t }),
                address: [
                    `${notice.street} ${notice.number}`.trim(),
                    names.destinations[notice.destinationId]
                ]
                    .filter(Boolean)
                    .join(', '),
                reason: notice.reason
            });
        case 'PRICE_CORRECTED':
            return describePriceCorrection({ listingId: notice.listingId, preview, locale });
        case 'PHOTOS_ARCHIVED':
        case 'REPEATED_REVIEWS':
        case 'PROMOTIONS_ENDING':
            return t(`${root}.${notice.code}`, undefined, { count: notice.count });
        case 'GROUP_INCOMPLETE':
            return t(`${root}.GROUP_INCOMPLETE`, undefined, {
                group: nameOfGroup({ id: notice.groupId, preview, t }),
                fields: joinList({
                    items: notice.missing.map((field) =>
                        KNOWN_MISSING.includes(field)
                            ? t(`accommodation-units.editor.status.missing.${field}`)
                            : t(`${root}.missingOther`)
                    ),
                    locale
                })
            });
        case 'GROUP_PHOTOS_DEPEND_ON_PLAN':
            return t(`${root}.GROUP_PHOTOS_DEPEND_ON_PLAN`, undefined, {
                groups: joinList({
                    items: notice.groups.map(({ groupId, photos }) =>
                        t(`${root}.groupPhotos`, undefined, {
                            group: nameOfGroup({ id: groupId, preview, t }),
                            count: photos
                        })
                    ),
                    locale
                })
            });
        case 'NO_COVER':
            return t(`${root}.NO_COVER`);
        default:
            // The API can be newer than this page: the owner is told there is something else.
            return t(`${root}.unknown`);
    }
}

/** What stops the proposal, with the listings it is about. */
export function describeImpediment({
    impediment: { code, listingIds, details },
    preview,
    locale
}: Omit<ConversionTextInput, 'names'> & { readonly impediment: Impediment }): string {
    const { t } = createTranslations(locale);
    const root = `${CONVERSION_ROOT}.blocked`;
    const known = [code, details.reason ?? ''].find((one) => KNOWN_IMPEDIMENTS.includes(one));
    const text = t(`${root}.reason.${known ?? 'unknown'}`);
    if (listingIds.length === 0) return text;
    const about = t(`${root}.about`, undefined, {
        names: joinList({
            items: listingIds.map((id) => nameOfListing({ id, preview, t })),
            locale
        })
    });
    return `${text} ${about}`;
}

/** What does not pass from the listings that disappear. */
export function describeLostItems({
    items,
    locale
}: {
    readonly items: readonly string[];
    readonly locale: SupportedLocale;
}): readonly string[] {
    const { t } = createTranslations(locale);
    const keys = items.map((item) => (KNOWN_ITEMS.includes(item) ? item : 'unknown'));
    return [...new Set(keys)].map((key) => t(`${CONVERSION_ROOT}.lost.item.${key}`));
}

/** The names of some amenities or features. The ones with no name are counted, not dropped. */
export function describeCatalogIds({
    ids,
    names,
    locale
}: {
    readonly ids: readonly string[];
    readonly names: Readonly<Record<string, string>>;
    readonly locale: SupportedLocale;
}): readonly string[] {
    const { t } = createTranslations(locale);
    const named = ids.flatMap((id) => names[id] ?? []);
    const unnamed = ids.length - named.length;
    return unnamed > 0
        ? [...named, t(`${CONVERSION_ROOT}.lost.unnamed`, undefined, { count: unnamed })]
        : named;
}
