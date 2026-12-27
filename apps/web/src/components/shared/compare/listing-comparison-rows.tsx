/**
 * @file listing-comparison-rows.tsx
 * @description The attribute rows of the venue and experience comparison
 * matrices (HOS-3128), one list per vertical. Pure functions of the compared
 * listings and a translator, so the matrix island stays vertical-agnostic.
 *
 * A row carries a `getValue` (a primitive, used for the "highlight
 * differences" shading) and a `render`. Rows that rank (rating, price) also
 * name the ids holding the best value, computed by the caller-visible helper
 * {@link bestIdsBy}.
 *
 * Attributes come only from what the public listing schemas expose: venues show
 * type, price range, entry price, opening hours, amenities, features and rating;
 * experiences show type, price per unit, duration, amenities, features and rating.
 *
 * @module components/shared/compare/listing-comparison-rows
 */

import { StarIcon } from '@repo/icons';
import type { ReactNode } from 'react';
import {
    bestIdsBy,
    type ComparedExperience,
    type ComparedVenue
} from '@/lib/compare/compared-listing';
import { formatDurationMinutes } from '@/lib/experience-duration';
import { formatPrice } from '@/lib/format-utils';
import type { SupportedLocale, TranslationFn } from '@/lib/i18n';
import { formatRating } from '@/lib/rating-format';
import { ORDERED_DAY_KEYS } from '@/lib/venue-hours';
import { type CompareVertical, compareKey } from '@/store/compare-verticals';
import styles from './ComparisonMatrix.module.css';

/** A single comparable attribute row. */
export interface ListingMatrixRow<T extends { readonly id: string }> {
    /** Stable identity, independent of the localized label. */
    readonly key: string;
    /** Localized label of the sticky first column. */
    readonly label: string;
    /** Display value for one listing. */
    readonly render: (item: T) => ReactNode;
    /** Primitive used to decide whether the row differs across listings. */
    readonly getValue: (item: T) => string | number | boolean | null;
    /** Ids holding the best value of this row (cheapest, highest rating). */
    readonly bestValueIds?: ReadonlySet<string>;
}

/** Inputs shared by both row builders. */
interface RowsInput<T> {
    readonly items: readonly T[];
    readonly t: TranslationFn;
    readonly locale: SupportedLocale;
}

/** Renders a list of catalog slugs as chips, or the not-available marker. */
function renderSlugList({
    slugs,
    keyPrefix,
    t,
    na
}: {
    readonly slugs: readonly string[];
    /** i18n prefix whose children are the catalog slugs. */
    readonly keyPrefix: 'accommodations.amenityNames' | 'accommodations.featureNames';
    readonly t: TranslationFn;
    readonly na: string;
}): ReactNode {
    if (slugs.length === 0) return na;
    return (
        <ul className={styles.tagList}>
            {slugs.map((slug) => (
                <li key={slug}>{t(`${keyPrefix}.${slug}`, slug)}</li>
            ))}
        </ul>
    );
}

