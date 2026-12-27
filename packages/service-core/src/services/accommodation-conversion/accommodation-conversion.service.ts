/**
 * The conversion of listings into a complex or hotel (HOS-55, U13.5).
 *
 * This leaf owns the base of a conversion: it is requested, prepared, sent,
 * accepted, declined and cancelled. The plan content, the preview and the
 * actual `apply` (moving data across listings) belong to later work-units, so
 * `APPLY` exists only as a transition in the state machine.
 *
 * Every write runs in one transaction; the listing rows are read in the same
 * transaction so the validations and the inserts cannot drift. The feature flag
 * is consulted only when a conversion is created (a live conversion keeps going
 * once it is off).
 *
 * @module services/accommodation-conversion
 */

import {
    type AccommodationConversionModel,
    accommodationConversionModel,
    accommodations,
    type DrizzleClient,
    inArray,
    type SelectAccommodationConversion,
    withTransaction
} from '@repo/db';
import {
    type AccommodationFamily,
    PublicationStatusEnum,
    RequestConversionInputSchema,
    SaveConversionPlanInputSchema,
    ServiceErrorCode
} from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause';
import {
    canUseAccommodationFamilies,
    type FlagEvaluator
} from '../accommodation-unit/accommodation-families-flag';
import { FeatureFlagService } from '../feature-flags/feature-flags.service';
import {
    CONVERSION_TRANSITIONS,
    type ConversionTransitionAction,
    canApplyConversionTransition,
    conversionTransitionRefusal
} from './transitions';

/** The columns the source validation needs from each listing. */
interface ListingSource {
    readonly id: string;
    readonly ownerId: string;
    readonly family: AccommodationFamily;
    readonly publicationStatus: string;
    readonly deletedAt: Date | null;
}

/** Result of {@link AccommodationConversionService.requestConversion}. */
export interface RequestConversionResult {
    readonly conversion: SelectAccommodationConversion;
    /** `true` when the request returned an already-open conversion instead of creating one. */
    readonly alreadyExisted: boolean;
}

/** Collaborators of {@link AccommodationConversionService}; every one is replaceable in tests. */
export interface AccommodationConversionServiceDeps {
    readonly model?: AccommodationConversionModel;
    /** The feature-flag evaluator. Defaults to the real {@link FeatureFlagService}. */
    readonly flags?: FlagEvaluator;
    /** The clock. Defaults to `new Date()`. */
    readonly now?: () => Date;
}

/**
 * Reads the columns of the requested listings in one query.
 *
 * @param db - The transaction client.
 * @param ids - The listing ids (deduplicated by the caller).
 */
async function readListings(db: DrizzleClient, ids: readonly string[]): Promise<ListingSource[]> {
    if (ids.length === 0) return [];
    return db
        .select({
            id: accommodations.id,
            ownerId: accommodations.ownerId,
            family: accommodations.family,
            publicationStatus: accommodations.publicationStatus,
            deletedAt: accommodations.deletedAt
        })
        .from(accommodations)
        .where(inArray(accommodations.id, [...ids]));
}

/**
 * Service of `accommodation_conversion`.
 */
export class AccommodationConversionService {
    private readonly model: AccommodationConversionModel;
    private readonly flags: FlagEvaluator;
    private readonly now: () => Date;

    constructor(deps: AccommodationConversionServiceDeps = {}) {
        this.model = deps.model ?? accommodationConversionModel;
        this.flags = deps.flags ?? new FeatureFlagService();
        this.now = deps.now ?? (() => new Date());
    }

