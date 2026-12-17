/**
 * AccommodationExternalListingService (SPEC-237 T-007)
 *
 * Owner CRUD for external listing configuration rows.
 *
 * Each accommodation can have at most one listing per platform
 * (unique (accommodationId, platform) in the DB). The service:
 * - Validates ownership via {@link PermissionEnum.ACCOMMODATION_UPDATE_OWN}.
 * - Validates the actor owns the accommodation before any mutation.
 * - Maps a Postgres unique-violation (`23505`) on `add` to a typed
 *   `VALIDATION_ERROR` with reason `DUPLICATE_PLATFORM`, using the canonical
 *   {@link extractPostgresErrorCause} helper to walk the wrapped error chain.
 * - Logs unexpected failures server-side and returns a generic
 *   `INTERNAL_ERROR` (never the raw SQL or driver message).
 * - Exposes `setMasterToggle` to flip `accommodations.showExternalReputation`.
 *
 * This service deliberately does NOT extend {@link BaseCrudService}.  It is
 * a thin, stateless helper that owns no lifecycle pipeline — the same style
 * used by the billing and weather services.
 *
 * @module services/accommodation-external-reputation/accommodation-external-listing.service
 */

import type {
    AccommodationExternalListingModel,
    AccommodationModel,
    DrizzleClient
} from '@repo/db';
import { ExternalReputationParentModel } from '@repo/db';
import type {
    AccommodationExternalListing,
    CreateAccommodationExternalListingInput,
    ReputationTarget,
    UpdateAccommodationExternalListingInput
} from '@repo/schemas';
import {
    CreateAccommodationExternalListingSchema,
    PermissionEnum,
    REPUTATION_FK,
    REPUTATION_PLATFORMS,
    ServiceErrorCode,
    UpdateAccommodationExternalListingSchema
} from '@repo/schemas';
import { z } from 'zod';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { logError } from '../../utils/logging.js';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause.js';
import {
    assertReputationEdit,
    reputationParentNotFound,
    reputationScope
} from './reputation-scope.js';

// ---------------------------------------------------------------------------
// Internal helpers
// ---------------------------------------------------------------------------

/**
 * Checks that the given actor holds `ACCOMMODATION_UPDATE_OWN` or
 * `ACCOMMODATION_UPDATE_ANY`, and — when only `_OWN` is present — that the
 * accommodation's `ownerId` matches the actor id.
 *
 * @throws {ServiceError} FORBIDDEN if the permission check fails.
 */

/**
 * Returns the `ownerId` of the accommodation, throwing NOT_FOUND when it does
 * not exist or has been soft-deleted.
 */
async function resolveAccommodationOwnerId(
    accommodationModel: AccommodationModel | ExternalReputationParentModel,
    target: ReputationTarget,
    tx?: DrizzleClient
): Promise<string> {
    const accommodation = await accommodationModel.findById(target.listingId, tx);
    if (!accommodation || accommodation.deletedAt !== null) {
        throw reputationParentNotFound(target);
    }
    return accommodation.ownerId;
}

// ---------------------------------------------------------------------------
// Service class
// ---------------------------------------------------------------------------

/**
 * Service for managing accommodation external listing configuration rows
 * (SPEC-237).
 *
 * Owner operations (`add`, `update`, `remove`, `setMasterToggle`) require
 * {@link PermissionEnum.ACCOMMODATION_UPDATE_OWN} and that the actor owns the
 * target accommodation, OR {@link PermissionEnum.ACCOMMODATION_UPDATE_ANY}
 * (admin override).
 *
 * @example
 * ```ts
 * const svc = new AccommodationExternalListingService(ctx, listingModel, accommodationModel);
 * const result = await svc.add(actor, {
 *   accommodationId: 'uuid',
 *   platform: ExternalPlatformEnum.GOOGLE,
 *   url: 'https://maps.google.com/...',
 *   showLink: true,
 *   showReviews: false,
 * });
 * ```
 */
export class AccommodationExternalListingService {
    private readonly listingModel: AccommodationExternalListingModel;
    private readonly accommodationModel: AccommodationModel;

    constructor(
        _ctx: ServiceConfig,
        listingModel: AccommodationExternalListingModel,
        accommodationModel: AccommodationModel
    ) {
        this.listingModel = listingModel;
        this.accommodationModel = accommodationModel;
    }

    // -------------------------------------------------------------------------
    // add
    // -------------------------------------------------------------------------

