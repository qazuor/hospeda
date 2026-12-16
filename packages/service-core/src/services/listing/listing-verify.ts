/**
 * listing-verify.ts
 *
 * The admin verification badge of a venue or experience (HOS-3048), mirroring
 * `AccommodationService.verifyAccommodation` (SPEC-291).
 *
 * Extracted from `BaseListingService` so that class stays inside the file-size limit;
 * the service keeps a one-line public method that delegates here.
 */

import type { DrizzleClient } from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import type { Actor, ServiceOutput } from '../../types';
import { ServiceError } from '../../types';
import {
    hasListingPermission,
    type VenueOrExperience,
    verticalPermission
} from './listing.permissions';

/** The slice of a listing model this operation needs; `BaseModel<TEntity>` satisfies it. */
export interface VerifiableListingModel<TEntity> {
    readonly findById: (id: string, tx?: DrizzleClient) => Promise<TEntity | null>;
    readonly update: (
        where: Record<string, unknown>,
        data: Partial<TEntity>,
        tx?: DrizzleClient
    ) => Promise<TEntity | null>;
}

/**
 * Verifies or unverifies a listing.
 *
 * Admin-only: requires the vertical's VERIFY permission, so an owner cannot self-verify.
 * `isVerified === true` stamps `isVerified`, `verifiedAt` and `verifiedById`; `false`
 * clears all three. The public page is then purged by `revalidate` (best-effort,
 * non-blocking). Whether the badge is SHOWN is a separate gate: the owner's
 * `has_verification_badge` entitlement.
 *
 * @param args.actor - The actor performing the action.
 * @param args.listingId - UUID of the listing.
 * @param args.isVerified - `true` to verify, `false` to unverify.
 * @param args.vertical - The listing vertical (selects the VERIFY permission).
 * @param args.entityName - Entity name used in messages.
 * @param args.model - The listing model.
 * @param args.revalidate - Purges the public footprint of the updated listing.
 * @param args.tx - Optional transaction client.
 * @returns The updated listing, or a typed error (FORBIDDEN, NOT_FOUND, INTERNAL_ERROR).
 */
export async function verifyListingBadge<TEntity>(args: {
    readonly actor: Actor;
    readonly listingId: string;
    readonly isVerified: boolean;
    readonly vertical: VenueOrExperience;
    readonly entityName: string;
    readonly model: VerifiableListingModel<TEntity>;
    readonly revalidate: (entity: TEntity) => Promise<void>;
    readonly tx?: DrizzleClient;
}): Promise<ServiceOutput<TEntity>> {
    const { actor, listingId, isVerified, vertical, entityName, model, tx } = args;
    try {
        if (!hasListingPermission(actor, 'verify', vertical)) {
            return {
                error: new ServiceError(
                    ServiceErrorCode.FORBIDDEN,
                    `Permission denied: ${verticalPermission(vertical, 'verify')} required to verify a ${entityName}`
                )
            };
        }

        const existing = await model.findById(listingId, tx);
        if (!existing) {
            return {
                error: new ServiceError(
                    ServiceErrorCode.NOT_FOUND,
                    `${entityName} ${listingId} not found`
                )
            };
        }

        const verificationPatch = isVerified
            ? { isVerified: true, verifiedAt: new Date(), verifiedById: actor.id }
            : { isVerified: false, verifiedAt: null, verifiedById: null };

        const updated = await model.update(
            { id: listingId },
            // TYPE-WORKAROUND: the verification columns exist on every listing table but are
            // not provable members of the generic `TEntity`; the partial update is structurally safe.
            { ...verificationPatch, updatedById: actor.id } as unknown as Partial<TEntity>,
            tx
        );
        if (!updated) {
            return {
                error: new ServiceError(
                    ServiceErrorCode.INTERNAL_ERROR,
                    `Failed to update ${entityName} verification status`
                )
            };
        }

        await args.revalidate(updated);
        return { data: updated };
    } catch (err) {
        return {
            error: new ServiceError(
                ServiceErrorCode.INTERNAL_ERROR,
                `Failed to verify ${entityName} ${listingId}: ${err instanceof Error ? err.message : String(err)}`,
                err
            )
        };
    }
}
