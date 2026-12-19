import { entityViews, getDb } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity, EntityTypeEnum } from '@repo/schemas';
import { and, asc, count, desc, eq, gt, gte, notInArray } from 'drizzle-orm';
import { getDynamicEntityTable } from '../dynamic-entity-tables.js';
import { eligibleDynamicEntityPredicate } from '../eligible-dynamic-entity.predicate.js';
import { eligibleListingPredicate } from '../eligible-listing.predicate.js';
import { getDynamicListingTable } from '../listing-tables.js';
import { mostViewedPartnerSource } from './partner.source.js';
import type { SourceResolverInput } from './source.types.js';

const viewTypes: Partial<Record<Entity, EntityTypeEnum>> = {
    [Entity.ACCOMMODATION]: EntityTypeEnum.ACCOMMODATION,
    [Entity.VENUE]: EntityTypeEnum.VENUE,
    [Entity.POST]: EntityTypeEnum.POST,
    [Entity.EVENT]: EntityTypeEnum.EVENT,
    [Entity.EXPERIENCE]: EntityTypeEnum.EXPERIENCE,
    [Entity.PARTNER]: EntityTypeEnum.PARTNER
};

/**
 * Count views in the injected clock's window. Listings with zero views in
 * the window are excluded (owner decision 2026-11-26): "most viewed" never pads
 * with unseen items; minItems/ifBelowMin handle a short block instead.
 */
export async function mostViewedSource(input: SourceResolverInput): Promise<readonly string[]> {
    if (input.block.entityType === Entity.PARTNER) return mostViewedPartnerSource(input);
    if (input.limit <= 0) return [];
    const viewType = viewTypes[input.block.entityType];
    if (!viewType) return [];
    const table =
        input.block.entityType === Entity.POST || input.block.entityType === Entity.EVENT
            ? getDynamicEntityTable(input.block)
            : getDynamicListingTable(input.block);
    const predicate =
        input.block.entityType === Entity.POST || input.block.entityType === Entity.EVENT
            ? eligibleDynamicEntityPredicate(input)
            : eligibleListingPredicate(input);
    const since = new Date(
        input.now.getTime() - (input.block.params.windowDays ?? 30) * 86_400_000
    );
    const rows = await (input.ctx?.tx ?? getDb())
        .select({ id: table.id })
        .from(table)
        .leftJoin(
            entityViews,
            and(
                eq(entityViews.entityType, viewType),
                eq(entityViews.entityId, table.id),
                gte(entityViews.viewedAt, since)
            )
        )
        .where(
            and(
                predicate,
                input.excludeIds.length ? notInArray(table.id, [...input.excludeIds]) : undefined
            )
        )
        .groupBy(table.id)
        .having(gt(count(entityViews.id), 0))
        .orderBy(desc(count(entityViews.id)), asc(table.id))
        .limit(input.limit);
    return rows.map(({ id }) => id);
}
