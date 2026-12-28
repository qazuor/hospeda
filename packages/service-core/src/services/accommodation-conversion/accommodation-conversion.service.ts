/**
 * The conversion of listings into a complex or hotel (HOS-55, U13.5).
 *
 * This leaf owns the base of a conversion: it is requested, prepared, sent,
 * accepted, declined and cancelled. The plan, its hash and the preview come from
 * `conversion-planning.ts` (U13.6). The actual `apply` (moving data across listings)
 * belongs to a later work-unit, so `APPLY` exists only as a transition in the state
 * machine.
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
    type DrizzleClient,
    type SelectAccommodationConversion,
    withTransaction
} from '@repo/db';
import { type ConversionPlan, RequestConversionInputSchema, ServiceErrorCode } from '@repo/schemas';
import type { Actor } from '../../types';
import { ServiceError } from '../../types';
import { extractPostgresErrorCause } from '../../utils/postgres-error-cause';
import {
    canUseAccommodationFamilies,
    type FlagEvaluator
} from '../accommodation-unit/accommodation-families-flag';
import { FeatureFlagService } from '../feature-flags/feature-flags.service';
import {
    asRepeatedRequest,
    assertCanAct,
    conversionNotFound,
    hasConvertPermission
} from './conversion-access';
import {
    type ConversionPreviewResult,
    hashStoredPlan,
    preparePlan,
    previewConversionPlan,
    proposeConversionPlan,
    type ReadUnitLimit,
    withConversionSnapshot
} from './conversion-planning';
import { assertConvertibleState, invalidSources, readListings } from './source-validation';
import {
    CONVERSION_TRANSITIONS,
    type ConversionTransitionAction,
    canApplyConversionTransition,
    conversionTransitionRefusal
} from './transitions';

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
    /** The cap of units in the owner's plan, read by the API. Only the preview needs it. */
    readonly readUnitLimit?: ReadUnitLimit;
}

/**
 * Service of `accommodation_conversion`.
 */
export class AccommodationConversionService {
    private readonly modelOverride: AccommodationConversionModel | undefined;
    private readonly flagsOverride: FlagEvaluator | undefined;
    private flagsLazy: FlagEvaluator | undefined;
    private readonly now: () => Date;
    private readonly readUnitLimit?: ReadUnitLimit;

    constructor(deps: AccommodationConversionServiceDeps = {}) {
        this.modelOverride = deps.model;
        this.flagsOverride = deps.flags;
        this.now = deps.now ?? (() => new Date());
        this.readUnitLimit = deps.readUnitLimit;
    }

    // Collaborators resolve on use, not at construction: the singleton below is built when
    // the package is imported, and reading `@repo/db` there breaks every suite that mocks it.
    private get model(): AccommodationConversionModel {
        return this.modelOverride ?? accommodationConversionModel;
    }

    private get flags(): FlagEvaluator {
        this.flagsLazy ??= this.flagsOverride ?? new FeatureFlagService();
        return this.flagsLazy;
    }

    // Collaborators resolve on use, not at construction: the singleton below is built when
    // the package is imported, and reading `@repo/db` there breaks every suite that mocks it.
    private get model(): AccommodationConversionModel {
        return this.modelOverride ?? accommodationConversionModel;
    }

    private get flags(): FlagEvaluator {
        this.flagsLazy ??= this.flagsOverride ?? new FeatureFlagService();
        return this.flagsLazy;
    }

