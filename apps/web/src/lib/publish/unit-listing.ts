/**
 * @file unit-listing.ts
 * @description What publishing a complex or hotel needs to know about it (HOS-55).
 */

import { ACCOMMODATION_FAMILIES, resolveUnitNoun, UNIT_NOUNS } from '@repo/schemas';
import { readUnitWords } from '@/components/host/editor/units/unit-words';
import type { TranslationFn } from '@/lib/i18n';
import type { UnitListing } from './unit-publish-selection';

/**
 * Reads the category and the word of a listing.
 *
 * @param input.listing - A listing as the API answers it
 * @param input.t - Translations of the page
 * @returns `undefined` for a common listing, which publishes as always
 */
export function resolveUnitListing({
    listing,
    t
}: {
    readonly listing: object;
    readonly t: TranslationFn;
}): UnitListing | undefined {
    const facts = listing as Readonly<Record<string, unknown>>;
    const family = ACCOMMODATION_FAMILIES.find((value) => value === facts.family);
    if (!family || family === 'SINGLE') return undefined;
    const unitNoun = UNIT_NOUNS.find((value) => value === facts.unitNoun) ?? 'ROOM';
    return {
        family,
        words: readUnitWords({ unitNoun: resolveUnitNoun({ family, unitNoun }), t }),
        publicationStatus: String(facts.publicationStatus)
    };
}
