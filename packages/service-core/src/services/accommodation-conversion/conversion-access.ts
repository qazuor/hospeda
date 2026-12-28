/**
 * Who may do what with a conversion (HOS-55, DECISIONS.md). The service is the authority, not the
 * route.
 *
 * @module services/accommodation-conversion/conversion-access
 */
import {
    accommodationConversionModel,
    type DrizzleClient,
    type SelectAccommodationConversion
} from '@repo/db';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import type { ConversionTransitionAction } from './transitions';

/** The 404 of a conversion that does not exist, or that the actor may not know about. */
export function conversionNotFound(): ServiceError {
    return new ServiceError(ServiceErrorCode.NOT_FOUND, 'Conversion not found');
}

/**
 * Whether the actor carries the staff-only convert permission. The owner is granted the owner
 * path by identity; everyone else must hold {@link PermissionEnum.ACCOMMODATION_CONVERT}.
 */
export function hasConvertPermission(actor: Actor): boolean {
    return actor.permissions.includes(PermissionEnum.ACCOMMODATION_CONVERT);
}

/** Preparing needs the permission. Only the owner gets 403: anybody else gets 404. */
export function assertCanPrepare(actor: Actor, current: SelectAccommodationConversion): void {
    if (hasConvertPermission(actor)) return;
    if (actor.id !== current.ownerId) throw conversionNotFound();
    throw new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        'The accommodation conversion permission is required'
    );
}

/**
 * Enforces who may perform a move, by action: preparing and sending need the
 * convert permission, accepting and declining are owner-only, and cancelling is
 * open to the owner or a permitted staff member. An actor who is neither gets
 * 404, so the conversion's existence is never confirmed; only the owner gets 403
 * for preparing or sending.
 */
export function assertCanAct(
    action: ConversionTransitionAction,
    actor: Actor,
    current: SelectAccommodationConversion
): void {
    const isOwner = actor.id === current.ownerId;
    if (action === 'SAVE_PLAN' || action === 'SEND') {
        assertCanPrepare(actor, current);
    } else if (action === 'DECLINE') {
        if (!isOwner) throw conversionNotFound();
    } else if (action === 'CANCEL') {
        if (!isOwner && !hasConvertPermission(actor)) throw conversionNotFound();
    }
}

/**
 * The open conversion a repeated request gets back, or `null` when it is not a
 * repetition of it or the actor may not see it. It must involve exactly the
 * requested listings, so a request that adds or swaps one is not "already
 * existed", and it is returned only to its owner or a permission holder.
 */
export async function asRepeatedRequest(
    open: SelectAccommodationConversion | null,
    actor: Actor,
    requestedIds: readonly string[],
    tx: DrizzleClient
): Promise<SelectAccommodationConversion | null> {
    if (!open || (actor.id !== open.ownerId && !hasConvertPermission(actor))) return null;
    const sources = await accommodationConversionModel.listSources(open.id, tx);
    const existing = sources.map((source) => source.accommodationId).sort();
    const requested = [...requestedIds].sort();
    const same =
        existing.length === requested.length &&
        existing.every((id, index) => id === requested[index]);
    return same ? open : null;
}
