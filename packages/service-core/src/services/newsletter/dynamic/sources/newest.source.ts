import { getDb } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { and, asc, desc, notInArray } from 'drizzle-orm';
import { eligibleListingPredicate } from '../eligible-listing.predicate.js';
import { getDynamicListingTable } from '../listing-tables.js';
import { upcomingEventSource } from './event.source.js';
import { newestPartnerSource } from './partner.source.js';
import { newestPostSource } from './post.source.js';
import type { SourceResolverInput } from './source.types.js';

/** Select newest eligible listings, including the strictly featured subset when requested. */
export async function newestSource(input: SourceResolverInput): Promise<readonly string[]> {
    if (input.block.entityType === Entity.POST) return newestPostSource(input);
    if (input.block.entityType === Entity.EVENT) return upcomingEventSource(input);
    if (input.block.entityType === Entity.PARTNER) return newestPartnerSource(input);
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
