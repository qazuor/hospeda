import type { Accommodation, AccommodationCreateInput } from '@repo/schemas';
import { PermissionEnum, PublicationStatusEnum, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import {
    assertListingReadable,
    checkGenericPermission,
    entityNotFoundError,
    getOwnershipDescriptor,
    hasPermission
} from '../../utils';
import { isAction15AuthorizedFor } from '../../utils/administrative-authorization';
import { ACCOMMODATION_ENTITY_NAME } from '../entity-names';

/**
 * Checks if a given actor is the owner of a resource.
 * This is a generic helper that compares the actor's ID with the resource's `ownerId`.
 * @param actor The actor performing the action.
 * @param entity The resource to check, which must have an `ownerId` property.
 * @returns `true` if the actor is the owner, `false` otherwise.
 */
const isOwner = (actor: Actor, entity: { ownerId?: string | null }) => {
    return entity.ownerId === actor.id;
};

/**
 * Checks if an actor has permission to create an accommodation.
 * Requires the `ACCOMMODATION_CREATE` permission, or — inside a scope where a
 * route's listing-access chain authorized action 15 for the owner named in
 * `data.ownerId` — action 15's own permission (ACC:15, HOS-1493, H12). The
 * permission alone never opens the create: the explicit authorization does.
 * Ownership checks (`ownerId` matching `actor.id`) are assumed to be handled separately.
 * @param actor The actor performing the action.
 * @param data The data for the accommodation to be created (its `ownerId` decides action 15).
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanCreate(actor: Actor, data: AccommodationCreateInput): void {
    if (isAction15AuthorizedFor({ actor, ownerId: data.ownerId })) {
        return;
    }
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_CREATE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to create accommodation'
        );
    }
}

/**
 * Checks if an actor has permission to update an accommodation.
 * Requires `ACCOMMODATION_UPDATE_ANY` or `ACCOMMODATION_UPDATE_OWN`.
 * If `_OWN` is used, it verifies that the actor is the owner of the accommodation.
 * Action 15 never passes here: see {@link checkAction15CanUpdate}, which only
 * the content-write hook `_canUpdate` consults (never the visibility hook).
 *
 * The owner-pause edit lock that read the per-listing suspension flag was
 * retired with that column (V6.9b, HOS-1641): suspension lives in the owner's
 * coverage and in the listing-access chain of V5, not in a per-listing flag.
 *
 * @param actor The actor performing the action.
 * @param entity The accommodation entity to be updated.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanUpdate(actor: Actor, entity: Pick<Accommodation, 'ownerId'>): void {
    checkGenericPermission(
        actor,
        PermissionEnum.ACCOMMODATION_UPDATE_ANY,
        PermissionEnum.ACCOMMODATION_UPDATE_OWN,
        isOwner(actor, entity),
        'Permission denied to update accommodation'
    );
}

/**
 * Whether a CONTENT write on an accommodation is authorized as action 15
 * (ACC:15, HOS-1493): only inside a scope where a route's listing-access chain
 * authorized action 15 for this accommodation's owner — the actor's permission
 * alone never opens it.
 *
 * @param actor The actor performing the action.
 * @param entity The accommodation entity to be written.
 * @returns `true` when action 15 authorizes the write; `false` to fall back to {@link checkCanUpdate}.
 */
export function checkAction15CanUpdate(
    actor: Actor,
    entity: Pick<Accommodation, 'ownerId'>
): boolean {
    return isAction15AuthorizedFor({ actor, ownerId: entity.ownerId });
}

/**
 * Checks if an actor may write the CONTENT of an accommodation: the row, its FAQ, media, IA data
 * and unit groups. An explicitly authorized action 15 passes (ACC:15, HOS-1493); otherwise it is
 * {@link checkCanUpdate}. Never use it for the visibility, which action 15 does not open.
 *
 * @param actor The actor performing the action.
 * @param entity The accommodation entity whose content is written.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanEditContent(actor: Actor, entity: Pick<Accommodation, 'ownerId'>): void {
    if (checkAction15CanUpdate(actor, entity)) return;
    checkCanUpdate(actor, entity);
}

/**
 * Checks if an actor has permission to soft-delete an accommodation.
 * Requires `ACCOMMODATION_DELETE_ANY` or `ACCOMMODATION_DELETE_OWN`.
 * If `_OWN` is used, it verifies that the actor is the owner of the accommodation.
 * @param actor The actor performing the action.
 * @param entity The accommodation entity to be soft-deleted.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanSoftDelete(actor: Actor, entity: Accommodation): void {
    checkGenericPermission(
        actor,
        PermissionEnum.ACCOMMODATION_DELETE_ANY,
        PermissionEnum.ACCOMMODATION_DELETE_OWN,
        isOwner(actor, entity),
        'Permission denied to delete accommodation'
    );
}

/**
 * Checks if an actor has permission to permanently delete an accommodation.
 * This is a sensitive operation and requires the `ACCOMMODATION_HARD_DELETE` permission.
 * There is no `_OWN` equivalent for hard-deletes.
 * @param actor The actor performing the action.
 * @param _entity The accommodation entity to be deleted (unused, for signature consistency).
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanHardDelete(actor: Actor, _entity: Accommodation): void {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_HARD_DELETE)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to permanently delete accommodation'
        );
    }
}

/**
 * Checks if an actor has permission to restore a soft-deleted accommodation.
 * Requires `ACCOMMODATION_RESTORE_ANY` or `ACCOMMODATION_RESTORE_OWN`.
 * If `_OWN` is used, it verifies that the actor is the owner of the accommodation.
 * @param actor The actor performing the action.
 * @param entity The accommodation entity to be restored.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanRestore(actor: Actor, entity: Accommodation): void {
    checkGenericPermission(
        actor,
        PermissionEnum.ACCOMMODATION_RESTORE_ANY,
        PermissionEnum.ACCOMMODATION_RESTORE_OWN,
        isOwner(actor, entity),
        'Permission denied to restore accommodation'
    );
}

/**
 * Checks if an actor has permission to view an accommodation.
 * Step 4 admits owned listings and published foreign listings.
 * @param actor The actor performing the action.
 * @param entity The accommodation entity to be viewed.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanView(actor: Actor, entity: Accommodation): void {
    // Soft-deleted accommodations existed but are permanently gone. The base
    // model's findOneWithRelations does not filter deleted_at IS NULL, so we
    // enforce it here to prevent ghost rows from leaking on public reads. Only
    // entities that were PUBLISHED (indexable) surface as GONE (410) so crawlers/
    // LLM fetchers deindex the URL fast; deleted content that was never public
    // returns NOT_FOUND (404, uniform) to preserve the anti-enumeration
    // contract (SPEC-092 T-087) — its past existence is not disclosed.
    // HOS-117 T-022; `publicationStatus` replaced `visibility` in V6.9b.
    if (entity.deletedAt !== null && entity.deletedAt !== undefined) {
        if (entity.publicationStatus === PublicationStatusEnum.PUBLISHED) {
            throw new ServiceError(ServiceErrorCode.GONE, 'Accommodation is gone');
        }
        throw entityNotFoundError({ entityName: ACCOMMODATION_ENTITY_NAME });
    }

    if (hasPermission(actor, PermissionEnum.ACCOMMODATION_VIEW_ALL)) return;
    assertListingReadable({ actor, entity, entityName: ACCOMMODATION_ENTITY_NAME });
}

/**
 * Checks if an actor has permission to list accommodations.
 * Currently, any actor can attempt to list accommodations, and the results
 * will be filtered by other mechanisms (e.g., visibility, ownership).
 * This function can be extended to enforce a global listing permission if needed.
 * @param _actor The actor performing the action (currently unused).
 */
export function checkCanList(_actor: Actor): void {
    // For now, we allow anyone to attempt to list. The service will filter results.
    // If a global block is needed, it would be implemented here.
    return;
}

/**
 * Checks if the actor has permission to use admin list for accommodations.
 *
 * SPEC-169 §5.2: accepts EITHER `ACCOMMODATION_VIEW_ALL` (staff — unscoped listing) OR
 * `ACCOMMODATION_VIEW_OWN` (owner-scoped). The scoping decision (forcing `ownerId = actor.id`
 * for a VIEW_OWN-only actor) lives in the service's `_executeAdminSearch`, not here — this
 * gate only authorizes access to the admin list path. Admin access itself is verified by the
 * base class default (`super._canAdminList`).
 *
 * @param actor - The user or system performing the action.
 * @throws {ServiceError} If the actor lacks both VIEW_ALL and VIEW_OWN.
 */
export function checkCanAdminList(actor: Actor): void {
    if (
        !hasPermission(actor, PermissionEnum.ACCOMMODATION_VIEW_ALL) &&
        !hasPermission(actor, PermissionEnum.ACCOMMODATION_VIEW_OWN)
    ) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: ACCOMMODATION_VIEW_ALL or ACCOMMODATION_VIEW_OWN required for admin list'
        );
    }
}

