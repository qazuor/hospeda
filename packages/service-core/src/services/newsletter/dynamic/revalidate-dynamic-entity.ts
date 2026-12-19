import { getDb } from '@repo/db';
import { NewsletterDynamicEntityTypeEnum as Entity } from '@repo/schemas';
import { inArray } from 'drizzle-orm';
import type { ServiceContext } from '../../../types/index.js';
import { getDynamicEntityTable } from './dynamic-entity-tables.js';
import type { DroppedItem, DynamicSourcePort, PartnerPresencePort } from './dynamic-source.port.js';
import {
    eligibleDynamicEntityPredicate,
    publicEventPredicate,
    publicPartnerPredicate,
    publicPostPredicate
} from './eligible-dynamic-entity.predicate.js';

type RevalidateInput = Parameters<DynamicSourcePort['revalidate']>[0];

interface RevalidationRow {
    readonly id: string;
    readonly deletedAt: Date | null;
    readonly eligible: boolean;
    readonly publiclyVisible: boolean;
    readonly destinationId?: string | null;
    readonly ownerUserId?: string | null;
}

function finishRevalidation(
    input: RevalidateInput,
    rows: readonly RevalidationRow[],
    goldOwners: ReadonlySet<string> = new Set()
) {
    const byId = new Map(rows.map((row) => [row.id, row]));
    const validIds: string[] = [];
    const dropped: DroppedItem[] = [];
    for (const id of new Set(input.ids)) {
        const row = byId.get(id);
        const goldEligible =
            input.block.entityType !== Entity.PARTNER ||
            (row?.ownerUserId !== undefined &&
                row.ownerUserId !== null &&
                goldOwners.has(row.ownerUserId));
        if (row?.eligible && goldEligible) {
            validIds.push(id);
            continue;
        }
        let reason: DroppedItem['reason'] = 'not_published';
        if (!row || row.deletedAt) reason = 'deleted';
        else if (
            row.publiclyVisible &&
            input.block.params.destinationId &&
            (input.block.entityType === Entity.PARTNER ||
                row.destinationId !== input.block.params.destinationId)
        ) {
            reason = 'destination_mismatch';
        }
        dropped.push({ id, reason });
    }
    return { validIds, dropped };
}

/** Revalidate POST, EVENT or PARTNER ids against the same predicate used by sources. */
export async function revalidateDynamicEntity(
    input: RevalidateInput & {
        readonly ctx?: ServiceContext;
        readonly partnerPresence?: PartnerPresencePort;
    }
) {
    if (!input.ids.length) return { validIds: [], dropped: [] };
    if (input.block.entityType === Entity.PARTNER && !input.partnerPresence) {
        return {
            validIds: [],
            dropped: [...new Set(input.ids)].map((id) => ({
                id,
                reason: 'not_published' as const
            }))
        };
    }
    const db = input.ctx?.tx ?? getDb();
    if (input.block.entityType === Entity.POST) {
        const table = getDynamicEntityTable({ entityType: Entity.POST });
        const rows = await db
            .select({
                id: table.id,
                deletedAt: table.deletedAt,
                destinationId: table.relatedDestinationId,
                eligible: eligibleDynamicEntityPredicate(input),
                publiclyVisible: publicPostPredicate()
            })
            .from(table)
            .where(inArray(table.id, [...input.ids]));
        return finishRevalidation(input, rows);
    }
    if (input.block.entityType === Entity.EVENT) {
        const table = getDynamicEntityTable({ entityType: Entity.EVENT });
        const rows = await db
            .select({
                id: table.id,
                deletedAt: table.deletedAt,
                destinationId: table.destinationId,
                eligible: eligibleDynamicEntityPredicate(input),
                publiclyVisible: publicEventPredicate({ now: input.now })
            })
            .from(table)
            .where(inArray(table.id, [...input.ids]));
        return finishRevalidation(input, rows);
    }
    if (input.block.entityType === Entity.PARTNER) {
        const table = getDynamicEntityTable({ entityType: Entity.PARTNER });
        const rows = await db
            .select({
                id: table.id,
                deletedAt: table.deletedAt,
                ownerUserId: table.ownerUserId,
                eligible: eligibleDynamicEntityPredicate(input),
                publiclyVisible: publicPartnerPredicate()
            })
            .from(table)
            .where(inArray(table.id, [...input.ids]));
        const ownerUserIds = [
            ...new Set(
                rows
                    .filter((row) => row.eligible)
                    .map(({ ownerUserId }) => ownerUserId)
                    .filter((id): id is string => id !== null)
            )
        ];
        const goldOwners = await input.partnerPresence?.goldOwnerIds({ ownerUserIds });
        return finishRevalidation(input, rows, goldOwners);
    }
    throw new Error(`Unsupported dynamic entity type: ${input.block.entityType}`);
}
