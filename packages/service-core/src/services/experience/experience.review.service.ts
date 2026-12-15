/**
 * experience.review.service.ts
 *
 * Review service for experience listings (SPEC-240 T-017).
 *
 * ## Behavior
 *
 * - **Create (tourist path)**: `moderationState` defaults to `PENDING` (DB
 *   default; we enforce it explicitly in `_beforeCreate` for defense-in-depth).
 * - **Moderate (admin path)**: approve or reject a review via `moderateReview`.
 *   On every decision, the listing's denormalized `averageRating` / `reviewsCount`
 *   / `rating` fields are recomputed from all APPROVED, non-deleted reviews using
 *   `ExperienceService.recomputeRating()`.
 * - **Public list**: `_executeSearch` + `_executeCount` force-override
 *   `lifecycleState = ACTIVE` AND `moderationState = APPROVED` so that PENDING /
 *   REJECTED reviews never surface on public endpoints (mirrors SPEC-166).
 * - **UNIQUE constraint**: one review per user per listing. We check in
 *   `_beforeCreate` and return a friendly `ALREADY_EXISTS` error.
 * - **Rating recompute**: after create / moderation / delete the listing's
 *   denormalized rating is refreshed. Only APPROVED reviews count.
 *
 * @module experience.review.service
 */

import { type ExperienceReviewModel, experienceModel, experienceReviewModel } from '@repo/db';
import {
    type CountResponse,
    type ExperienceReview,
    ExperienceReviewAdminSearchSchema,
    type ExperienceReviewCreateInput,
    ExperienceReviewCreateInputSchema,
    ExperienceReviewUpdateInputSchema,
    type ExperienceSearch,
    ExperienceSearchSchema,
    LifecycleStatusEnum,
    type ListingSectionId,
    type ListingSectionState,
    ModerationStatusEnum,
    PermissionEnum,
    type PublicationStatusEnum,
    REVIEW_RULES,
    ServiceErrorCode,
    validateReviewDimensions
} from '@repo/schemas';
import {
    readListingAccessFacts,
    resolveListingSectionPresence,
    resolveResourceStep
} from '@repo/verticals';
import { BaseCrudService } from '../../base/base.crud.service';
import type {
    Actor,
    PaginatedListOutput,
    ServiceConfig,
    ServiceContext,
    ServiceOutput
} from '../../types';
import { ServiceError } from '../../types';
import { entityNotFoundError } from '../../utils/not-found';
import { hasPermission } from '../../utils/permission';
import { listingShowsReviews } from '../listing/listing-reviews-shown.js';
import { computeEffectiveReviewRating } from '../listing/review-effective-rating.js';
import { ExperienceService } from './experience.service';

// ---------------------------------------------------------------------------
// Moderation decision input type
// ---------------------------------------------------------------------------

/**
 * Input for the `moderateReview` method.
 */
export interface ExperienceReviewModerateInput {
    /** UUID of the review to moderate. */
    id: string;
    /** The moderation decision. */
    decision: ModerationStatusEnum.APPROVED | ModerationStatusEnum.REJECTED;
    /** Optional free-text reason for the decision. */
    reason?: string;
}

/**
 * Per-request hook state for ExperienceReviewService lifecycle hooks.
 * Carries the parent experience id across the before/after hook pair, because the
 * after-hooks of soft delete, hard delete and restore receive only a count.
 */
