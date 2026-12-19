import { getDb } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { and, asc, notInArray, sql } from 'drizzle-orm';
import { getDynamicEntityTable } from '../dynamic-entity-tables.js';
import { eligibleEventPredicate } from '../eligible-dynamic-entity.predicate.js';
import type { SourceResolverInput } from './source.types.js';

/** Select upcoming events, soonest first; an event starting exactly at `now` is eligible. */
export async function upcomingEventSource(input: SourceResolverInput): Promise<readonly string[]> {
    if (input.limit <= 0 || input.block.entityType !== Entity.EVENT) return [];
    const table = getDynamicEntityTable({ entityType: input.block.entityType });
    const rows = await (input.ctx?.tx ?? getDb())
        .select({ id: table.id })
        .from(table)
        .where(
            and(
                eligibleEventPredicate(input),
                input.excludeIds.length ? notInArray(table.id, [...input.excludeIds]) : undefined
            )
        )
        .orderBy(sql`(${table.date}->>'start')::timestamptz ASC`, asc(table.id))
        .limit(input.limit);
    return rows.map(({ id }) => id);
}