/** The rows both verticals share: location, rating, reviews. */
function sharedRows<T extends ComparedVenue | ComparedExperience>({
    items,
    t,
    vertical,
    na,
    locale
}: {
    readonly locale: SupportedLocale;
    readonly items: readonly T[];
    readonly t: TranslationFn;
    readonly vertical: CompareVertical;
    readonly na: string;
}): {
    readonly amenities: ListingMatrixRow<T>;
    readonly features: ListingMatrixRow<T>;
    readonly location: ListingMatrixRow<T>;
    readonly rating: ListingMatrixRow<T>;
    readonly reviews: ListingMatrixRow<T>;
} {
    const k = (key: string): string => compareKey({ vertical, key });
    const bestRating = new Set(
        bestIdsBy({
            items,
            pick: (item) => (item.averageRating > 0 ? item.averageRating : null),
            prefer: 'max'
        })
    );
    return {
        amenities: {
            key: 'amenities',
            label: t(k('matrix.amenities'), 'Comodidades'),
            render: (item) =>
                renderSlugList({
                    slugs: item.amenitySlugs,
                    keyPrefix: 'accommodations.amenityNames',
                    t,
                    na
                }),
            getValue: (item) => (item.amenitySlugs.length > 0 ? item.amenitySlugs.join('|') : null)
        },
        features: {
            key: 'features',
            label: t(k('matrix.features'), 'Características'),
            render: (item) =>
                renderSlugList({
                    slugs: item.featureSlugs,
                    keyPrefix: 'accommodations.featureNames',
                    t,
                    na
                }),
            getValue: (item) => (item.featureSlugs.length > 0 ? item.featureSlugs.join('|') : null)
        },
        location: {
            key: 'location',
            label: t(k('matrix.location'), 'Ubicación'),
            render: (item) => item.destinationName ?? na,
            getValue: (item) => item.destinationName
        },
        rating: {
            key: 'rating',
            label: t(k('matrix.rating'), 'Calificación'),
            render: (item) =>
                item.averageRating > 0 ? (
                    <span className={styles.rating}>
                        <StarIcon
                            size={14}
                            weight="fill"
                            aria-hidden="true"
                        />
                        {formatRating({ value: item.averageRating, locale })}
                    </span>
                ) : (
                    na
                ),
            getValue: (item) => item.averageRating,
            bestValueIds: bestRating
        },
        reviews: {
            key: 'reviews',
            label: t(k('matrix.reviews'), 'Reseñas'),
            render: (item) => String(item.reviewsCount),
            getValue: (item) => item.reviewsCount
        }
    };
}

/** Weekly opening hours as one line per day, `Lun 09:00 – 18:00`. */
function renderOpeningHours({
    hours,
    t,
    na
}: {
    readonly hours: ComparedVenue['openingHours'];
    readonly t: TranslationFn;
    readonly na: string;
}): ReactNode {
    if (!hours) return na;
    return (
        <dl className={styles.hoursList}>
            {ORDERED_DAY_KEYS.map((day) => {
                const entry = hours[day];
                const closed = !entry?.isOpen || entry.shifts.length === 0;
                return (
                    <div
                        key={day}
                        className={styles.hoursRow}
                    >
                        <dt>{t(`venue.detail.openingHours.${day}`, day)}</dt>
                        <dd>
                            {closed
                                ? t('venue.detail.openingHours.closed', 'Cerrado')
                                : entry?.shifts.map((s) => `${s.open} – ${s.close}`).join(' / ')}
                        </dd>
                    </div>
                );
            })}
        </dl>
    );
}

/** Stable text of the weekly hours, for the differences shading. */
function hoursSignature(hours: ComparedVenue['openingHours']): string | null {
    if (!hours) return null;
    return ORDERED_DAY_KEYS.map((day) => {
        const entry = hours[day];
        return entry?.isOpen ? entry.shifts.map((s) => `${s.open}-${s.close}`).join('+') : '-';
    }).join(';');
}

/**
 * Rows of the venue ("Comer y salir") comparison: type, price range, entry
 * price, opening hours, amenities, features, location, rating and reviews.
 *
 * @param input - Compared venues, translator and locale.
 * @returns The ordered rows.
 */