/**
 * Checks if an actor may use the lightweight relation-selector lookup (SPEC-169 §5.5 / D4).
 *
 * The `/options` endpoint exposes only public-grade identity fields (`id`, `label`, `slug`,
 * plus `type` and `destination` for accommodation) and is therefore gated ONLY by admin-panel
 * access — NOT by `ACCOMMODATION_VIEW_ALL` / `_VIEW_OWN`. This deliberately lets an EDITOR (or
 * any admin-panel role) populate relation selectors without a broad view grant, which is the
 * whole point of the lookup tier (it stops selectors from forcing `_VIEW_ALL`).
 *
 * This is defense-in-depth that mirrors the route-level admin-access gate: the HTTP route uses
 * `createAdminRoute` with NO `requiredPermissions`, so the admin authorization middleware already
 * requires `ACCESS_PANEL_ADMIN` OR `ACCESS_API_ADMIN`. Re-checking here keeps the service safe
 * even if called outside the HTTP boundary.
 *
 * @param actor - The actor performing the lookup.
 * @throws {ServiceError} FORBIDDEN if the actor lacks admin-panel access.
 */
export function checkCanFindOptions(actor: Actor): void {
    if (
        !hasPermission(actor, PermissionEnum.ACCESS_PANEL_ADMIN) &&
        !hasPermission(actor, PermissionEnum.ACCESS_API_ADMIN)
    ) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: admin panel access required for options lookup'
        );
    }
}