    /**
     * Asks for a conversion: `CONVERT` turns one listing into a complex or
     * hotel, `MERGE` joins two to fifty listings into the target. The target
     * also gets a source row so the "one open procedure per listing" rule covers
     * every participant.
     *
     * A repeated request returns the still-open conversion with
     * `alreadyExisted: true`; two simultaneous requests race on the unique
     * index and the loser reads the winner's row back. The open conversion is
     * looked up before the state of the listings is validated, so repeating a
     * request still returns it after a listing stopped being convertible. That early
     * return is only for the conversion's owner or a permission holder; an actor who
     * neither owns the target nor holds the permission gets 404.
     *
     * Swapping the target and a source is a different request, because the
     * target's web address is the one that survives: it is refused with 422
     * `CONVERSION_SOURCES_INVALID` (`ALREADY_IN_CONVERSION`).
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
            throw invalidSources('SOURCE_COUNT');
        }
        if (value.kind === 'MERGE' && (value.sourceIds.length < 1 || value.sourceIds.length > 49)) {
            throw invalidSources('SOURCE_COUNT');
        }

        const allIds = Array.from(new Set([value.targetId, ...value.sourceIds]));
        // A MERGE needs at least two distinct listings: a request that merges a
        // listing with itself collapses to one after deduplication.
        if (value.kind === 'MERGE' && allIds.length < 2) {
            throw invalidSources('SOURCE_COUNT');
        }

        return withTransaction(async (txClient) => {
            const listings = await readListings(txClient, allIds);
            const byId = new Map(listings.map((listing) => [listing.id, listing]));

            const target = byId.get(value.targetId);
            if (!target) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
            }
            // The owner path: the actor is converting their own listing, so a
            // foreign listing is a 404 (never confirm it exists). A third party
            // without the convert permission is treated the same way.
            const ownerRequest = actor.id === target.ownerId;
            if (!ownerRequest && !hasConvertPermission(actor)) {
                throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
            }

            const existing = await this.model.findOpenByTarget(value.targetId, txClient);
            // The target may have changed hands since the conversion was opened: its
            // new owner goes through the normal validation instead.
            const repeated = await asRepeatedRequest(existing, actor, allIds, txClient);
            if (repeated) {
                return { conversion: repeated, alreadyExisted: true };
            }

            // `CONVERT` turns a common listing into a multi-unit one; a target
            // that is already a complex or hotel is only valid inside a `MERGE`.
            if (value.kind === 'CONVERT' && target.family !== 'SINGLE') {
                throw invalidSources('NOT_SINGLE');
            }

            for (const sourceId of value.sourceIds) {
                const listing = byId.get(sourceId);
                if (!listing) {
                    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
                }
                if (listing.ownerId !== target.ownerId) {
                    if (ownerRequest) {
                        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Listing not found');
                    }
                    throw invalidSources('MIXED_OWNERS');
                }
                assertConvertibleState(listing);
                if (listing.family !== 'SINGLE') {
                    throw invalidSources('NOT_SINGLE');
                }
            }
            assertConvertibleState(target);

            if (existing) {
                throw invalidSources('ALREADY_IN_CONVERSION');
            }

            // The target is a participant too, so it is probed alongside the
            // origins against the "one open conversion per listing" rule.
            const openSources = await this.model.findOpenSourcesByAccommodationIds(
                allIds,
                txClient
            );
            if (openSources.length > 0) {
                throw invalidSources('ALREADY_IN_CONVERSION');
            }

            // The create and the source rows run in a savepoint: when a concurrent
            // request wins the unique index, only the savepoint aborts and the open
            // conversion can still be read back inside the outer transaction.
            try {
                return await txClient.transaction(async (savepoint) => {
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
                        savepoint
                    );

                    await this.model.insertSources(
                        allIds.map((id) => ({
                            conversionId: conversion.id,
                            accommodationId: id
                        })),
                        savepoint
                    );

                    return { conversion, alreadyExisted: false };
                });
            } catch (error) {
                if (extractPostgresErrorCause(error)?.code === '23505') {
                    const winner = await this.model.findOpenByTarget(value.targetId, txClient);
                    const repeated = await asRepeatedRequest(winner, actor, allIds, txClient);
                    if (repeated) {
                        return { conversion: repeated, alreadyExisted: true };
                    }
                    // A listing is in another open conversion, or in one that is not the actor's.
                    throw invalidSources('ALREADY_IN_CONVERSION');
                }
                throw error;
            }
        }, tx);
    }

    /**
     * Builds the plan the admin starts from. Nothing is stored.
     *
     * @param actor - Must carry `ACCOMMODATION_CONVERT`.
     * @param conversionId - An open conversion.
     * @param tx - Optional transaction client.
     */
    async propose(
        input: { actor: Actor; conversionId: string },
        tx?: DrizzleClient
    ): Promise<ConversionPlan> {
        return proposeConversionPlan(input, tx);
    }

