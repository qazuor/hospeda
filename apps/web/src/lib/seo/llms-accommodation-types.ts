/**
 * @file llms-accommodation-types.ts
 * @description The accommodation type landings `llms.txt` lists, with their
 * listing counts (HOS-3085).
 *
 * The indexability rule is NOT decided here: it is `isListingIndexable`, the
 * same predicate the type landing page (`/{lang}/alojamientos/tipo/<type>/`)
 * uses for its `noindex` (HOS-3082). A landing list built from another rule
 * would advertise URLs the page itself asks crawlers to ignore.
 */

import { AccommodationTypeEnum } from '@repo/schemas';
import { ACCOMMODATION_TYPE_SLUG_BY_ENUM } from '../facet-slugs';
import { isListingIndexable } from './listing-indexability';

/** One indexable accommodation type landing and how many listings it carries. */
export interface IndexableAccommodationType {
    /** The `AccommodationTypeEnum` value. */
    readonly type: AccommodationTypeEnum;
    /** Canonical Spanish URL slug of the landing (`cabana`, `casa`, …). */
    readonly slug: string;
    /** Number of public accommodations of this type. */
    readonly count: number;
}

/**
 * Counts public accommodations per type and keeps the type landings that are
 * indexable by `isListingIndexable`.
 *
 * The input must be the COMPLETE public accommodation list (a read that
 * succeeded in full, hence `fetchOk: true`): the count of a type is the
 * unfiltered total its landing would show. Unknown type values are
 * ignored, because no landing exists for them.
 *
 * @param params.items - Every public accommodation (only `type` is read).
 * @returns Indexable type landings in `AccommodationTypeEnum` order.
 */
export function resolveIndexableAccommodationTypes({
    items
}: {
    readonly items: ReadonlyArray<{ readonly type?: string | null }>;
}): readonly IndexableAccommodationType[] {
    const counts = new Map<string, number>();
    for (const item of items) {
        if (typeof item.type !== 'string') continue;
        counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
    }

    return Object.values(AccommodationTypeEnum)
        .map((type) => ({
            type,
            slug: ACCOMMODATION_TYPE_SLUG_BY_ENUM[type],
            count: counts.get(type) ?? 0
        }))
        .filter(({ count }) => isListingIndexable({ fetchOk: true, total: count }));
}
