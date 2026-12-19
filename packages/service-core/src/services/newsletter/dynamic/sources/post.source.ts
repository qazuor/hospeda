import { getDb } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { and, asc, notInArray, sql } from 'drizzle-orm';
import { getDynamicEntityTable } from '../dynamic-entity-tables.js';
import { eligiblePostPredicate } from '../eligible-dynamic-entity.predicate.js';
import type { SourceResolverInput } from './source.types.js';

/** Select posts by publication date, putting missing dates last as the public catalog does. */
export async function newestPostSource(input: SourceResolverInput): Promise<readonly string[]> {
    if (input.limit <= 0 || input.block.entityType !== Entity.POST) return [];
    const table = getDynamicEntityTable({ entityType: input.block.entityType });
    const rows = await (input.ctx?.tx ?? getDb())
        .select({ id: table.id })
        .from(table)
        .where(
            and(
                eligiblePostPredicate(input),
                input.excludeIds.length ? notInArray(table.id, [...input.excludeIds]) : undefined
            )
        )
        .orderBy(sql`${table.publishedAt} DESC NULLS LAST`, asc(table.id))
        .limit(input.limit);
    return rows.map(({ id }) => id);
}