/**
 * Checks if an actor has permission to verify or unverify an accommodation (SPEC-291).
 *
 * This is a sensitive admin-only operation that requires `ACCOMMODATION_VERIFY`.
 * There is no `_OWN` equivalent — the verification badge is an admin-trust signal and
 * must never be self-applied by the owner.
 *
 * @param actor The actor performing the action.
 * @throws {ServiceError} FORBIDDEN if the actor lacks `ACCOMMODATION_VERIFY`.
 */
export function checkCanVerify(actor: Actor): void {
    if (!hasPermission(actor, PermissionEnum.ACCOMMODATION_VERIFY)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied to verify accommodation'
        );
    }
}

/**
 * Checks if an actor may view the ADMIN detail of an accommodation (SPEC-169 §2.1/§5.2).
 *
 * This is intentionally NOT the generic {@link checkCanView}: that one grants access to
 * any `PUBLIC` record, which on the admin detail endpoint would leak admin-grade fields
 * of another owner's public listing to a `VIEW_OWN`-only actor. The admin detail check is
 * strictly:
 * - `ACCOMMODATION_VIEW_ALL` → staff: any record.
 * - `ACCOMMODATION_VIEW_OWN` → only the actor's own record; otherwise `NOT_FOUND`
 *   (decision D2: do not leak the existence of other owners' records, including PUBLIC ones).
 * - neither → `FORBIDDEN` (the admin route gate normally blocks this first).
 *
 * Ownership is resolved through the shared per-entity ownership descriptor (§5.6) so the
 * "who owns it" rule stays defined exactly once and cannot drift from the list-scoping path.
 *
 * @param actor The actor performing the action.
 * @param entity The accommodation being viewed.
 * @throws {ServiceError} NOT_FOUND for a non-owned record under VIEW_OWN; FORBIDDEN otherwise.
 */
export function checkCanAdminView(actor: Actor, entity: Accommodation): void {
    if (hasPermission(actor, PermissionEnum.ACCOMMODATION_VIEW_ALL)) {
        return;
    }
    if (hasPermission(actor, PermissionEnum.ACCOMMODATION_VIEW_OWN)) {
        const descriptor = getOwnershipDescriptor('accommodation');
        if (descriptor?.isOwner(actor, entity)) {
            return;
        }
        throw entityNotFoundError({ entityName: ACCOMMODATION_ENTITY_NAME });
    }
    throw new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        'Permission denied: ACCOMMODATION_VIEW_ALL or ACCOMMODATION_VIEW_OWN required for admin view'
    );
}
