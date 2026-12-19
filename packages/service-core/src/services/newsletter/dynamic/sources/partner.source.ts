import { entityViews, getDb } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity, EntityTypeEnum } from '@repo/schemas';
import { and, asc, count, desc, eq, gt, gte, notInArray } from 'drizzle-orm';
import { getDynamicEntityTable } from '../dynamic-entity-tables.js';
import { eligiblePartnerPredicate } from '../eligible-dynamic-entity.predicate.js';
import type { SourceResolverInput } from './source.types.js';

const WINDOW_MIN_SIZE = 20;
const WINDOW_MAX_SIZE = 100;
const MAX_WINDOWS = 5;

interface PartnerCandidateRow {
    readonly id: string;
    readonly ownerUserId: string | null;
}

async function fetchWindow(
    input: SourceResolverInput & { readonly source: 'newest' | 'most_viewed' },
    offset: number,
    windowSize: number
): Promise<readonly PartnerCandidateRow[]> {
    if (input.block.entityType !== Entity.PARTNER) return [];
    const table = getDynamicEntityTable({ entityType: input.block.entityType });
    const db = input.ctx?.tx ?? getDb();
    const excluded = input.excludeIds.length
        ? notInArray(table.id, [...input.excludeIds])
        : undefined;
    if (input.source === 'newest') {
        return db
            .select({ id: table.id, ownerUserId: table.ownerUserId })
            .from(table)
            .where(and(eligiblePartnerPredicate(input), excluded))
            .orderBy(desc(table.createdAt), asc(table.id))
            .limit(windowSize)
            .offset(offset);
    }
    const since = new Date(
        input.now.getTime() - (input.block.params.windowDays ?? 30) * 86_400_000
    );
    return db
        .select({ id: table.id, ownerUserId: table.ownerUserId })
        .from(table)
        .leftJoin(
            entityViews,
            and(
                eq(entityViews.entityType, EntityTypeEnum.PARTNER),
                eq(entityViews.entityId, table.id),
                gte(entityViews.viewedAt, since)
            )
        )
        .where(and(eligiblePartnerPredicate(input), excluded))
        .groupBy(table.id)
        .having(gt(count(entityViews.id), 0))
        .orderBy(desc(count(entityViews.id)), asc(table.id))
        .limit(windowSize)
        .offset(offset);
}

/**
 * Select gold partners through bounded, ordered over-fetch windows. At most five
 * windows are read so a large silver population cannot turn one block into an
 * unbounded scan; a short result is left to minItems/ifBelowMin.
 */
async function partnerSource(
    input: SourceResolverInput & { readonly source: 'newest' | 'most_viewed' }
): Promise<readonly string[]> {
    if (input.limit <= 0 || input.block.entityType !== Entity.PARTNER) return [];
    if (!input.partnerPresence || input.block.params.destinationId) return [];
    const windowSize = Math.min(
        WINDOW_MAX_SIZE,
        Math.max(WINDOW_MIN_SIZE, Math.ceil(input.limit) * 4)
    );
    const selected: string[] = [];
    for (let window = 0; window < MAX_WINDOWS && selected.length < input.limit; window++) {
        const rows = await fetchWindow(input, window * windowSize, windowSize);
        const ownerUserIds = [
            ...new Set(
                rows.map(({ ownerUserId }) => ownerUserId).filter((id): id is string => id !== null)
            )
        ];
        const goldOwners = await input.partnerPresence.goldOwnerIds({ ownerUserIds });
        for (const row of rows) {
            if (row.ownerUserId && goldOwners.has(row.ownerUserId)) selected.push(row.id);
            if (selected.length >= input.limit) break;
        }
        if (rows.length < windowSize) break;
    }
    return selected;
}

/** Select newest gold partners by creation date. */
export async function newestPartnerSource(input: SourceResolverInput): Promise<readonly string[]> {
    return partnerSource({ ...input, source: 'newest' });
}

/** Select most-viewed gold partners inside the injected clock's view window. */
export async function mostViewedPartnerSource(
    input: SourceResolverInput
): Promise<readonly string[]> {
    return partnerSource({ ...input, source: 'most_viewed' });
}
