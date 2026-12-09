/**
 * @file promotion-reader.ts
 * @description Reads the connected owner's promotions for `list_promotions`
 * (HOS-2925, spec §5.3) and classifies each row with the scope registry.
 *
 * One read for every vertical: `OwnerPromotionService.list` with the owner taken
 * from the session and NO `entityType`. Permission and ownership are the service's;
 * nothing here queries the database. The only thing this file knows about
 * verticals is the registry: a row's target comes from its own `entityType`
 * looked up in `OWNER_PROMOTION_SCOPES`.
 */

import {
    OWNER_PROMOTION_SCOPES,
    type OwnerPromotion,
    type OwnerPromotionScope
} from '@repo/schemas';
import { type Actor, OwnerPromotionService } from '@repo/service-core';
import { apiLogger } from '../../../utils/logger';
import type { ToolHandlerResult } from '../tool-definition';

/** Most promotion rows one call reads. An owner holds a handful; beyond it the result is `incomplete`. */
export const OWNER_PROMOTIONS_READ_LIMIT = 100;

/** The service the tool reads through, as `routes/owner-promotion/protected/list.ts` builds it. */
export const promotionToolService = new OwnerPromotionService({ logger: apiLogger });

/** What a promotion applies to. */
export type PromotionTarget =
    | { readonly kind: 'listing'; readonly id: string }
    | { readonly kind: 'all_listings' };

/** One of the owner's promotion rows, with its scope and target resolved. */
export interface PromotionEntry {
    /** The row as the service returned it. */
    readonly row: OwnerPromotion;
    /** The registry scope of the row's `entityType`. */
    readonly scope: OwnerPromotionScope;
    /** The listing it hangs from, or all the owner's listings of the scope's vertical. */
    readonly target: PromotionTarget;
}

/** The promotion scope registry, read at call time so a new row is picked up as is. */
export function readPromotionScopes(): Readonly<Record<string, OwnerPromotionScope>> {
    return OWNER_PROMOTION_SCOPES;
}

/**
 * Resolves the target of a row.
 *
 * `row.entityId ?? row.accommodationId` is the ONLY place the legacy
 * `accommodation_id` column is named (HOS-2270 dual read); dropping it in release
 * N+1 is a one-line change here. A null target is "all listings" only when the
 * scope allows it; otherwise the row is invalid.
 *
 * @param args - The row and its scope
 * @returns The target, or `undefined` for an invalid row
 */
export function resolvePromotionTarget(args: {
    readonly row: OwnerPromotion;
    readonly scope: OwnerPromotionScope;
}): PromotionTarget | undefined {
    const { row, scope } = args;
    const id = row.entityId ?? row.accommodationId;
    if (id) {
        return { kind: 'listing', id };
    }
    return scope.ownerWide ? { kind: 'all_listings' } : undefined;
}

/**
 * Reads every non-deleted promotion of the actor, newest first.
 *
 * Rows whose `entityType` is not in the registry, or whose target is invalid, are
 * dropped and logged.
 *
 * @param args - The actor (its id is the only owner scope)
 * @returns The entries and whether more rows exist than were read, or the service error
 */
export async function readOwnerPromotions(args: {
    readonly actor: Actor;
}): Promise<
    ToolHandlerResult<{ readonly entries: readonly PromotionEntry[]; readonly truncated: boolean }>
> {
    const { actor } = args;
    const result = await promotionToolService.list(actor, {
        page: 1,
        pageSize: OWNER_PROMOTIONS_READ_LIMIT,
        where: { ownerId: actor.id },
        sortBy: 'createdAt',
        sortOrder: 'desc'
    });
    if (result.error) {
        return { error: result.error };
    }
    const scopes = readPromotionScopes();
    const entries: PromotionEntry[] = [];
    for (const row of result.data?.items ?? []) {
        if (row.deletedAt) {
            continue;
        }
        const scope = scopes[row.entityType];
        const target = scope === undefined ? undefined : resolvePromotionTarget({ row, scope });
        if (scope === undefined || target === undefined) {
            apiLogger.warn({ promotionId: row.id }, 'list_promotions: promotion row skipped');
            continue;
        }
        entries.push({ row, scope, target });
    }
    return {
        data: { entries, truncated: (result.data?.total ?? 0) > (result.data?.items.length ?? 0) }
    };
}
