/**
 * @file write-preview-basic-fields.ts
 * @description The field labels and hidden fields of an `update_listing_basic`
 * preview, and the line of a venue price tier (HOS-2910): the Spanish label the
 * panel shows instead of the raw enum value.
 */

import { PriceRangeEnum } from '@repo/schemas';
import type { PreviewValue } from './write-preview-values';

/**
 * Spanish labels of the venue price tiers, as the panel shows them
 * (`venue.card.priceRange`). Typed over the enum, so a new tier breaks the build
 * until it has a label.
 */
export const PRICE_RANGE_LABELS: Readonly<Record<PriceRangeEnum, string>> = {
    [PriceRangeEnum.BUDGET]: 'Económico',
    [PriceRangeEnum.MID]: 'Moderado',
    [PriceRangeEnum.HIGH]: 'Elevado',
    [PriceRangeEnum.PREMIUM]: 'Premium'
};

/** Spanish labels of the fields a listing edit may carry. */
export const FIELD_LABELS: Readonly<Record<string, string>> = {
    name: 'Nombre',
    summary: 'Resumen',
    description: 'Descripción',
    phone: 'Teléfono',
    website: 'Sitio web',
    openingHours: 'Horarios',
    contactInfo: 'Contacto',
    amenityIds: 'Comodidades',
    featureIds: 'Características'
};

/** Fields that identify the target, not a value to show as a change. */
export const HIDDEN_FIELDS: ReadonlySet<string> = new Set(['vertical', 'id', 'confirmationToken']);

/** Spanish label of the price field in the preview. */
export const PRICE_RANGE_FIELD_LABEL = 'Nivel de precio';

/** Narrows a value to a known price tier. */
function isPriceRange(value: unknown): value is PriceRangeEnum {
    return typeof value === 'string' && Object.hasOwn(PRICE_RANGE_LABELS, value);
}

/**
 * The preview line of a `priceRange` value.
 *
 * @param args.value - The raw input value
 * @returns One inline line, or `null` when the value is not a known tier
 */
export function describePriceRange({ value }: { readonly value: unknown }): PreviewValue[] | null {
    return isPriceRange(value)
        ? [{ label: PRICE_RANGE_FIELD_LABEL, inline: PRICE_RANGE_LABELS[value] }]
        : null;
}