export function buildVenueRows({
    items,
    t,
    locale
}: RowsInput<ComparedVenue>): readonly ListingMatrixRow<ComparedVenue>[] {
    const vertical = 'venue' as const;
    const k = (key: string): string => compareKey({ vertical, key });
    const na = t(k('matrix.notAvailable'), 'N/D');
    const shared = sharedRows({ items, t, vertical, na, locale });
    return [
        {
            key: 'type',
            label: t(k('matrix.type'), 'Rubro'),
            render: (v) => (v.type ? t(`venue.types.${v.type}`, v.type) : na),
            getValue: (v) => v.type
        },
        {
            key: 'priceRange',
            label: t(k('matrix.priceRange'), 'Rango de precios'),
            render: (v) =>
                v.priceRange ? t(`venue.card.priceRange.${v.priceRange}`, v.priceRange) : na,
            getValue: (v) => v.priceRange
        },
        {
            key: 'entryPrice',
            label: t(k('matrix.entryPrice'), 'Entrada'),
            render: (v) => {
                if (v.entryKind === 'free') return t(k('matrix.entryFree'), 'Gratis');
                if (v.entryKind === 'varies') return t(k('matrix.entryVaries'), 'Varía');
                if (v.entryKind === 'paid') {
                    return v.entryPriceFromCents === null
                        ? t(k('matrix.entryPaid'), 'Con costo')
                        : t(k('matrix.entryPaidFrom'), 'Desde {{price}}', {
                              price: formatPrice({ amount: v.entryPriceFromCents / 100, locale })
                          });
                }
                return na;
            },
            getValue: (v) => (v.entryKind ? `${v.entryKind}:${v.entryPriceFromCents ?? ''}` : null)
        },
        {
            key: 'hours',
            label: t(k('matrix.hours'), 'Horarios'),
            render: (v) => renderOpeningHours({ hours: v.openingHours, t, na }),
            getValue: (v) => hoursSignature(v.openingHours)
        },
        shared.amenities,
        shared.features,
        shared.location,
        shared.rating,
        shared.reviews
    ];
}

/**
 * Rows of the experience comparison: type, price per unit, duration,
 * amenities, features, location, rating and reviews.
 *
 * The price row only names a "best value" when every priced experience bills
 * the same KNOWN unit: comparing a per-person price with a per-group one would crown a
 * meaningless winner.
 *
 * @param input - Compared experiences, translator and locale.
 * @returns The ordered rows.
 */
export function buildExperienceRows({
    items,
    t,
    locale
}: RowsInput<ComparedExperience>): readonly ListingMatrixRow<ComparedExperience>[] {
    const vertical = 'experience' as const;
    const k = (key: string): string => compareKey({ vertical, key });
    const na = t(k('matrix.notAvailable'), 'N/D');
    const shared = sharedRows({ items, t, vertical, na, locale });
    const units = new Set(items.flatMap((e) => (e.priceCents === null ? [] : [e.priceUnit])));
    // Only a KNOWN unit shared by every priced experience makes prices comparable: an unknown
    // (null) unit says nothing about what the amount is per.
    const [sharedUnit] = units;
    const bestPrice = new Set(
        units.size === 1 && sharedUnit !== null
            ? bestIdsBy({ items, pick: (e) => e.priceCents, prefer: 'min' })
            : []
    );
    return [
        {
            key: 'type',
            label: t(k('matrix.type'), 'Tipo'),
            render: (e) => (e.type ? t(`experience.type.${e.type}`, e.type) : na),
            getValue: (e) => e.type
        },
        {
            key: 'price',
            label: t(k('matrix.price'), 'Precio'),
            render: (e) => {
                if (e.priceCents === null) return t(k('matrix.priceOnRequest'), 'Consultar precio');
                const amount = formatPrice({ amount: e.priceCents / 100, currency: 'ARS', locale });
                return e.priceUnit
                    ? `${amount} ${t(`experience.priceUnit.${e.priceUnit}`, e.priceUnit)}`
                    : amount;
            },
            getValue: (e) =>
                e.priceCents === null ? null : `${e.priceCents}:${e.priceUnit ?? ''}`,
            bestValueIds: bestPrice
        },
        {
            key: 'duration',
            label: t(k('matrix.duration'), 'Duración'),
            render: (e) =>
                formatDurationMinutes({
                    totalMinutes: e.durationMinutes,
                    locale,
                    labels: {
                        day: t(k('matrix.durationDayShort'), 'd'),
                        hour: t(k('matrix.durationHourShort'), 'h'),
                        minute: t(k('matrix.durationMinuteShort'), 'min')
                    }
                }) ?? na,
            getValue: (e) => e.durationMinutes
        },
        shared.amenities,
        shared.features,
        shared.location,
        shared.rating,
        shared.reviews
    ];
}