interface ExperienceReviewHookState extends Record<string, unknown> {
    /** Experience id of the review being deleted or restored, for rating recompute. */
    affectedExperienceId?: string;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

/**
 * Service for managing experience reviews.
 *
 * Uses `ExperienceReview` as the entity type (inferred from Zod schema) and
 * `ExperienceReviewModel` as the DB model.  Where the Drizzle inferred type
 * diverges from the Zod type (e.g. `isVerified`, `reviewerName` absent from
 * the DB columns), explicit `unknown` casts bridge the gap — this is the same
 * pattern used by `VenueReviewService`.
 *
 * @example
 * ```ts
 * const service = new ExperienceReviewService({});
 *
 * // Tourist creates a review (goes to PENDING)
 * const result = await service.create(
 *   { experienceId: 'uuid', overallRating: 4 },
 *   actor,
 *   ctx
 * );
 *
 * // Admin approves it (recomputes listing rating)
 * await service.moderateReview(
 *   { id: 'review-uuid', decision: ModerationStatusEnum.APPROVED },
 *   adminActor,
 * );
 * ```
 */
export class ExperienceReviewService extends BaseCrudService<
    ExperienceReview,
    ExperienceReviewModel,
    typeof ExperienceReviewCreateInputSchema,
    typeof ExperienceReviewUpdateInputSchema,
    typeof ExperienceSearchSchema
> {
    static readonly ENTITY_NAME = 'experienceReview';

    protected readonly entityName = ExperienceReviewService.ENTITY_NAME;
    protected readonly model: ExperienceReviewModel;
    protected readonly createSchema = ExperienceReviewCreateInputSchema;
    protected readonly updateSchema = ExperienceReviewUpdateInputSchema;
    protected readonly searchSchema = ExperienceSearchSchema;
    // Required by the inherited `adminList` (HOS-1985).
    protected readonly adminSearchSchema = ExperienceReviewAdminSearchSchema;

    /** Injectable for unit tests. */
    private _experienceService: ExperienceService;
    private _experienceModel = experienceModel;

    constructor(config: ServiceConfig) {
        super(config, ExperienceReviewService.ENTITY_NAME);
        this.model = experienceReviewModel;
        this._experienceService = new ExperienceService(config);
    }

    // -----------------------------------------------------------------------
    // Relation defaults
    // -----------------------------------------------------------------------

    protected override getDefaultListRelations(): Record<string, boolean> {
        return { experience: true, user: true };
    }

    /**
     * Experience reviews are searched by `title` and `content`, matching the
     * convention `AccommodationReviewService` and `DestinationReviewService`
     * already follow.
     *
     * No review table has a `name` column, so the inherited `['name']`
     * default matched nothing and admin search returned every review
     * (HOS-1117).
     */
    protected override getSearchableColumns(): string[] {
        return ['title', 'content'];
    }

    // -----------------------------------------------------------------------
    // Permission hooks
    // -----------------------------------------------------------------------

    /**
     * Any authenticated user may submit a review (tourist path).
     *
     * @param actor - The actor performing the action.
     * @param _data - The create payload (unused).
     * @throws {ServiceError} FORBIDDEN when actor is not authenticated.
     */
    protected _canCreate(actor: Actor, _data: ExperienceReviewCreateInput): void {
        if (!actor?.id) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: authentication required to submit an experience review'
            );
        }
    }

    /** Review update is staff-only (`EXPERIENCE_EDIT_ALL`). */
    protected _canUpdate(actor: Actor, _entity: ExperienceReview): void {
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: EXPERIENCE_EDIT_ALL required to update an experience review'
            );
        }
    }

    /** Soft-delete: staff or the review author. */
    protected _canSoftDelete(actor: Actor, entity: ExperienceReview): void {
        const isAuthor = entity.userId === actor.id;
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_EDIT_ALL) && !isAuthor) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: cannot delete this experience review'
            );
        }
    }

    /** Hard delete is staff-only (`EXPERIENCE_EDIT_ALL`). */
    protected _canHardDelete(actor: Actor, _entity: ExperienceReview): void {
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: EXPERIENCE_EDIT_ALL required to permanently delete an experience review'
            );
        }
    }

    /** Restore is staff-only (`EXPERIENCE_EDIT_ALL`). */
    protected _canRestore(actor: Actor, _entity: ExperienceReview): void {
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: EXPERIENCE_EDIT_ALL required to restore an experience review'
            );
        }
    }

    /** Public view — any actor may view a review. */
    protected _canView(_actor: Actor, _entity: ExperienceReview): void {
        return;
    }

    /** Public list — open to any actor. */
    protected _canList(_actor: Actor): void {
        return;
    }

    /** Public search — open to any actor. */
    protected _canSearch(_actor: Actor): void {
        return;
    }

    /** Public count — open to any actor. */
    protected _canCount(_actor: Actor): void {
        return;
    }

    protected _canUpdateVisibility(actor: Actor, _entity: ExperienceReview, _v: unknown): void {
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: EXPERIENCE_EDIT_ALL required to update experience review visibility'
            );
        }
    }

    /**
     * Admin-list gate: verifies admin-panel access (base class) then checks
     * `EXPERIENCE_MODERATE_REVIEW`.
     */
    protected override async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        if (!hasPermission(actor, PermissionEnum.EXPERIENCE_MODERATE_REVIEW)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: EXPERIENCE_MODERATE_REVIEW required for experience review admin list'
            );
        }
    }

    // -----------------------------------------------------------------------
    // Lifecycle hooks
    // -----------------------------------------------------------------------

    /**
     * Pre-create: enforces one-review-per-user-per-listing and sets
     * `moderationState = PENDING` for defense-in-depth.
     *
     * @param data - Validated create input.
     * @param actor - The actor performing the action.
     * @param ctx - Service context.
     * @returns Partial patch with `moderationState: PENDING` and `userId`.
     * @throws {ServiceError} ALREADY_EXISTS when user already reviewed this listing.
     */
    protected override async _beforeCreate(
        data: ExperienceReviewCreateInput,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<Partial<ExperienceReview>> {
        const experience = await this._experienceModel.findById(data.experienceId, ctx.tx);
        if (
            !resolveResourceStep({
                actorId: actor.id,
                facts: readListingAccessFacts({ entity: experience }),
                operation: 'WRITE_ABOUT_LISTING'
            }).allowed
        ) {
            throw entityNotFoundError({ entityName: ExperienceService.ENTITY_NAME });
        }
        if (data.rating) {
            const facts = readListingAccessFacts({ entity: experience });
            const requested = REVIEW_RULES.experience.dimensions.flatMap((dimension) => {
                const bound = (dimension as { readonly boundSection?: string }).boundSection;
                return bound ? [bound] : [];
            });
            const presence = resolveListingSectionPresence({
                vertical: 'experience',
                businessLines: facts?.businessLines ?? [],
                requested
            });
            const sectionStates = new Map<
                ListingSectionId<'experience'>,
                { state: ListingSectionState }
            >(
                [...presence].map(([id, absent]) => [
                    id as ListingSectionId<'experience'>,
                    { state: absent ? 'absent' : 'available' }
                ])
            );
            const validation = validateReviewDimensions({
                vertical: 'experience',
                sectionStates,
                rating: data.rating
            });
            if (!validation.ok && validation.reason === 'DIMENSION_NOT_APPLICABLE') {
                throw new ServiceError(
                    ServiceErrorCode.VALIDATION_ERROR,
                    'Review dimension is not applicable to this listing.',
                    { field: validation.field, reason: validation.reason },
                    validation.reason
                );
            }
        }
        const existing = await this.model.findOne({
            userId: actor.id,
            experienceId: data.experienceId,
            deletedAt: null
        });
        if (existing) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'You have already submitted a review for this experience listing.'
            );
        }

        // Persist the per-review scalar rating (mean of the voted dimensions, else
        // `overallRating`); the DB `average_rating` default of 0 is otherwise never
        // overwritten on create (HOS-2083). Same computation as venue.
        const averageRating = computeEffectiveReviewRating({
            vertical: 'experience',
            input: data
        });

        // Force PENDING regardless of any caller-supplied value.
        return {
            userId: actor.id,
            moderationState: ModerationStatusEnum.PENDING,
            averageRating
        } as Partial<ExperienceReview>;
    }

    /**
     * Post-create: triggers rating recompute on the listing.
     *
     * A freshly-created PENDING review has no effect on the aggregate until
     * approved; this is still called to maintain consistency.
     */
    protected override async _afterCreate(
        entity: ExperienceReview,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<ExperienceReview> {
        await this._recomputeListingRating(entity.experienceId, ctx);
        return entity;
    }

    // -----------------------------------------------------------------------
    // Delete / restore: keep the denormalized rating in sync (HOS-2089)
    // -----------------------------------------------------------------------

    /**
     * Captures the parent experience id before the review is removed, since the
     * matching after-hook only receives a row count.
     */
    private async _captureExperienceId(
        id: string,
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<void> {
        const review = await this.model.findById(id, ctx?.tx);
        if (ctx.hookState) {
            ctx.hookState.affectedExperienceId = (review as Record<string, unknown> | null)
                ?.experienceId as string | undefined;
        }
    }

    protected override async _beforeSoftDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<string> {
        await this._captureExperienceId(id, ctx);
        return id;
    }

    protected override async _afterSoftDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<{ count: number }> {
        await this._recomputeAffectedListing(ctx);
        return result;
    }

    protected override async _beforeHardDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<string> {
        await this._captureExperienceId(id, ctx);
        return id;
    }

    protected override async _afterHardDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<{ count: number }> {
        await this._recomputeAffectedListing(ctx);
        return result;
    }

    protected override async _beforeRestore(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<string> {
        await this._captureExperienceId(id, ctx);
        return id;
    }

    protected override async _afterRestore(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<{ count: number }> {
        await this._recomputeAffectedListing(ctx);
        return result;
    }

    /** Recomputes the rating of the experience captured by the matching before-hook, if any. */
    private async _recomputeAffectedListing(
        ctx: ServiceContext<ExperienceReviewHookState>
    ): Promise<void> {
        const experienceId = ctx.hookState?.affectedExperienceId;
        if (experienceId) {
            await this._recomputeListingRating(experienceId, ctx);
        }
    }

    // -----------------------------------------------------------------------
    // Public search — force-filtered to ACTIVE + APPROVED
    // -----------------------------------------------------------------------

    /**
     * Public search: forces `lifecycleState = ACTIVE` and
     * `moderationState = APPROVED` regardless of what the caller supplies.
     *
     * PENDING / REJECTED reviews must NEVER surface on public endpoints
     * (mirrors SPEC-166 T-022 for accommodation reviews).
     */
    protected async _executeSearch(
        params: ExperienceSearch,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<ExperienceReview>> {
        // BaseCrudRead.search strips page/pageSize/sortBy/sortOrder from params and
        // republishes them on ctx.pagination (SPEC-088); read them from ctx (HOS-1900).
        const page = ctx.pagination?.page;
        const pageSize = ctx.pagination?.pageSize;
        const {
            page: _page,
            pageSize: _pageSize,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            ...filters
        } = params;
        // Force-override: public reads must only see APPROVED+ACTIVE reviews.
        (filters as Record<string, unknown>).lifecycleState = LifecycleStatusEnum.ACTIVE;
        (filters as Record<string, unknown>).moderationState = ModerationStatusEnum.APPROVED;
        const result = await this.model.findAll(
            { ...filters, deletedAt: null },
            { page, pageSize },
            undefined,
            ctx?.tx
        );
        return result as unknown as PaginatedListOutput<ExperienceReview>; // TYPE-WORKAROUND: base list result narrowed to the experience review entity type (Drizzle row vs Zod entity, same bridge as accommodation services)
    }

    /**
     * Count query mirroring `_executeSearch` filter overrides.
     */
    protected async _executeCount(
        params: ExperienceSearch,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<CountResponse> {
        const {
            page: _p,
            pageSize: _ps,
            sortBy: _sortBy,
            sortOrder: _sortOrder,
            ...filters
        } = params;
        (filters as Record<string, unknown>).lifecycleState = LifecycleStatusEnum.ACTIVE;
        (filters as Record<string, unknown>).moderationState = ModerationStatusEnum.APPROVED;
        const count = await this.model.count({ ...filters, deletedAt: null }, { tx: ctx?.tx });
        return { count };
    }

    // -----------------------------------------------------------------------
    // Moderation (admin path)
    // -----------------------------------------------------------------------

    /**
     * Approves or rejects an experience review (admin moderation action).
     *
     * After persisting the decision, the listing's denormalized rating fields
     * (`averageRating`, `reviewsCount`, `rating`) are recomputed from all
     * APPROVED, non-deleted reviews.
     *
     * Permission: `EXPERIENCE_MODERATE_REVIEW`.
     *
     * @param input - Moderation decision input.
     * @param actor - The admin actor performing the moderation.
     * @param ctx - Optional service context for transaction propagation.
     * @returns `ServiceOutput<ExperienceReview>` wrapping the updated review.
     */
    public async moderateReview(
        input: ExperienceReviewModerateInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ExperienceReview>> {
        const result = await this.moderateReviewWithOutcome(input, actor, ctx);
        if (result.error) return { error: result.error };
        return { data: result.data.review };
    }

    /**
     * Same as {@link moderateReview}, and also reports whether THIS call is the one
     * that moved the review into the decision (HOS-3050). The state change is a
     * conditional write (`claimModeration`), so of two concurrent identical decisions
     * exactly one reports `transitioned: true`: side effects such as the owner notice
     * hang off that flag, never off a read taken before the write.
     *
     * @param input - Moderation decision input.
     * @param actor - The admin actor performing the moderation.
     * @param ctx - Optional service context for transaction propagation.
     */
    public async moderateReviewWithOutcome(
        input: ExperienceReviewModerateInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ review: ExperienceReview; transitioned: boolean }>> {
        try {
            if (!hasPermission(actor, PermissionEnum.EXPERIENCE_MODERATE_REVIEW)) {
                return {
                    error: {
                        code: ServiceErrorCode.FORBIDDEN,
                        message:
                            'Permission denied: EXPERIENCE_MODERATE_REVIEW required to moderate reviews'
                    }
                };
            }

            const review = await this.model.findById(input.id, ctx?.tx);
            if (!review || (review as Record<string, unknown>).deletedAt) {
                return {
                    error: {
                        code: ServiceErrorCode.NOT_FOUND,
                        message: 'Experience review not found'
                    }
                };
            }

            const experienceId = (review as Record<string, unknown>).experienceId as string;

            const transitioned = await this.model.claimModeration(
                {
                    id: input.id,
                    decision: input.decision,
                    moderatedById: actor.id,
                    reason: input.reason
                },
                ctx?.tx
            );

            const updated = await this.model.update(
                { id: input.id },
                {
                    moderationState: input.decision,
                    moderatedById: actor.id,
                    moderatedAt: new Date(),
                    moderationReason: input.reason ?? null
                },
                ctx?.tx
            );

            if (!updated) {
                return {
                    error: {
                        code: ServiceErrorCode.INTERNAL_ERROR,
                        message: 'Failed to update review moderation state'
                    }
                };
            }

            // Recompute listing rating after every moderation decision.
            await this._recomputeListingRating(experienceId, ctx ?? {});

            return {
                data: {
                    review: updated as unknown as ExperienceReview, // TYPE-WORKAROUND: model row narrowed to the Zod ExperienceReview entity type
                    transitioned
                }
            };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message } };
            }
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: err instanceof Error ? err.message : String(err)
                }
            };
        }
    }

    /**
     * Returns the count of PENDING reviews for the experience entity type.
     *
     * Permission: `EXPERIENCE_MODERATE_REVIEW`.
     *
     * @param actor - The actor requesting the count.
     * @param ctx - Optional service context for transaction propagation.
     * @returns `ServiceOutput<{ count: number }>` containing the pending count.
     */
    public async getPendingCount(
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ count: number }>> {
        try {
            if (!hasPermission(actor, PermissionEnum.EXPERIENCE_MODERATE_REVIEW)) {
                return {
                    error: {
                        code: ServiceErrorCode.FORBIDDEN,
                        message:
                            'Permission denied: EXPERIENCE_MODERATE_REVIEW required to read pending count'
                    }
                };
            }

            const count = await this.model.count(
                { moderationState: ModerationStatusEnum.PENDING, deletedAt: null },
                { tx: ctx?.tx }
            );
            return { data: { count } };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message } };
            }
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: err instanceof Error ? err.message : String(err)
                }
            };
        }
    }

    /**
     * Lists all APPROVED + ACTIVE reviews for a specific experience listing.
     *
     * Force-filtered — no PENDING / REJECTED reviews are returned.
     *
     * @param experienceId - UUID of the experience listing.
     * @param _actor - The actor performing the action (unused; public path).
     * @param ctx - Optional service context for transaction propagation.
     * @returns `ServiceOutput` with the approved review list and total count.
     */
    public async listByExperience(
        experienceId: string,
        _actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ reviews: ExperienceReview[]; total: number }>> {
        try {
            const experience = await this._experienceModel.findById(experienceId, ctx?.tx);
            if (
                experience &&
                !listingShowsReviews({
                    publicationStatus: experience.publicationStatus as PublicationStatusEnum
                })
            ) {
                return { data: { reviews: [], total: 0 } };
            }
            const result = await this.model.findAll(
                {
                    experienceId,
                    lifecycleState: LifecycleStatusEnum.ACTIVE,
                    moderationState: ModerationStatusEnum.APPROVED,
                    deletedAt: null
                },
                { pageSize: 100 },
                undefined,
                ctx?.tx
            );
            return {
                data: {
                    reviews: result.items as unknown as ExperienceReview[], // TYPE-WORKAROUND: base list result narrowed to the experience review entity type (Drizzle row vs Zod entity, same bridge as accommodation services)
                    total: result.total
                }
            };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message } };
            }
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: err instanceof Error ? err.message : String(err)
                }
            };
        }
    }

    // -----------------------------------------------------------------------
    // Private: denormalized rating recompute
    // -----------------------------------------------------------------------

    /**
     * Recomputes the experience listing's denormalized rating fields from all
     * APPROVED, non-deleted reviews using `ExperienceService.recomputeRating`.
     *
     * Called after create, moderation decision, soft delete, hard delete and restore.
     *
     * Experience reviews use the ExperienceRatingSchema breakdown (food / service /
     * ambiance / value) — identical to venue. The identity mapping below
     * passes each dimension through unchanged.
     *
     * @param experienceId - UUID of the listing to refresh.
     * @param ctx - Service context (carries the active transaction).
     */
    private async _recomputeListingRating(
        experienceId: string,
        ctx: ServiceContext
    ): Promise<void> {
        try {
            const { items: approvedReviews } = await this.model.findAll(
                {
                    experienceId,
                    moderationState: ModerationStatusEnum.APPROVED,
                    deletedAt: null
                },
                { pageSize: 10000 },
                undefined,
                ctx?.tx
            );

            // Extract the rating breakdown from each APPROVED review row.
            // Experience reviews use ExperienceRatingSchema: food/service/ambiance/value.
            const ratingRows = approvedReviews.map((r) => {
                const raw = r as Record<string, unknown>;
                const rating = raw.rating as Record<string, number | null> | null | undefined;
                return {
                    food: rating?.food ?? null,
                    service: rating?.service ?? null,
                    ambiance: rating?.ambiance ?? null,
                    value: rating?.value ?? null,
                    overallRating: raw.overallRating as number | null | undefined
                };
            });

            await this._experienceService.recomputeRating(experienceId, ratingRows, ctx?.tx);
        } catch {
            // Swallow recompute errors to prevent a rating-update failure from
            // rolling back the review write (best-effort denormalization).
        }
    }
}