    /**
     * Asks for a conversion: `CONVERT` turns one listing into a complex or
     * hotel, `MERGE` joins two to fifty listings into the target. The target
     * also gets a source row so the "one open procedure per listing" rule covers
     * every participant.
     *
     * A repeated request returns the still-open conversion with
     * `alreadyExisted: true`; two simultaneous requests race on the unique
     * index and the loser reads the winner's row back.
     *
     * @param actor - The owner, or a staff member with `ACCOMMODATION_CONVERT`.
     * @param input - The request.
     * @param tx - Optional transaction client.
     */
    async requestConversion(
        { actor, input }: { actor: Actor; input: unknown },
        tx?: DrizzleClient
    ): Promise<RequestConversionResult> {
        const value = RequestConversionInputSchema.parse(input);

        if (!(await canUseAccommodationFamilies({ userId: actor.id }, this.flags))) {
            throw new ServiceError(
                ServiceErrorCode.FAMILY_NOT_AVAILABLE,
                'The multi-unit accommodation feature is off for this account',
                undefined,
                'FAMILY_NOT_AVAILABLE'
            );
        }

        if (value.kind === 'CONVERT' && value.sourceIds.length !== 0) {
            throw this.invalidSources('SOURCE_COUNT');
        }
        if (value.kind === 'MERGE' && (value.sourceIds.length < 1 || value.sourceIds.length > 49)) {
            throw this.invalidSources('SOURCE_COUNT');
        }

        const allIds = Array.from(new Set([value.targetId, ...value.sourceIds]));

        try {
            return await withTransaction(async (txClient) => {
                const listings = await readListings(txClient, allIds);
                const byId = new Map(listings.map((listing) => [listing.id, listing]));

                const target = byId.get(value.targetId);
                if (!target) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
                }
                // The owner path: the actor is converting their own listing, so a
                // foreign listing is a 404 (never confirm it exists).
                const ownerRequest = actor.id === target.ownerId;

                for (const sourceId of value.sourceIds) {
                    const listing = byId.get(sourceId);
                    if (!listing) {
                        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
                    }
                    if (listing.ownerId !== target.ownerId) {
                        if (ownerRequest) {
                            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
                        }
                        throw this.invalidSources('MIXED_OWNERS');
                    }
                    this.assertConvertibleState(listing);
                    if (listing.family !== 'SINGLE') {
                        throw this.invalidSources('NOT_SINGLE');
                    }
                }
                this.assertConvertibleState(target);

                const existing = await this.model.findOpenByTarget(value.targetId, txClient);
                if (existing) {
                    return { conversion: existing, alreadyExisted: true };
                }

                const openOrigins = await this.model.findOpenSourcesByAccommodationIds(
                    value.sourceIds,
                    txClient
                );
                if (openOrigins.length > 0) {
                    throw this.invalidSources('ALREADY_IN_CONVERSION');
                }

                const conversion = await this.model.create(
                    {
                        kind: value.kind,
                        status: ownerRequest ? 'REQUESTED' : 'PREPARED',
                        ownerId: target.ownerId,
                        targetAccommodationId: value.targetId,
                        targetFamily: value.targetFamily,
                        note: value.note ?? null,
                        createdById: actor.id,
                        updatedById: actor.id
                    },
                    txClient
                );

                await this.model.insertSources(
                    allIds.map((id) => ({ conversionId: conversion.id, accommodationId: id })),
                    txClient
                );

                return { conversion, alreadyExisted: false };
            }, tx);
        } catch (error) {
            if (extractPostgresErrorCause(error)?.code === '23505') {
                const existing = await this.model.findOpenByTarget(value.targetId, tx);
                if (existing) {
                    return { conversion: existing, alreadyExisted: true };
                }
            }
            throw error;
        }
    }

    /**
     * Saves the plan, moving to `PREPARED` from any open status. Saving over a
     * `SENT` or `ACCEPTED` conversion clears the owner's acceptance; `updatedById`
     * records who prepared it.
     *
     * @param actor - The preparing admin.
     * @param conversionId - The conversion.
     * @param input - The plan and its hash (the hash is computed by the preview).
     * @param tx - Optional transaction client.
     */
    async savePlan(
        { actor, conversionId, input }: { actor: Actor; conversionId: string; input: unknown },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        const value = SaveConversionPlanInputSchema.parse(input);
        return this.applyTransition(
            {
                action: 'SAVE_PLAN',
                conversionId,
                actor,
                patch: {
                    plan: value.plan,
                    planHash: value.planHash ?? null,
                    acceptedAt: null,
                    acceptedById: null
                }
            },
            tx
        );
    }

    /**
     * Sends the prepared conversion to the owner.
     */
    async send(
        { actor, conversionId }: { actor: Actor; conversionId: string },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        return this.applyTransition({ action: 'SEND', conversionId, actor }, tx);
    }

    /**
     * Records the owner's acceptance. The `planHash` the owner saw must match
     * the stored one, or the conversion is stale.
     *
     * @param planHash - The hash the owner was shown.
     */
    async accept(
        { actor, conversionId, planHash }: { actor: Actor; conversionId: string; planHash: string },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        return withTransaction(async (txClient) => {
            const current = await this.model.findById(conversionId, txClient);
            if (!current) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Conversion not found');
            }
            if (!canApplyConversionTransition({ action: 'ACCEPT', status: current.status })) {
                throw conversionTransitionRefusal('ACCEPT', current.status);
            }
            if (current.planHash !== planHash) {
                throw new ServiceError(
                    ServiceErrorCode.CONVERSION_STALE,
                    'The plan changed since it was shown to the owner',
                    { planHash },
                    'CONVERSION_STALE'
                );
            }
            const updated = await this.model.transition(
                {
                    id: conversionId,
                    from: current.status,
                    to: 'ACCEPTED',
                    patch: {
                        updatedById: actor.id,
                        acceptedAt: this.now(),
                        acceptedById: actor.id
                    }
                },
                txClient
            );
            if (!updated) {
                throw new ServiceError(
                    ServiceErrorCode.CONVERSION_STALE,
                    'The conversion changed while it was being accepted',
                    undefined,
                    'CONVERSION_STALE'
                );
            }
            return updated;
        }, tx);
    }

    /**
     * Rejects a sent conversion, freeing the listings.
     */
    async decline(
        { actor, conversionId }: { actor: Actor; conversionId: string },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        return this.applyTransition(
            { action: 'DECLINE', conversionId, actor, closeSources: true },
            tx
        );
    }

    /**
     * Cancels an open conversion from any open status, freeing the listings.
     */
    async cancel(
        { actor, conversionId }: { actor: Actor; conversionId: string },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        return this.applyTransition(
            { action: 'CANCEL', conversionId, actor, closeSources: true },
            tx
        );
    }

    /**
     * The shared move: reads the current status, refuses a forbidden action, and
     * changes the state with a guarded `UPDATE ... WHERE status = from` so a
     * concurrent move is detected (no rows affected). When the move ends the
     * procedure it also frees the listings, in the same transaction.
     */
    private async applyTransition(
        {
            action,
            conversionId,
            actor,
            patch,
            closeSources = false
        }: {
            action: ConversionTransitionAction;
            conversionId: string;
            actor: Actor;
            patch?: Record<string, unknown>;
            closeSources?: boolean;
        },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        return withTransaction(async (txClient) => {
            const current = await this.model.findById(conversionId, txClient);
            if (!current) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Conversion not found');
            }
            if (!canApplyConversionTransition({ action, status: current.status })) {
                throw conversionTransitionRefusal(action, current.status);
            }
            const updated = await this.model.transition(
                {
                    id: conversionId,
                    from: current.status,
                    to: CONVERSION_TRANSITIONS[action].to,
                    patch: { updatedById: actor.id, ...patch }
                },
                txClient
            );
            if (!updated) {
                throw new ServiceError(
                    ServiceErrorCode.CONVERSION_STALE,
                    'The conversion changed while it was being updated',
                    undefined,
                    'CONVERSION_STALE'
                );
            }
            if (closeSources) {
                await this.model.closeSources(conversionId, txClient);
            }
            return updated;
        }, tx);
    }

    /**
     * Refuses a listing whose state forbids the conversion.
     */
    private assertConvertibleState(listing: ListingSource): void {
        if (listing.deletedAt !== null) {
            throw this.invalidSources('DELETED');
        }
        if (listing.publicationStatus === PublicationStatusEnum.MODERATED) {
            throw this.invalidSources('MODERATED');
        }
        if (listing.publicationStatus === PublicationStatusEnum.ARCHIVED) {
            throw this.invalidSources('ARCHIVED');
        }
    }

    /**
     * The `CONVERSION_SOURCES_INVALID` refusal, carrying its stable reason.
     */
    private invalidSources(reason: string): ServiceError {
        return new ServiceError(
            ServiceErrorCode.CONVERSION_SOURCES_INVALID,
            'One or more source listings cannot be converted',
            { reason },
            'CONVERSION_SOURCES_INVALID'
        );
    }
}

/** Singleton instance of AccommodationConversionService for use across the application. */
export const accommodationConversionService = new AccommodationConversionService();