    /**
     * Previews the saved plan or, for staff, the one in `plan`. Nothing is stored.
     *
     * @param actor - The owner once it was sent, or staff with `ACCOMMODATION_CONVERT`.
     * @param conversionId - An open conversion.
     * @param plan - A plan that is not saved yet, staff only.
     * @param tx - Optional transaction client.
     */
    async preview(
        input: { actor: Actor; conversionId: string; plan?: unknown },
        tx?: DrizzleClient
    ): Promise<ConversionPreviewResult> {
        if (!this.readUnitLimit) throw new Error('The preview needs `readUnitLimit`');
        return previewConversionPlan({ ...input, readUnitLimit: this.readUnitLimit }, tx);
    }

    /**
     * Saves the plan, moving to `PREPARED` from any open status. Saving over a
     * `SENT` or `ACCEPTED` conversion clears the owner's acceptance; `preparedById`
     * and `preparedAt` record who prepared it, and are never overwritten by a later
     * move. The hash is computed here, over the listings as they are now.
     *
     * @param actor - The preparing admin (must carry `ACCOMMODATION_CONVERT`).
     * @param conversionId - The conversion.
     * @param input - `{ plan }`; a hash in it is refused.
     * @param tx - Optional transaction client.
     */
    async savePlan(
        { actor, conversionId, input }: { actor: Actor; conversionId: string; input: unknown },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        return this.applyTransition(
            {
                action: 'SAVE_PLAN',
                conversionId,
                actor,
                buildPatch: async (conversion, txClient) => {
                    const prepared = await preparePlan({ input, conversion, tx: txClient });
                    return {
                        ...prepared,
                        targetFamily: prepared.plan.family,
                        acceptedAt: null,
                        acceptedById: null,
                        preparedById: actor.id,
                        preparedAt: this.now()
                    };
                }
            },
            tx
        );
    }

    /**
     * Sends the prepared conversion to the owner, with the hash computed again. If
     * the listings changed so that the plan no longer fits them, it is stale.
     */
    async send(
        { actor, conversionId }: { actor: Actor; conversionId: string },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        return this.applyTransition(
            {
                action: 'SEND',
                conversionId,
                actor,
                buildPatch: async (conversion, txClient) => ({
                    planHash: await hashStoredPlan({ conversion, tx: txClient })
                })
            },
            tx
        );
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
            // Only the owner records the acceptance: a staff member cannot stand in.
            if (!current || actor.id !== current.ownerId) {
                throw conversionNotFound();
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
                    // Guard the accepted hash too: a plan saved and re-sent between
                    // the read and this UPDATE must not be accepted under the old hash.
                    expectedPlanHash: planHash,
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
     *
     * `buildPatch` runs once the actor and the status are accepted, in a snapshot:
     * there a concurrent move is a serialization failure instead of no rows.
     */
    private async applyTransition(
        {
            action,
            conversionId,
            actor,
            buildPatch,
            closeSources = false
        }: {
            action: ConversionTransitionAction;
            conversionId: string;
            actor: Actor;
            buildPatch?: (
                current: SelectAccommodationConversion,
                tx: DrizzleClient
            ) => Promise<Record<string, unknown>>;
            closeSources?: boolean;
        },
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion> {
        const changedMeanwhile = () =>
            new ServiceError(
                ServiceErrorCode.CONVERSION_STALE,
                'The conversion changed while it was being updated',
                undefined,
                'CONVERSION_STALE'
            );
        const move = async (txClient: DrizzleClient) => {
            const current = await this.model.findById(conversionId, txClient);
            if (!current) {
                throw conversionNotFound();
            }
            assertCanAct(action, actor, current);
            if (!canApplyConversionTransition({ action, status: current.status })) {
                throw conversionTransitionRefusal(action, current.status);
            }
            const updated = await this.model.transition(
                {
                    id: conversionId,
                    from: current.status,
                    to: CONVERSION_TRANSITIONS[action].to,
                    patch: { updatedById: actor.id, ...(await buildPatch?.(current, txClient)) }
                },
                txClient
            );
            if (!updated) {
                throw changedMeanwhile();
            }
            if (closeSources) {
                await this.model.closeSources(conversionId, txClient);
            }
            return updated;
        };
        if (!buildPatch) return withTransaction(move, tx);
        try {
            return await withConversionSnapshot(move, { readOnly: false, existingTx: tx });
        } catch (error) {
            if (extractPostgresErrorCause(error)?.code === '40001') throw changedMeanwhile();
            throw error;
        }
    }
}

/** Singleton instance of AccommodationConversionService for use across the application. */
export const accommodationConversionService = new AccommodationConversionService();