    /**
     * Registers a new external listing link for the given accommodation.
     *
     * Each accommodation may have at most one listing per platform. A duplicate
     * (accommodationId, platform) pair is rejected as a `VALIDATION_ERROR` with
     * reason `DUPLICATE_PLATFORM`.
     *
     * @param actor - The actor performing the operation.
     * @param data - Create input (accommodationId, platform, url, showLink, showReviews).
     * @param ctx - Optional service context (transaction).
     * @returns The newly created listing row on success; a typed error on failure.
     */
    async add(
        actor: Actor,
        data:
            | CreateAccommodationExternalListingInput
            | (ReputationTarget & Omit<CreateAccommodationExternalListingInput, 'accommodationId'>),
        ctx?: ServiceContext
    ): Promise<ServiceOutput<AccommodationExternalListing>> {
        const target = 'vertical' in data ? data : (data.accommodationId ?? '');
        const scope = reputationScope(target);
        const parsed = CreateAccommodationExternalListingSchema.safeParse({
            ...data,
            accommodationId: scope.listingId
        });
        if (!parsed.success) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: `Validation failed: ${parsed.error.message}`
                }
            };
        }

        if (!REPUTATION_PLATFORMS[scope.vertical].includes(parsed.data.platform)) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'Platform is not available for this vertical'
                }
            };
        }
        try {
            const ownerId = await resolveAccommodationOwnerId(
                typeof target === 'string'
                    ? this.accommodationModel
                    : new ExternalReputationParentModel(scope.vertical),
                scope,
                ctx?.tx
            );
            assertReputationEdit(actor, scope, ownerId);

            const row = await this.listingModel.create(
                {
                    ...parsed.data,
                    accommodationId: null,
                    ...scope.filter,
                    verified: false,
                    createdById: actor.id,
                    // TYPE-WORKAROUND: BaseModel.create inferred type omits the audit fields.
                    updatedById: actor.id
                } as unknown as Partial<AccommodationExternalListing>,
                ctx?.tx
            );

            if (!row) {
                return {
                    error: {
                        code: ServiceErrorCode.INTERNAL_ERROR,
                        message: 'Failed to create external listing'
                    }
                };
            }

            return { data: row };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message, details: err.details } };
            }

            // Map a DB unique-constraint violation to a typed VALIDATION_ERROR.
            // Drizzle wraps the driver error, so the SQLSTATE must be read from
            // the cause chain — never from the message text.
            if (extractPostgresErrorCause(err)?.code === '23505') {
                return {
                    error: {
                        code: ServiceErrorCode.VALIDATION_ERROR,
                        message: `A listing for platform ${parsed.data.platform} already exists for this accommodation`,
                        details: { reason: 'DUPLICATE_PLATFORM' }
                    }
                };
            }

            // Unexpected failure: log the full error server-side and return a
            // generic message with no SQL, params, or raw driver text.
            logError(
                'accommodationExternalListing.add',
                err instanceof Error ? err : new Error(String(err)),
                parsed.data,
                actor
            );
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Could not save the external listing. Please try again later.'
                }
            };
        }
    }

    // -------------------------------------------------------------------------
    // update
    // -------------------------------------------------------------------------

    /**
     * Updates an existing external listing configuration.
     *
     * Platform is immutable after creation — callers that need to change the
     * platform must `remove` the existing listing and `add` a new one.
     *
     * @param actor - The actor performing the operation.
     * @param id - The listing row UUID.
     * @param data - Partial update (url, showLink, showReviews, externalId).
     * @param ctx - Optional service context (transaction).
     * @returns The updated listing row on success; a typed error on failure.
     */
    async update(
        actor: Actor,
        id: string,
        data: UpdateAccommodationExternalListingInput,
        ctx?: ServiceContext,
        target?: ReputationTarget
    ): Promise<ServiceOutput<AccommodationExternalListing>> {
        const parsed = UpdateAccommodationExternalListingSchema.safeParse(data);
        if (!parsed.success) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: `Validation failed: ${parsed.error.message}`
                }
            };
        }

        try {
            const listing = await this.listingModel.findById(id, ctx?.tx);
            const parentId = listing?.[REPUTATION_FK[target?.vertical ?? 'accommodation']];
            if (
                !listing ||
                listing.deletedAt !== null ||
                !parentId ||
                (target && parentId !== target.listingId)
            ) {
                return {
                    error: {
                        code: ServiceErrorCode.NOT_FOUND,
                        message: `External listing not found: ${id}`
                    }
                };
            }

            const scope = reputationScope(target ?? parentId);
            const ownerId = await resolveAccommodationOwnerId(
                target
                    ? new ExternalReputationParentModel(scope.vertical)
                    : this.accommodationModel,
                scope,
                ctx?.tx
            );
            assertReputationEdit(actor, scope, ownerId);

            const updated = await this.listingModel.update(
                { id },
                // TYPE-WORKAROUND: BaseModel.update's inferred update-input type omits the
                // audit field `updatedById`, so the merged payload needs a cast.
                {
                    ...parsed.data,
                    updatedById: actor.id
                } as unknown as Partial<AccommodationExternalListing>,
                ctx?.tx
            );

            if (!updated) {
                return {
                    error: {
                        code: ServiceErrorCode.NOT_FOUND,
                        message: `External listing not found after update: ${id}`
                    }
                };
            }

            return { data: updated };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message, details: err.details } };
            }

            logError(
                'accommodationExternalListing.update',
                err instanceof Error ? err : new Error(String(err)),
                { id, data: parsed.data },
                actor
            );
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Could not update the external listing. Please try again later.'
                }
            };
        }
    }

    // -------------------------------------------------------------------------
    // remove
    // -------------------------------------------------------------------------

    /**
     * Soft-deletes an external listing configuration.
     *
     * The corresponding reputation cache row is NOT deleted by this call — the
     * background fetcher and the public display query both check `listing.showLink
     * | listing.showReviews`, so soft-deleted listings are naturally excluded from
     * public reads and future fetch runs.
     *
     * @param actor - The actor performing the operation.
     * @param id - The listing row UUID.
     * @param ctx - Optional service context (transaction).
     * @returns `{ data: true }` on success; a typed error on failure.
     */
    async remove(
        actor: Actor,
        id: string,
        ctx?: ServiceContext,
        target?: ReputationTarget
    ): Promise<ServiceOutput<boolean>> {
        try {
            const listing = await this.listingModel.findById(id, ctx?.tx);
            const parentId = listing?.[REPUTATION_FK[target?.vertical ?? 'accommodation']];
            if (
                !listing ||
                listing.deletedAt !== null ||
                !parentId ||
                (target && parentId !== target.listingId)
            ) {
                return {
                    error: {
                        code: ServiceErrorCode.NOT_FOUND,
                        message: `External listing not found: ${id}`
                    }
                };
            }

            const scope = reputationScope(target ?? parentId);
            const ownerId = await resolveAccommodationOwnerId(
                target
                    ? new ExternalReputationParentModel(scope.vertical)
                    : this.accommodationModel,
                scope,
                ctx?.tx
            );
            assertReputationEdit(actor, scope, ownerId);

            await this.listingModel.softDelete({ id }, actor.id, ctx?.tx);

            return { data: true };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message, details: err.details } };
            }

            logError(
                'accommodationExternalListing.remove',
                err instanceof Error ? err : new Error(String(err)),
                { id },
                actor
            );
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Could not remove the external listing. Please try again later.'
                }
            };
        }
    }

    // -------------------------------------------------------------------------
    // setMasterToggle
    // -------------------------------------------------------------------------

    /**
     * Flips the `accommodations.showExternalReputation` master toggle for the
     * given accommodation.
     *
     * When `false`, the public detail page hides all external reputation blocks
     * regardless of individual listing `showLink` / `showReviews` flags.
     *
     * @param actor - The actor performing the operation.
     * @param accommodationId - UUID of the accommodation.
     * @param value - The new value for `showExternalReputation`.
     * @param ctx - Optional service context (transaction).
     * @returns `{ data: true }` on success; a typed error on failure.
     */
    async setMasterToggle(
        actor: Actor,
        target: string | ReputationTarget,
        value: boolean,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<boolean>> {
        const idSchema = z.string().uuid();
        const scope = reputationScope(target);
        const accommodationId = scope.listingId;
        const parentModel =
            typeof target === 'string'
                ? this.accommodationModel
                : new ExternalReputationParentModel(scope.vertical);
        const parsed = idSchema.safeParse(accommodationId);
        if (!parsed.success) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: `Invalid accommodationId: ${parsed.error.message}`
                }
            };
        }

        try {
            const ownerId = await resolveAccommodationOwnerId(parentModel, scope, ctx?.tx);
            assertReputationEdit(actor, scope, ownerId);

            // TYPE-WORKAROUND: the additive `showExternalReputation` /
            // `externalReputationToggleDecidedAt` columns and the audit field
            // `updatedById` are not surfaced by the accommodation model's inferred
            // update-input type, so the master-toggle payload needs a cast.
            //
            // Every manual toggle records the owner's decision. That timestamp is
            // what permanently disables the one-time automatic enable, so it must
            // be written for BOTH `true` and `false`.
            await parentModel.update(
                { id: accommodationId },
                {
                    showExternalReputation: value,
                    externalReputationToggleDecidedAt: new Date(),
                    updatedById: actor.id
                    // TYPE-WORKAROUND: additive audit columns are absent from the entity update input type.
                },
                ctx?.tx
            );

            return { data: true };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message, details: err.details } };
            }

            logError(
                'accommodationExternalListing.setMasterToggle',
                err instanceof Error ? err : new Error(String(err)),
                { accommodationId, value },
                actor
            );
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Could not change the external listing. Please try again later.'
                }
            };
        }
    }
}
