import { getDb } from '@repo/db';
import { and, asc, desc, notInArray } from 'drizzle-orm';
import { eligibleListingPredicate } from '../eligible-listing.predicate.js';
import { getDynamicListingTable } from '../listing-tables.js';
import type { SourceResolverInput } from './source.types.js';

/** Rank eligible listings by rating, review count, then ID. */
export async function topRatedSource(input: SourceResolverInput): Promise<readonly string[]> {
    if (input.limit <= 0) return [];
    const table = getDynamicListingTable(input.block);
    const rows = await (input.ctx?.tx ?? getDb())
        .select({ id: table.id })
        .from(table)
        .where(
            and(
                eligibleListingPredicate(input),
                input.excludeIds.length ? notInArray(table.id, [...input.excludeIds]) : undefined
            )
        )
        .orderBy(desc(table.averageRating), desc(table.reviewsCount), asc(table.id))
        .limit(input.limit);
    return rows.map(({ id }) => id);
}
