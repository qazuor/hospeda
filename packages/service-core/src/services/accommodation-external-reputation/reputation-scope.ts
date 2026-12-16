import type { ReputationTarget, ReputationVertical } from '@repo/schemas';
import { PermissionEnum, REPUTATION_FK, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { hasPermission } from '../../utils/permission.js';

/** Edit and inspection permissions for each parent vertical. */
export const REPUTATION_PERMISSIONS = {
    accommodation: {
        own: PermissionEnum.ACCOMMODATION_UPDATE_OWN,
        any: PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        view: PermissionEnum.ACCOMMODATION_VIEW_ALL
    },
    venue: {
        own: PermissionEnum.VENUE_EDIT_OWN,
        any: PermissionEnum.VENUE_EDIT_ALL,
        view: PermissionEnum.VENUE_VIEW_ALL
    },
    experience: {
        own: PermissionEnum.EXPERIENCE_EDIT_OWN,
        any: PermissionEnum.EXPERIENCE_EDIT_ALL,
        view: PermissionEnum.EXPERIENCE_VIEW_ALL
    }
} satisfies Record<ReputationVertical, Record<'own' | 'any' | 'view', PermissionEnum>>;

/** Translate the parent identity into the single populated foreign key. */
export function reputationScope(target: string | ReputationTarget) {
    const vertical = typeof target === 'string' ? 'accommodation' : target.vertical;
    const listingId = typeof target === 'string' ? target : target.listingId;
    return {
        vertical,
        listingId,
        legacy: typeof target === 'string',
        filter: { [REPUTATION_FK[vertical]]: listingId }
    };
}

/** Match missing and foreign listing responses. */
export function reputationParentNotFound({ vertical, listingId }: ReputationTarget) {
    const label = vertical.charAt(0).toUpperCase() + vertical.slice(1);
    return new ServiceError(ServiceErrorCode.NOT_FOUND, `${label} not found: ${listingId}`);
}

/** Authorize a write after the parent has been loaded. */
export function assertReputationEdit(
    actor: Actor,
    target: ReputationTarget & { readonly legacy?: boolean },
    ownerId: string
) {
    const { own, any: editAny } = REPUTATION_PERMISSIONS[target.vertical];
    if (hasPermission(actor, editAny)) return;
    if (actor.id !== ownerId && !target.legacy) throw reputationParentNotFound(target);
    if (actor.id !== ownerId || !hasPermission(actor, own)) {
        if (target.legacy) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: ACCOMMODATION_UPDATE_OWN or ACCOMMODATION_UPDATE_ANY required, and actor must own the accommodation'
            );
        }
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to edit external reputation'
        );
    }
}
