/**
 * What stops a conversion, in words (HOS-55, U13.15): what is wrong and what to do about it. A code
 * the panel does not know is told too, and stops it the same.
 */
import type { ConversionPreviewResponse } from '@repo/schemas';
import type { AdminTranslate } from '@/features/accommodations/utils/unit-errors';
import { describeSourceReason } from './conversion-errors';

const ROOT = 'admin-pages.accommodationConversions';

/** One thing that stops a conversion. */
export type ConversionImpedimentRow = ConversionPreviewResponse['impediments'][number];

/** The ones refused with an error code of their own, which already has a text. */
const WITH_ERROR_TEXT = [
    'CONVERSION_ADDRESS_MISMATCH',
    'CONVERSION_CURRENCY_MISMATCH',
    'CALENDAR_ALREADY_CONNECTED'
] as const;

/** The ones whose way out the panel knows. */
const KNOWN = [
    ...WITH_ERROR_TEXT,
    'DELETED',
    'MODERATED',
    'ARCHIVED',
    'NOT_SINGLE',
    'PAID_ADDON',
    'MIXED_OWNERS',
    'GROUP_INCOMPLETE'
] as const;

/**
 * What is wrong, with the listings it is about.
 *
 * @param input.nameOf - The name of a listing of the conversion
 */
export function describeImpediment({
    impediment: { code, listingIds, details },
    nameOf,
    t
}: {
    readonly impediment: ConversionImpedimentRow;
    readonly nameOf: (id: string) => string;
    readonly t: AdminTranslate;
}): string {
    const own = WITH_ERROR_TEXT.find((one) => one === code);
    const text = own
        ? t(`common.apiError.${own}`)
        : (describeSourceReason({ reason: details.reason ?? code, t }) ??
          t(`${ROOT}.notices.unknownImpediment`));
    return listingIds.length > 0
        ? t(`${ROOT}.notices.about`, { text, names: listingIds.map(nameOf).join(', ') })
        : text;
}

/** What to do about each impediment, without repeating. */
export function describeFixes({
    impediments,
    t
}: {
    readonly impediments: readonly ConversionImpedimentRow[];
    readonly t: AdminTranslate;
}): readonly string[] {
    const fixes = impediments.map(({ code }) => {
        const known = KNOWN.find((one) => one === code);
        return known ? t(`${ROOT}.fixes.${known}`) : t(`${ROOT}.fixes.unknown`, { code });
    });
    return [...new Set(fixes)];
}
