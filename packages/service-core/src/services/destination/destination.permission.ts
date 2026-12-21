import type { Destination } from '@repo/schemas';
import { PermissionEnum, ServiceErrorCode, VisibilityEnum } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';
import { isContentStateApproved } from '../moderation/public-read-floor';

/**
 * Whether the actor may read destinations the public cannot see: any of the
 * destination view permissions (all, private, draft). Staff hold them; a guest
 * or an ordinary user does not.
 *
 * @param actor - The actor performing the read.
 * @returns `true` when hidden destinations are readable by this actor.
 */
export function canViewHiddenDestinations(actor: Actor): boolean {
    return (
        hasPermission(actor, PermissionEnum.DESTINATION_VIEW_ALL) ||
        hasPermission(actor, PermissionEnum.DESTINATION_VIEW_PRIVATE) ||
        hasPermission(actor, PermissionEnum.DESTINATION_VIEW_DRAFT)
    );
}

/**
 * Checks if an actor may view one already-loaded destination row.
 *
 * The public may read a destination only when it is APPROVED + PUBLIC + ACTIVE
 * and not deleted (HOS-3169). Every other row answers NOT_FOUND (404), never
 * FORBIDDEN (403): a 403 would confirm the id exists (error contract). A
 * soft-deleted row that was PUBLIC answers GONE (410) instead, so crawlers drop
 * the URL (HOS-117 T-022). Actors with a destination view permission
 * ({@link canViewHiddenDestinations}) read every row.
 *
 * This checks the row only. Whether its ANCESTORS are public needs a query and
 * is checked by `DestinationService` on top of this.
 *
 * @param actor The actor performing the action.
 * @param entity The destination entity to be viewed.
 * @throws {ServiceError} NOT_FOUND / GONE when the actor may not see the row.
 */
export function checkCanViewDestination(actor: Actor, entity: Destination): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');

    // Soft-deleted destinations existed but are permanently gone. The base
    // model's findOneWithRelations does not filter deleted_at IS NULL, so this
    // check enforces it here to prevent ghost rows from leaking on public
    // reads. Only destinations that were PUBLIC (indexable) surface as GONE
    // (410) so crawlers/LLM fetchers deindex the URL fast; deleted
    // PRIVATE/RESTRICTED content that was never public returns NOT_FOUND (404,
    // uniform) to preserve the anti-enumeration contract (SPEC-092 T-087).
    // Staff with DESTINATION_VIEW_ALL are exempt: destinations have no
    // separate admin-view bypass, so admin/getById relies on this same check
    // to manage deleted rows. HOS-117 T-022.
    if (
        entity.deletedAt !== null &&
        entity.deletedAt !== undefined &&
        !hasPermission(actor, PermissionEnum.DESTINATION_VIEW_ALL)
    ) {
        if (entity.visibility === VisibilityEnum.PUBLIC) {
            throw new ServiceError(ServiceErrorCode.GONE, 'Destination is gone');
        }
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
    }

    // Staff read every state. DESTINATION_VIEW_ALL is accepted together with
    // VIEW_PRIVATE/VIEW_DRAFT so the soft-deleted exemption above is
    // self-sufficient (matches the isStaff pattern in venue/experience `_canView`).
    if (canViewHiddenDestinations(actor)) return;

    // Public read floor (HOS-374 §7.6.1, HOS-3169): the platform half
    // (moderation + lifecycle, `isContentStateApproved`) and the author half
    // (visibility). Either one failing is indistinguishable from a missing row.
    if (!isContentStateApproved(entity) || entity.visibility !== VisibilityEnum.PUBLIC) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Destination not found');
    }
}

/**
 * Checks if an actor has permission to list destinations.
 * Currently, any actor can attempt to list destinations.
 * @param actor The actor performing the action.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanListDestinations(actor: Actor): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    // Listing is allowed for any actor; results are filtered elsewhere.
    return;
}

/**
 * Checks if an actor has permission to search destinations.
 * @param actor The actor performing the action.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanSearchDestinations(actor: Actor): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    // Searching is allowed for any actor; results are filtered elsewhere.
    return;
}

/**
 * Checks if an actor has permission to count destinations.
 * @param actor The actor performing the action.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanCountDestinations(actor: Actor): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    // Counting is allowed for any actor; results are filtered elsewhere.
    return;
}

/**
 * Checks if an actor has permission to create a destination.
 * Requires the DESTINATION_CREATE permission.
 * @param actor The actor performing the action.
 * @param _data The data for the destination to be created (unused in this check).
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanCreateDestination(actor: Actor, _data: unknown): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    if (!hasPermission(actor, PermissionEnum.DESTINATION_CREATE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Permission denied to create destination'
        );
    }
}

/**
 * Checks if an actor has permission to update a destination.
 * Requires DESTINATION_UPDATE permission.
 * @param actor The actor performing the action.
 * @param entity The destination entity to be updated.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanUpdateDestination(actor: Actor, _entity: Destination): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    if (!hasPermission(actor, PermissionEnum.DESTINATION_UPDATE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Permission denied to update destination'
        );
    }
}

/**
 * Checks if an actor has permission to soft-delete a destination.
 * Requires DESTINATION_DELETE permission.
 * @param actor The actor performing the action.
 * @param entity The destination entity to be soft-deleted.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanSoftDeleteDestination(actor: Actor, _entity: Destination): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    if (!hasPermission(actor, PermissionEnum.DESTINATION_DELETE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Permission denied to delete destination'
        );
    }
}

/**
 * Checks if an actor has permission to permanently delete a destination.
 * Requires DESTINATION_HARD_DELETE permission.
 * @param actor The actor performing the action.
 * @param entity The destination entity to be deleted.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanHardDeleteDestination(actor: Actor, _entity: Destination): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    if (!hasPermission(actor, PermissionEnum.DESTINATION_HARD_DELETE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Permission denied to permanently delete destination'
        );
    }
}

/**
 * Checks if an actor has permission to restore a soft-deleted destination.
 * Requires DESTINATION_RESTORE permission.
 * @param actor The actor performing the action.
 * @param entity The destination entity to be restored.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanRestoreDestination(actor: Actor, _entity: Destination): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    if (!hasPermission(actor, PermissionEnum.DESTINATION_RESTORE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'FORBIDDEN: Permission denied to restore destination'
        );
    }
}

/**
 * Checks if an actor has permission to update the visibility of a destination.
 * Requires DESTINATION_VISIBILITY_TOGGLE permission.
 * @param actor The actor performing the action.
 * @param entity The destination entity whose visibility is being updated.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanUpdateDestinationVisibility(actor: Actor, _entity: Destination): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'FORBIDDEN: no actor');
    if (!hasPermission(actor, PermissionEnum.DESTINATION_VISIBILITY_TOGGLE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to update destination visibility'
        );
    }
}

/**
 * Checks if an actor has permission to admin-list this entity type.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanAdminList(actor: Actor): void {
    if (!actor || !actor.id || !hasPermission(actor, PermissionEnum.DESTINATION_VIEW_ALL)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: DESTINATION_VIEW_ALL required for admin list'
        );
    }
}
