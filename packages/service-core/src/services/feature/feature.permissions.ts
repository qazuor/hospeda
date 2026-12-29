import type { Feature } from '@repo/schemas';
import { PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils';

/**
 * Checks if the actor can create a feature.
 */
export const checkCanCreateFeature = (actor: Actor): void => {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_FEATURES_EDIT)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing ACCOMMODATION_FEATURES_EDIT permission'
        );
    }
};

/**
 * Checks if the actor can update a feature.
 */
export const checkCanUpdateFeature = (actor: Actor, _feature: Feature): void => {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_FEATURES_EDIT)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing ACCOMMODATION_FEATURES_EDIT permission'
        );
    }
};

/**
 * Checks if the actor can delete a feature.
 */
export const checkCanDeleteFeature = (actor: Actor, _feature: Feature): void => {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_FEATURES_EDIT)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing ACCOMMODATION_FEATURES_EDIT permission'
        );
    }
};

/**
 * Checks if the actor can restore a deleted feature (HOS-3812).
 * The admin restore route gates on FEATURE_DELETE (there is no FEATURE_RESTORE), so the
 * service asks for the very same permission.
 * Throws ServiceError(FORBIDDEN) if not allowed.
 */
export const checkCanRestoreFeature = (actor: Actor, _feature: Feature): void => {
    if (!hasPermission(actor, PermissionEnum.FEATURE_DELETE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing FEATURE_DELETE permission'
        );
    }
};

/**
 * Checks if the actor can view a feature. All users can view features (public).
 */
export const checkCanViewFeature = (_actor: Actor, _feature: Feature): void => {
    return;
};

/**
 * Checks if the actor can list features. All users can list features (public).
 */
export const checkCanListFeatures = (_actor: Actor): void => {
    return;
};

/**
 * Checks if the actor can count features. All users can count features (public).
 */
export const checkCanCountFeatures = (_actor: Actor): void => {
    return;
};

/**
 * Checks if the actor can add a feature to an accommodation.
 * Uses ACCOMMODATION_FEATURES_EDIT permission.
 */
export const checkCanAddFeatureToAccommodation = (actor: Actor): void => {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_FEATURES_EDIT)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing ACCOMMODATION_FEATURES_EDIT permission'
        );
    }
};

/**
 * Checks if the actor can remove a feature from an accommodation.
 * Uses ACCOMMODATION_FEATURES_EDIT permission.
 */
export const checkCanRemoveFeatureFromAccommodation = (actor: Actor): void => {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_FEATURES_EDIT)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing ACCOMMODATION_FEATURES_EDIT permission'
        );
    }
};

/**
 * Checks if the actor can search features. All users can search features (public).
 */
export const checkCanSearchFeatures = (_actor: Actor): void => {
    return;
};

/**
 * Checks if the actor can get features for an accommodation. Requires ACCOMMODATION_FEATURES_EDIT permission.
 */
export const checkCanGetFeaturesForAccommodation = (actor: Actor): void => {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_FEATURES_EDIT)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing ACCOMMODATION_FEATURES_EDIT permission'
        );
    }
};

/**
 * Checks if the actor can get accommodations by feature. Requires ACCOMMODATION_FEATURES_EDIT permission.
 */
export const checkCanGetAccommodationsByFeature = (actor: Actor): void => {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_FEATURES_EDIT)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Forbidden: missing ACCOMMODATION_FEATURES_EDIT permission'
        );
    }
};

/**
 * Checks if an actor has permission to admin-list this entity type.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanAdminList(actor: Actor): void {
    if (!actor || !actor.id || !hasPermission(actor, PermissionEnum.FEATURE_VIEW)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: FEATURE_VIEW required for admin list'
        );
    }
}
