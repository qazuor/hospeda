/**
 * @file accommodation-type-indexable.ts
 * @description The indexability rule of the accommodation type landing
 * (`/{lang}/alojamientos/tipo/<type>/`), extracted from the page so every
 * machine-readable surface that advertises those landings (`llms.txt`, and the
 * sitemap once it adopts it) decides it the SAME way the page does (HOS-3085).
 *
 * The page serves `noindex` when its listing read failed or came back empty.
 * A list of type landings built from a different rule would advertise URLs the
 * page itself asks search engines and AI assistants to ignore.
 */

import { AccommodationTypeEnum } from '@repo/schemas';
import { ACCOMMODATION_TYPE_SLUG_BY_ENUM } from '../facet-slugs';

/**
 * Whether an accommodation type landing is indexable.
 *
 * @param params.loadFailed - The listing read behind the page failed.
 * @param params.total - Number of accommodations the landing lists.
 * @returns `true` only when the read succeeded and listed at least one accommodation.
 */
export function isAccommodationTypeLandingIndexable({
    loadFailed,
    total
}: {
    readonly loadFailed: boolean;
    readonly total: number;
}): boolean {
    return !loadFailed && total > 0;
}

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
 * indexable by {@link isAccommodationTypeLandingIndexable}.
 *
 * The input must be the COMPLETE public accommodation list: the count of a
 * type is the unfiltered total its landing would show. Unknown type values are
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
        .filter(({ count }) =>
            isAccommodationTypeLandingIndexable({ loadFailed: false, total: count })
        );
}
