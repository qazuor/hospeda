/**
 * @file unit-listing.ts
 * @description What publishing a complex or hotel needs to know about it (HOS-55).
 */

import { resolveUnitNoun } from '@repo/schemas';
import { readUnitWords } from '@/components/host/editor/units/unit-words';
import type { AccommodationEditData } from '@/lib/api/types';
import type { TranslationFn } from '@/lib/i18n';
import type { UnitListing } from './unit-publish-selection';

/**
 * Reads the category and the word of a listing.
 *
 * @param input.listing - The listing. Its fields are named so that a transformation that stops
 *   bringing them does not compile: without them a complex would publish as a common listing
 * @param input.t - Translations of the page
 * @returns `undefined` for a common listing, which publishes as always
 */
export function resolveUnitListing({
    listing: { family, unitNoun, publicationStatus },
    t
}: {
    readonly listing: Pick<AccommodationEditData, 'family' | 'unitNoun' | 'publicationStatus'>;
    readonly t: TranslationFn;
}): UnitListing | undefined {
    if (!family || family === 'SINGLE') return undefined;
    return {
        family,
        words: readUnitWords({
            unitNoun: resolveUnitNoun({ family, unitNoun: unitNoun ?? 'ROOM' }),
            t
        }),
        publicationStatus
    };
}
