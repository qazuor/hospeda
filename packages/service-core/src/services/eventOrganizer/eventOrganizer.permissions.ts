import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';

/**
 * Checks if the actor can create an event organizer.
 * Throws ServiceError if not permitted.
 */
export function checkCanCreateEventOrganizer(actor: Actor): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: no actor');
    if (!actor.permissions?.includes(PermissionEnum.EVENT_ORGANIZER_MANAGE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to create event organizer'
        );
    }
}

/**
 * Checks if the actor can update an event organizer.
 * Throws ServiceError if not permitted.
 */
export function checkCanUpdateEventOrganizer(actor: Actor): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: no actor');
    if (!actor.permissions?.includes(PermissionEnum.EVENT_ORGANIZER_MANAGE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to update event organizer'
        );
    }
}

/**
 * Checks if the actor can delete an event organizer.
 * Throws ServiceError if not permitted.
 */
export function checkCanDeleteEventOrganizer(actor: Actor): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: no actor');
    if (!actor.permissions?.includes(PermissionEnum.EVENT_ORGANIZER_MANAGE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to delete event organizer'
        );
    }
}

/**
 * Checks if the actor can restore a deleted event organizer (HOS-3810).
 * The admin route and the list button ask for the same EVENT_ORGANIZER_RESTORE permission.
 * Throws ServiceError if not permitted.
 */
export function checkCanRestoreEventOrganizer(actor: Actor): void {
    if (!actor) throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: no actor');
    if (!actor.permissions?.includes(PermissionEnum.EVENT_ORGANIZER_RESTORE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to restore event organizer'
        );
    }
}

/**
 * Checks if an actor has permission to admin-list this entity type.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanAdminList(actor: Actor): void {
    if (!actor || !actor.id || !hasPermission(actor, PermissionEnum.EVENT_ORGANIZER_VIEW)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: EVENT_ORGANIZER_VIEW required for admin list'
        );
    }
}
