import { getDb } from '@repo/db';
import { and, asc, desc, notInArray } from 'drizzle-orm';
import { eligibleListingPredicate } from '../eligible-listing.predicate.js';
import { getDynamicListingTable } from '../listing-tables.js';
import type { SourceResolverInput } from './source.types.js';

/** Select newest eligible listings, including the strictly featured subset when requested. */
export async function newestSource(input: SourceResolverInput): Promise<readonly string[]> {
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
        .orderBy(desc(table.createdAt), asc(table.id))
        .limit(input.limit);
    return rows.map(({ id }) => id);
}
