/**
 * venue.review.service.ts
 *
 * Review service for venue listings (SPEC-239 T-039).
 *
 * ## Behavior
 *
 * - **Create (tourist path)**: published at once (`APPROVED`) unless the automatic
 *   content filter holds it as `PENDING` (HOS-3116, the accommodation rule). The
 *   state is resolved in `_beforeCreate`; a caller-supplied value is ignored.
 * - **Moderate (admin path)**: approve or reject a review via `moderateReview`.
 *   On every decision, the listing's denormalized `averageRating` / `reviewsCount`
 *   / `rating` fields are recomputed from all APPROVED, non-deleted reviews using
 *   `VenueService.recomputeRating()`.
 * - **Public list**: `_executeSearch` + `_executeCount` force-override
 *   `lifecycleState = ACTIVE` AND `moderationState = APPROVED` so that PENDING /
 *   REJECTED reviews never surface on public endpoints (mirrors SPEC-166).
 * - **UNIQUE constraint**: one review per user per listing. We check in
 *   `_beforeCreate` and return a friendly `ALREADY_EXISTS` error.
 * - **Rating recompute**: after create / moderation / delete the listing's
 *   denormalized rating is refreshed. Only APPROVED reviews count.
 *
 * @module venue.review.service
 */

import { type VenueReviewModel, venueModel, venueReviewModel } from '@repo/db';
import {
    type CountResponse,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum,
    type PublicationStatusEnum,
    ServiceErrorCode,
    type VenueReview,
    type VenueReviewCreateInput,
    VenueReviewCreateInputSchema,
    type VenueReviewUpdateInput,
    VenueReviewUpdateInputSchema,
    type VenueSearch,
    VenueSearchSchema
} from '@repo/schemas';
import { BaseCrudService } from '../../base/base.crud.service';
import type {
    Actor,
    PaginatedListOutput,
    ServiceConfig,
    ServiceContext,
    ServiceOutput
} from '../../types';
import { ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';
import { recomputeListingReviewRating } from '../listing/listing-review-rating.js';
import { loadWritableListing } from '../listing/listing-review-writable.js';
import { listingShowsReviews } from '../listing/listing-reviews-shown.js';
import { assertReviewDimensions } from '../listing/review-dimension-check.js';
import { computeEffectiveReviewRating } from '../listing/review-effective-rating.js';
import { resolveListingReviewInitialState } from '../listing/review-initial-moderation.js';
import {
    type ModeratableReviewModel,
    moderateListingReview
} from '../listing/review-moderation-outcome.js';
import { VenueService } from './venue.service';

// ---------------------------------------------------------------------------
// Moderation decision input type
// ---------------------------------------------------------------------------

/**
 * Input for the `moderateReview` method.
 */
export interface VenueReviewModerateInput {
    /** UUID of the review to moderate. */
    id: string;
    /** The moderation decision. */
    decision: ModerationStatusEnum.APPROVED | ModerationStatusEnum.REJECTED;
    /** Optional free-text reason for the decision. */
    reason?: string;
    /** The state the caller saw; when the review left it, the decision is a conflict. */
    expectedState?: ModerationStatusEnum;
}

/**
 * Per-request hook state for VenueReviewService lifecycle hooks.
 * Carries the parent venue id across the before/after hook pair, because the
 * after-hooks of soft delete, hard delete and restore receive only a count.
 */
interface VenueReviewHookState extends Record<string, unknown> {
    /** Venue id of the review being deleted or restored, for rating recompute. */
    affectedVenueId?: string;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

/**
 * Service for managing venue reviews.
 *
 * Uses `VenueReview` as the entity type (inferred from Zod schema) and
 * `VenueReviewModel` as the DB model.  Where the Drizzle inferred type
 * diverges from the Zod type (e.g. `isVerified`, `reviewerName` absent from
 * the DB columns), explicit `unknown` casts bridge the gap — this is the same
 * pattern used by `AccommodationReviewService`.
 *
 * @example
 * ```ts
 * const service = new VenueReviewService({});
 *
 * // Tourist creates a review (goes to PENDING)
 * const result = await service.create(
 *   { venueId: 'uuid', overallRating: 4 },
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
export class VenueReviewService extends BaseCrudService<
    VenueReview,
    VenueReviewModel,
    typeof VenueReviewCreateInputSchema,
    typeof VenueReviewUpdateInputSchema,
    typeof VenueSearchSchema
> {
    static readonly ENTITY_NAME = 'venueReview';

    protected readonly entityName = VenueReviewService.ENTITY_NAME;
    protected readonly model: VenueReviewModel;
    protected readonly createSchema = VenueReviewCreateInputSchema;
    protected readonly updateSchema = VenueReviewUpdateInputSchema;
    protected readonly searchSchema = VenueSearchSchema;

    /** Injectable for unit tests. */
    private _venueService: VenueService;
    private _venueModel = venueModel;

    constructor(config: ServiceConfig) {
        super(config, VenueReviewService.ENTITY_NAME);
        this.model = venueReviewModel;
        this._venueService = new VenueService(config);
    }

    // -----------------------------------------------------------------------
    // Relation defaults
    // -----------------------------------------------------------------------

    protected override getDefaultListRelations(): Record<string, boolean> {
        return { venue: true, user: true };
    }

    /**
     * Venue reviews are searched by `title` and `content`, matching the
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
     * Requires venue review-create permission.
     *
     * @param actor - The actor performing the action.
     * @param _data - The create payload (unused).
     * @throws {ServiceError} FORBIDDEN when the actor is missing or lacks permission.
     */
    protected _canCreate(actor: Actor, _data: VenueReviewCreateInput): void {
        if (!actor?.id || !hasPermission(actor, PermissionEnum.VENUE_REVIEW_CREATE)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied to create venue review'
            );
        }
    }

    /** Review update is staff-only (`VENUE_EDIT_ALL`). */
    protected _canUpdate(actor: Actor, _entity: VenueReview): void {
        if (!hasPermission(actor, PermissionEnum.VENUE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: VENUE_EDIT_ALL required to update a venue review'
            );
        }
    }

    /** Soft-delete: staff or the review author. */
    protected _canSoftDelete(actor: Actor, entity: VenueReview): void {
        const isAuthor = entity.userId === actor.id;
        if (!hasPermission(actor, PermissionEnum.VENUE_EDIT_ALL) && !isAuthor) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: cannot delete this venue review'
            );
        }
    }

    /** Hard delete is staff-only (`VENUE_EDIT_ALL`). */
    protected _canHardDelete(actor: Actor, _entity: VenueReview): void {
        if (!hasPermission(actor, PermissionEnum.VENUE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: VENUE_EDIT_ALL required to permanently delete a venue review'
            );
        }
    }

    /** Restore is staff-only (`VENUE_EDIT_ALL`). */
    protected _canRestore(actor: Actor, _entity: VenueReview): void {
        if (!hasPermission(actor, PermissionEnum.VENUE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: VENUE_EDIT_ALL required to restore a venue review'
            );
        }
    }

    /** Public view — any actor may view a review. */
    protected _canView(_actor: Actor, _entity: VenueReview): void {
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

    protected _canUpdateVisibility(actor: Actor, _entity: VenueReview, _v: unknown): void {
        if (!hasPermission(actor, PermissionEnum.VENUE_EDIT_ALL)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: VENUE_EDIT_ALL required to update venue review visibility'
            );
        }
    }

    /**
     * Admin-list gate: verifies admin-panel access (base class) then checks
     * `VENUE_MODERATE_REVIEW`.
     */
    protected override async _canAdminList(actor: Actor): Promise<void> {
        await super._canAdminList(actor);
        if (!hasPermission(actor, PermissionEnum.VENUE_MODERATE_REVIEW)) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Permission denied: VENUE_MODERATE_REVIEW required for venue review admin list'
            );
        }
    }

    // -----------------------------------------------------------------------
    // Lifecycle hooks
    // -----------------------------------------------------------------------

    /**
     * Pre-create: enforces one-review-per-user-per-listing and resolves the
     * initial `moderationState` with the content filter (HOS-3116).
     *
     * @param data - Validated create input.
     * @param actor - The actor performing the action.
     * @param ctx - Service context.
     * @returns Partial patch with the resolved `moderationState` and `userId`.
     * @throws {ServiceError} ALREADY_EXISTS when user already reviewed this listing.
     */
    protected override async _beforeCreate(
        data: VenueReviewCreateInput,
        actor: Actor,
        ctx: ServiceContext
    ): Promise<Partial<VenueReview>> {
        const venue = await loadWritableListing({
            model: this._venueModel,
            id: data.venueId,
            actor,
            entityName: VenueService.ENTITY_NAME,
            tx: ctx.tx
        });
        assertReviewDimensions({ vertical: 'venue', listing: venue, rating: data.rating });

        const existing = await this.model.findOne({
            userId: actor.id,
            venueId: data.venueId,
            deletedAt: null
        });
        if (existing) {
            throw new ServiceError(
                ServiceErrorCode.ALREADY_EXISTS,
                'You have already submitted a review for this venue listing.'
            );
        }

        const averageRating = computeEffectiveReviewRating({
            vertical: 'venue',
            rating: data.rating as Record<string, number>
        });

        // Any caller-supplied state is ignored: the content filter decides (HOS-3116).
        const moderationState = await resolveListingReviewInitialState({
            entityType: 'venue',
            title: data.title,
            content: data.content
        });
        return {
            userId: actor.id,
            moderationState,
            averageRating,
            overallRating: averageRating
        } as Partial<VenueReview>;
    }

    /**
     * Post-create: triggers rating recompute on the listing.
     *
     * A freshly-created PENDING review has no effect on the aggregate until
     * approved; this is still called to maintain consistency.
     */
    protected override async _afterCreate(
        entity: VenueReview,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<VenueReview> {
        await this._recomputeListingRating(entity.venueId, ctx);
        return entity;
    }

    // -----------------------------------------------------------------------
    // Update: a new breakdown is re-validated and re-averaged (HOS-3255)
    // -----------------------------------------------------------------------

    /** Carries the review id to `_beforeUpdate`, which the base hook does not receive. */
    public override async update(
        actor: Actor,
        id: string,
        data: VenueReviewUpdateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<VenueReview>> {
        return super.update(actor, id, data, {
            ...ctx,
            hookState: { ...ctx?.hookState, updatingReviewId: id }
        });
    }

    /**
     * When the update carries a `rating`, applies the create rules to it and
     * recomputes the review average. Without one, the average is untouched.
     */
    protected override async _beforeUpdate(
        data: VenueReviewUpdateInput,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<Partial<VenueReview>> {
        if (!data.rating) return data as Partial<VenueReview>;
        const id = (ctx.hookState as { updatingReviewId?: string } | undefined)?.updatingReviewId;
        const review = id ? await this.model.findById(id, ctx.tx) : null;
        const venueId = review?.venueId;
        const venue = venueId ? await this._venueModel.findById(venueId, ctx.tx) : null;
        assertReviewDimensions({ vertical: 'venue', listing: venue, rating: data.rating });
        const averageRating = computeEffectiveReviewRating({
            vertical: 'venue',
            rating: data.rating as Record<string, number>
        });
        return { ...data, averageRating, overallRating: averageRating } as Partial<VenueReview>;
    }

    protected override async _afterUpdate(
        entity: VenueReview,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<VenueReview> {
        await this._recomputeListingRating(entity.venueId, ctx);
        return entity;
    }

    // -----------------------------------------------------------------------
    // Delete / restore: keep the denormalized rating in sync (HOS-2089)
    // -----------------------------------------------------------------------

    /**
     * Captures the parent venue id before the review is removed, since the
     * matching after-hook only receives a row count.
     */
    private async _captureVenueId(
        id: string,
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<void> {
        const review = await this.model.findById(id, ctx?.tx);
        if (ctx.hookState) {
            ctx.hookState.affectedVenueId = (review as Record<string, unknown> | null)?.venueId as
                | string
                | undefined;
        }
    }

    protected override async _beforeSoftDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<string> {
        await this._captureVenueId(id, ctx);
        return id;
    }

    protected override async _afterSoftDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<{ count: number }> {
        await this._recomputeAffectedListing(ctx);
        return result;
    }

    protected override async _beforeHardDelete(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<string> {
        await this._captureVenueId(id, ctx);
        return id;
    }

    protected override async _afterHardDelete(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<{ count: number }> {
        await this._recomputeAffectedListing(ctx);
        return result;
    }

    protected override async _beforeRestore(
        id: string,
        _actor: Actor,
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<string> {
        await this._captureVenueId(id, ctx);
        return id;
    }

    protected override async _afterRestore(
        result: { count: number },
        _actor: Actor,
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<{ count: number }> {
        await this._recomputeAffectedListing(ctx);
        return result;
    }

    /** Recomputes the rating of the venue captured by the matching before-hook, if any. */
    private async _recomputeAffectedListing(
        ctx: ServiceContext<VenueReviewHookState>
    ): Promise<void> {
        const venueId = ctx.hookState?.affectedVenueId;
        if (venueId) {
            await this._recomputeListingRating(venueId, ctx);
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
        params: VenueSearch,
        _actor: Actor,
        ctx: ServiceContext
    ): Promise<PaginatedListOutput<VenueReview>> {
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
        return result as unknown as PaginatedListOutput<VenueReview>; // TYPE-WORKAROUND: base list result narrowed to the venue review entity type (Drizzle row vs Zod entity, same bridge as accommodation services)
    }

    /**
     * Count query mirroring `_executeSearch` filter overrides.
     */
    protected async _executeCount(
        params: VenueSearch,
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
     * Approves or rejects a venue review (admin moderation action).
     *
     * After persisting the decision, the listing's denormalized rating fields
     * (`averageRating`, `reviewsCount`, `rating`) are recomputed from all
     * APPROVED, non-deleted reviews.
     *
     * Permission: `VENUE_MODERATE_REVIEW`.
     *
     * @param input - Moderation decision input.
     * @param actor - The admin actor performing the moderation.
     * @param ctx - Optional service context for transaction propagation.
     * @returns `ServiceOutput<VenueReview>` wrapping the updated review.
     */
    public async moderateReview(
        input: VenueReviewModerateInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<VenueReview>> {
        const result = await this.moderateReviewWithOutcome(input, actor, ctx);
        if (result.error) return { error: result.error };
        return { data: result.data.review };
    }

    /**
     * Same as {@link moderateReview}, and also reports whether THIS call is the one
     * that moved the review into the decision (HOS-3050). The state change is a
     * conditional write (`applyModeration`), so of two concurrent identical decisions
     * exactly one reports `transitioned: true`: side effects such as the owner notice
     * hang off that flag, never off a read taken before the write.
     *
     * @param input - Moderation decision input.
     * @param actor - The admin actor performing the moderation.
     * @param ctx - Optional service context for transaction propagation.
     */
    public async moderateReviewWithOutcome(
        input: VenueReviewModerateInput,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ review: VenueReview; transitioned: boolean }>> {
        if (!hasPermission(actor, PermissionEnum.VENUE_MODERATE_REVIEW)) {
            return {
                error: {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Permission denied: VENUE_MODERATE_REVIEW required to moderate reviews'
                }
            };
        }
        return moderateListingReview<VenueReview>({
            model: this.model as unknown as ModeratableReviewModel<VenueReview>, // TYPE-WORKAROUND: the model row is narrowed to the Zod entity type
            review: input,
            actorId: actor.id,
            notFoundMessage: 'Venue review not found',
            listingIdOf: (review) => review.venueId,
            recompute: (listingId) => this._recomputeListingRating(listingId, ctx ?? {}),
            ctx
        });
    }

    /**
     * Returns the count of PENDING reviews for the venue entity type.
     *
     * Permission: `VENUE_MODERATE_REVIEW`.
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
            if (!hasPermission(actor, PermissionEnum.VENUE_MODERATE_REVIEW)) {
                return {
                    error: {
                        code: ServiceErrorCode.FORBIDDEN,
                        message:
                            'Permission denied: VENUE_MODERATE_REVIEW required to read pending count'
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
     * Lists reviews for the admin moderation queue, optionally filtered by
     * moderation state and venue listing.
     *
     * Unlike the public search ({@link _executeSearch}, which force-filters to
     * ACTIVE + APPROVED), this surfaces PENDING and REJECTED reviews so a
     * moderator can act on them. It deliberately does NOT go through the base
     * `adminList` path: that path reserves the `status` param for
     * `lifecycleState`, whereas the moderation UI needs to filter by
     * `moderationState`.
     *
     * `venueId` (HOS-2051) scopes the queue to one venue listing: the
     * per-listing moderation panel passes its own listing's id, so its
     * moderator only sees reviews for that listing. When omitted, every
     * listing's reviews are returned (the global moderation view).
     *
     * Permission: `VENUE_MODERATE_REVIEW`.
     *
     * @param actor - The admin actor performing the listing.
     * @param params - Optional moderation-state filter, venue listing filter,
     *   pagination and order by age (`sort`, ties broken by `id`; no order
     *   is promised without it).
     * @param ctx - Optional service context for transaction propagation.
     * @returns `ServiceOutput` with the paginated review list.
     */
    public async listForModeration(
        actor: Actor,
        params: {
            moderationState?: ModerationStatusEnum;
            venueId?: string;
            page?: number;
            pageSize?: number;
            sort?: 'createdAt:asc' | 'createdAt:desc';
        } = {},
        ctx?: ServiceContext
    ): Promise<ServiceOutput<PaginatedListOutput<VenueReview>>> {
        try {
            if (!hasPermission(actor, PermissionEnum.VENUE_MODERATE_REVIEW)) {
                return {
                    error: {
                        code: ServiceErrorCode.FORBIDDEN,
                        message:
                            'Permission denied: VENUE_MODERATE_REVIEW required to list reviews for moderation'
                    }
                };
            }

            const page = Math.max(1, params.page ?? 1);
            const pageSize = Math.min(Math.max(1, params.pageSize ?? 20), 100);

            const where: Record<string, unknown> = { deletedAt: null };
            if (params.moderationState) {
                where.moderationState = params.moderationState;
            }
            if (params.venueId) {
                where.venueId = params.venueId;
            }

            const order = params.sort
                ? ({
                      sortBy: 'createdAt',
                      sortOrder: params.sort === 'createdAt:asc' ? 'asc' : 'desc',
                      thenSortBy: 'id'
                  } as const)
                : {};
            const result = await this.model.findAll(
                where,
                { page, pageSize, ...order },
                undefined,
                ctx?.tx
            );
            return { data: result as unknown as PaginatedListOutput<VenueReview> }; // TYPE-WORKAROUND: base list result narrowed to the venue review entity type (Drizzle row vs Zod entity, same bridge as accommodation services)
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
     * Lists all APPROVED + ACTIVE reviews for a specific venue listing.
     *
     * Force-filtered — no PENDING / REJECTED reviews are returned.
     *
     * @param venueId - UUID of the venue listing.
     * @param _actor - The actor performing the action (unused; public path).
     * @param ctx - Optional service context for transaction propagation.
     * @returns `ServiceOutput` with the approved review list and total count.
     */
    public async listByVenue(
        venueId: string,
        _actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ reviews: VenueReview[]; total: number }>> {
        try {
            const venue = await this._venueModel.findById(venueId, ctx?.tx);
            if (
                venue &&
                !listingShowsReviews({
                    publicationStatus: venue.publicationStatus as PublicationStatusEnum
                })
            ) {
                return { data: { reviews: [], total: 0 } };
            }
            // Load the `user` relation so the public review list can display
            // reviewer names without a separate N+1 per-review query (Bug B7b fix).
            // The security force-filter (APPROVED + ACTIVE + deletedAt: null) is
            // applied INSIDE the where argument after any caller-supplied overrides
            // to uphold the same invariant as _executeSearch.
            const result = await this.model.findAllWithRelations(
                { user: true },
                {
                    venueId,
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
                    reviews: result.items as unknown as VenueReview[], // TYPE-WORKAROUND: base list result narrowed to the venue review entity type (Drizzle row vs Zod entity, same bridge as accommodation services)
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
     * Recomputes the venue listing's denormalized rating fields from all
     * APPROVED, non-deleted reviews using `VenueService.recomputeRating`.
     *
     * Called after create, moderation decision, soft delete, hard delete and restore.
     *
     * @param venueId - UUID of the listing to refresh.
     * @param ctx - Service context (carries the active transaction).
     */
    private async _recomputeListingRating(venueId: string, ctx: ServiceContext): Promise<void> {
        await recomputeListingReviewRating({
            entityType: 'venue',
            listingId: venueId,
            listingKey: 'venueId',
            model: this.model,
            service: this._venueService,
            ctx
        });
    }
}
