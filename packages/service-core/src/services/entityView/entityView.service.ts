/**
 * @file entityView.service.ts
 *
 * Service for the `entity_views` append-only telemetry table (SPEC-159 T-006/T-007).
 *
 * **Why NOT BaseCrudService / BaseService with runWithLoggingAndValidation (capture):**
 * The standard `runWithLoggingAndValidation` wrapper requires an `actor` argument
 * and calls `validateActor()`. View capture is an anonymous public write — there is
 * no authenticated actor by design (SPEC-159 §4.1). The service therefore handles
 * validation and error wrapping manually for `capture`, mirroring the same pattern
 * used by `AppLogEntryService.recordEntry` and `CronRunService.recordRun` (both are
 * actor-less system/telemetry operations that return structured `ServiceOutput`).
 *
 * **No permission check on capture:**
 * Capture is intentionally open — the caller (route layer) is responsible for
 * rate-limiting, bot-filtering, and origin validation. Performing a permission
 * check here would require a real actor, contradicting the anonymous-write design.
 * This is an explicit, documented deviation from the standard service convention.
 *
 * **T-007 aggregation methods:**
 * `getStatsForHostAccommodations` and `getStatsForEditorEntities` require an
 * authenticated actor and use `runWithLoggingAndValidation` with permission checks
 * via `PermissionEnum` (never role checks — matches the repo-wide convention).
 *
 * **SPEC-197 admin methods:**
 * `getAdminSummary`, `getAdminBatch`, `getAdminTopEntities`, and
 * `getAdminDailySeries` gate on `ANALYTICS_VIEW` permission. They follow the same
 * `runWithLoggingAndValidation` pattern with no constructor-time dereference of
 * `@repo/db` exports (lazy getter pattern preserved).
 *
 * @see packages/db/src/models/entity-view/entity-view.model.ts
 * @see packages/schemas/src/entities/entityView/entityView.crud.schema.ts
 * @see SPEC-159 §4.1, §5
 * @see SPEC-197 §4.2
 */

import type {
    AccommodationModel,
    EntityInteractionModel,
    ExperienceModel,
    VenueModel
} from '@repo/db';
import {
    AccommodationModel as AccommodationModelClass,
    type AdminSummaryTotalsRow,
    type DailySeriesRow,
    EntityInteractionModel as EntityInteractionModelClass,
    type EntityViewModel,
    ExperienceModel as ExperienceModelClass,
    entityViewModel,
    type HostDailySeriesRow,
    VenueModel as VenueModelClass
} from '@repo/db';
import {
    EntityTypeEnum,
    type EntityView,
    EntityViewCaptureInputSchema,
    type EntityViewStats,
    type EntityViewWindow,
    EntityViewWindowSchema,
    PermissionEnum,
    ServiceErrorCode,
    type TrackableEntityType,
    type VenueListingStats,
    VenueStatsWindowSchema
} from '@repo/schemas';
import { getLocalDayWindow, getUtcInstantForLocalMidnight } from '@repo/utils';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceOutput } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { entityNotFoundError } from '../../utils/not-found.js';
import { hasPermission } from '../../utils/permission.js';
import {
    type GetStatsForOwnListingsInRangeInput,
    GetStatsForOwnListingsInRangeSchema,
    getOldestRetainedViewDate
} from './entityView.range.js';

// ---------------------------------------------------------------------------
// Input schema for the capture method (service-layer extension of the HTTP body)
// ---------------------------------------------------------------------------

/**
 * Full capture input schema: the two public fields from
 * {@link EntityViewCaptureInputSchema} plus two server-derived fields that the
 * route layer computes before calling the service.
 *
 * The `EntityViewCaptureInputSchema` (from `@repo/schemas`) deliberately omits
 * `visitorHash` and `isAuthenticated` because they are never supplied by the
 * HTTP client — they are derived server-side (fingerprinting + auth check).
 * This schema extends it with those fields so the service can validate the
 * complete payload.
 */
const EntityViewServiceCaptureSchema = EntityViewCaptureInputSchema.extend({
    /**
     * Salted daily hash of the visitor fingerprint, or `'user:<uuid>'` for
     * authenticated viewers. Computed by the route layer before calling
     * `capture`. Must be a non-empty string.
     */
    visitorHash: z
        .string({ message: 'zodError.entityView.visitorHash.required' })
        .min(1, { message: 'zodError.entityView.visitorHash.empty' }),
    /**
     * Whether the viewer was authenticated at the time of the view. Set by
     * the route layer based on session presence.
     */
    isAuthenticated: z.boolean({
        message: 'zodError.entityView.isAuthenticated.required'
    })
});

// ---------------------------------------------------------------------------
// Input schemas for T-007 aggregation methods (service-local, no HTTP wire shape)
// ---------------------------------------------------------------------------

/**
 * Accepted window values for aggregation methods.
 * Maps '7d' → 7 days, '30d' → 30 days.
 */
const WINDOW_DAYS: Record<'7d' | '30d', number> = { '7d': 7, '30d': 30 };

/**
 * Days `entity_views` rows are kept before the purge cron hard-deletes them.
 * The single source of truth: the purge cron
 * (`apps/api/src/cron/jobs/entity-views-purge.job.ts`) imports this constant,
 * and reads must not ask for data older than it (HOS-2371, D-4).
 *
 * 90-day widest panel window (HOS-2261) + 30-day margin for missed nightly
 * runs = 120 days (owner decision 2026-11-16, HOS-2256 OQ-2).
 */
export const ENTITY_VIEWS_RETENTION_DAYS = 120;

/** Window lengths of the per-listing comparison read, in days. */
const LISTING_COMPARISON_WINDOW_DAYS: Record<'1d' | '7d' | '30d' | '90d', number> = {
    '1d': 1,
    '7d': 7,
    '30d': 30,
    '90d': 90
};

/** Rolling days for the advanced venue metrics endpoint only. */
const VENUE_STATS_WINDOW_DAYS: Record<'7d' | '30d' | '90d', number> = {
    '7d': 7,
    '30d': 30,
    '90d': 90
};

/** Validated input for {@link EntityViewService.getStatsForVenue}. */
const GetStatsForVenueSchema = z.object({
    venueId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    window: VenueStatsWindowSchema
});

/**
 * Input schema for {@link EntityViewService.getStatsForHostAccommodations}.
 *
 * Only `window` is accepted — `actor.id` is used to resolve owned accommodation
 * IDs internally. Rejecting any caller-supplied owner/host ID prevents a host
 * from peeking at another host's view counts.
 */
const GetStatsForHostAccommodationsSchema = z.object({
    /** Rolling window. Defaults to '30d' when omitted from query params. */
    window: EntityViewWindowSchema
});

/**
 * Input schema for {@link EntityViewService.getStatsForEditorEntities}.
 *
 * `entityType` is restricted to POST and EVENT — ACCOMMODATION is served by the
 * host-specific method above. `entityIds` is bounded at 100 to prevent accidental
 * bulk-export from widget calls (SPEC-159 §5 / dashboard widget design).
 */
const GetStatsForEditorEntitiesSchema = z.object({
    /**
     * Entity type to aggregate. Only POST and EVENT are allowed here.
     * ACCOMMODATION stats are served via `getStatsForHostAccommodations`.
     */
    entityType: z.enum([EntityTypeEnum.POST, EntityTypeEnum.EVENT] as const, {
        message: 'zodError.entityView.editorStats.entityType.invalid'
    }),
    /**
     * Array of entity UUIDs to aggregate. Must be non-empty and bounded at 100
     * to prevent widget calls from becoming unbounded bulk-export requests.
     */
    entityIds: z
        .array(
            z
                .string({ message: 'zodError.entityView.entityId.required' })
                .uuid({ message: 'zodError.entityView.entityId.invalidUuid' }),
            { message: 'zodError.entityView.editorStats.entityIds.required' }
        )
        .min(1, { message: 'zodError.entityView.editorStats.entityIds.empty' })
        .max(100, { message: 'zodError.entityView.editorStats.entityIds.tooMany' }),
    /** Rolling window for the aggregation. */
    window: EntityViewWindowSchema
});

// ---------------------------------------------------------------------------
// Input schemas for SPEC-197 admin aggregation methods
// ---------------------------------------------------------------------------

/**
 * Input schema for {@link EntityViewService.getAdminSummary}.
 * Only `window` is needed — the model aggregates all entity types without an
 * ID filter.
 */
const GetAdminSummarySchema = z.object({
    /** Rolling window for the aggregation ('7d' or '30d'). */
    window: EntityViewWindowSchema
});

/**
 * Input schema for {@link EntityViewService.getAdminBatch}.
 * `entityIds` must be a non-empty array of max 100 UUIDs. The service validates
 * the cap here rather than relying on the Zod schema used by the HTTP layer so
 * that direct service callers are also protected.
 */
const GetAdminBatchSchema = z.object({
    /** Entity type shared by all IDs in the batch. */
    entityType: z.enum([
        EntityTypeEnum.ACCOMMODATION,
        EntityTypeEnum.POST,
        EntityTypeEnum.EVENT
    ] as const),
    /**
     * Entity UUIDs to query. Must be non-empty and bounded at 100.
     * The service throws VALIDATION_ERROR before reaching the model if exceeded.
     */
    entityIds: z
        .array(z.string().uuid({ message: 'zodError.entityView.entityId.invalidUuid' }))
        .min(1, { message: 'zodError.adminView.batch.entityIds.empty' }),
    /** Rolling window for the aggregation ('7d' or '30d'). */
    window: EntityViewWindowSchema
});

/**
 * Input schema for {@link EntityViewService.getAdminTopEntities}.
 */
const GetAdminTopEntitiesSchema = z.object({
    /** Entity type to rank by total views. */
    entityType: z.enum([
        EntityTypeEnum.ACCOMMODATION,
        EntityTypeEnum.POST,
        EntityTypeEnum.EVENT
    ] as const),
    /** Rolling window in days (derived from window string by the method). */
    windowDays: z.number().int().positive(),
    /** Maximum number of entities to return. Must be in [1, 50]. */
    limit: z.number().int().min(1).max(50)
});

/**
 * Input schema for {@link EntityViewService.getAdminDailySeries}.
 * V1 only accepts windowDays = 30.
 */
const GetAdminDailySeriesSchema = z.object({
    /** Rolling window in days. Fixed at 30 for V1. */
    windowDays: z.number().int().positive()
});

/**
 * Input schema for {@link EntityViewService.getDailySeriesForHostAccommodations}.
 *
 * Only `window` is accepted — `actor.id` is used to resolve owned accommodation
 * IDs internally. Rejecting any caller-supplied owner/host ID prevents a host
 * from peeking at another host's view counts. Mirrors
 * {@link GetStatsForHostAccommodationsSchema}.
 */
const GetDailySeriesForHostAccommodationsSchema = z.object({
    /** Rolling window. Defaults to '30d' when omitted from query params. */
    window: EntityViewWindowSchema
});

/**
 * Input schema for {@link EntityViewService.getStatsForOwnListings}
 * and {@link EntityViewService.getDailySeriesForOwnListings} (HOS-734).
 *
 * Only `entityType` (VENUE or EXPERIENCE) and `window` are accepted —
 * `actor.id` resolves owned listing IDs internally, mirroring
 * {@link GetStatsForHostAccommodationsSchema}'s anti-peeking design.
 */
const GetStatsForOwnListingsSchema = z.object({
    /** Listing vertical to aggregate. Only VENUE and EXPERIENCE are allowed. */
    entityType: z.enum([EntityTypeEnum.VENUE, EntityTypeEnum.EXPERIENCE] as const, {
        message: 'zodError.entityView.listingStats.entityType.invalid'
    }),
    /** Rolling window. Defaults to '30d' when omitted from query params. */
    window: EntityViewWindowSchema
});

/**
 * Input schema for {@link EntityViewService.getDailySeriesComparisonForOwnListing}
 * (HOS-2184): one listing of any owner vertical, identified by id, over a
 * rolling window plus the equally long period right before it.
 */
const GetDailySeriesComparisonForOwnListingSchema = z.object({
    /** Listing vertical. Accommodation, venue or experience. */
    entityType: z.enum(
        [EntityTypeEnum.ACCOMMODATION, EntityTypeEnum.VENUE, EntityTypeEnum.EXPERIENCE] as const,
        { message: 'zodError.entityView.listingStats.entityType.invalid' }
    ),
    /** The listing to read. Must belong to the actor, otherwise NOT_FOUND. */
    listingId: z.string({ message: 'zodError.entityView.entityId.required' }).uuid({
        message: 'zodError.entityView.entityId.invalidUuid'
    }),
    /** Length of the period: '1d' (HOS-2187), '7d', '30d' or '90d'. */
    window: z.enum(['1d', '7d', '30d', '90d'], {
        message: 'zodError.entityView.listingStats.window.invalid'
    })
});

// ---------------------------------------------------------------------------
// Public input/output types
// ---------------------------------------------------------------------------

/**
 * Full service-layer input for {@link EntityViewService.capture}.
 *
 * Contains the two public fields the HTTP client sends (`entityType`,
 * `entityId`) plus the two server-derived fields (`visitorHash`,
 * `isAuthenticated`) that the route layer computes before calling the service.
 *
 * @example
 * ```ts
 * const input: EntityViewCaptureServiceInput = {
 *   entityType: 'ACCOMMODATION',
 *   entityId: '550e8400-e29b-41d4-a716-446655440000',
 *   visitorHash: 'a3f2b1...',
 *   isAuthenticated: false,
 * };
 * ```
 */
export interface EntityViewCaptureServiceInput {
    /** Trackable entity type: 'ACCOMMODATION' | 'POST' | 'EVENT'. */
    readonly entityType: TrackableEntityType;
    /** UUID of the viewed entity. */
    readonly entityId: string;
    /**
     * Salted daily hash of the visitor fingerprint, or `'user:<uuid>'` for
     * authenticated viewers.
     */
    readonly visitorHash: string;
    /** Whether the viewer was authenticated at the time of the view. */
    readonly isAuthenticated: boolean;
}

/**
 * Input for {@link EntityViewService.getStatsForHostAccommodations}.
 *
 * The actor's own accommodation IDs are resolved internally — no ownerId
 * param is accepted to prevent cross-host peeking.
 */
export interface GetStatsForHostAccommodationsInput {
    /** Authenticated actor performing the request. */
    readonly actor: Actor;
    /** Rolling window for the aggregation ('7d' or '30d'). */
    readonly window: EntityViewWindow;
}

/**
 * Input for {@link EntityViewService.getStatsForEditorEntities}.
 */
export interface GetStatsForEditorEntitiesInput {
    /** Authenticated actor performing the request. */
    readonly actor: Actor;
    /**
     * Entity type to aggregate. ACCOMMODATION is not permitted here —
     * it is served by `getStatsForHostAccommodations`.
     */
    readonly entityType: EntityTypeEnum.POST | EntityTypeEnum.EVENT;
    /**
     * Array of entity UUIDs to include. Max 100 IDs (widget cap, not bulk
     * export).
     */
    readonly entityIds: readonly string[];
    /** Rolling window for the aggregation ('7d' or '30d'). */
    readonly window: EntityViewWindow;
}

/**
 * Input for {@link EntityViewService.getAdminSummary}.
 */
export interface GetAdminSummaryInput {
    /** Authenticated actor performing the request (must have ANALYTICS_VIEW). */
    readonly actor: Actor;
    /** Rolling window for the aggregation ('7d' or '30d'). */
    readonly window: EntityViewWindow;
}

/**
 * Input for {@link EntityViewService.getAdminBatch}.
 */
export interface GetAdminBatchInput {
    /** Authenticated actor performing the request (must have ANALYTICS_VIEW). */
    readonly actor: Actor;
    /** Entity type shared by all IDs in the batch. */
    readonly entityType: TrackableEntityType;
    /**
     * Array of entity UUIDs to query. Must be non-empty and ≤ 100 items.
     * Exceeding 100 returns a VALIDATION_ERROR ServiceError.
     */
    readonly entityIds: readonly string[];
    /** Rolling window for the aggregation ('7d' or '30d'). */
    readonly window: EntityViewWindow;
}

/**
 * Input for {@link EntityViewService.getAdminTopEntities}.
 */
export interface GetAdminTopEntitiesInput {
    /** Authenticated actor performing the request (must have ANALYTICS_VIEW). */
    readonly actor: Actor;
    /** Entity type to rank by total views. */
    readonly entityType: TrackableEntityType;
    /** Rolling window in days (7 or 30). */
    readonly windowDays: number;
    /** Maximum number of entities to return. Must be in [1, 50]; defaults to 10. */
    readonly limit: number;
}

/**
 * Input for {@link EntityViewService.getAdminDailySeries}.
 */
export interface GetAdminDailySeriesInput {
    /** Authenticated actor performing the request (must have ANALYTICS_VIEW). */
    readonly actor: Actor;
    /** Rolling window in days. Fixed at 30 for V1. */
    readonly windowDays: number;
}

/**
 * Input for {@link EntityViewService.getDailySeriesForHostAccommodations}.
 *
 * The actor's own accommodation IDs are resolved internally — no `ownerId`
 * param is accepted to prevent cross-host peeking.
 */
export interface GetDailySeriesForHostAccommodationsInput {
    /** Authenticated actor performing the request (must have ACCOMMODATION_VIEW_OWN). */
    readonly actor: Actor;
    /** Rolling window for the daily series ('7d' or '30d'). */
    readonly window: EntityViewWindow;
}

/**
 * Input for {@link EntityViewService.getStatsForOwnListings} and
 * {@link EntityViewService.getDailySeriesForOwnListings} (HOS-734).
 *
 * The actor's own listing IDs are resolved internally (via
 * `VenueModel`/`ExperienceModel.findIdsByOwnerId`) — no ownerId param is
 * accepted, preventing cross-owner peeking. There is no dedicated
 * `PermissionEnum` for venue/experience "own listing" access (unlike
 * accommodation's `ACCOMMODATION_VIEW_OWN`) — ownership scoping alone is the
 * gate here, matching the existing convention of
 * `protectedListMyVenueRoute` (`VenueService.listOwn`). The former
 * route-layer plan entitlement gate was removed by HOS-1352 (transitional until
 * V3, HOS-1357), so no entitlement is checked here either.
 */
export interface GetStatsForOwnListingsInput {
    /** Authenticated actor performing the request. */
    readonly actor: Actor;
    /** Listing vertical to aggregate: VENUE or EXPERIENCE. */
    readonly entityType: EntityTypeEnum.VENUE | EntityTypeEnum.EXPERIENCE;
    /** Rolling window for the aggregation ('7d' or '30d'). */
    readonly window: EntityViewWindow;
}

/** Input for advanced statistics on one venue owned by the actor. */
export interface GetStatsForVenueInput {
    /** Authenticated listing owner. */
    readonly actor: Actor;
    /** Venue UUID. */
    readonly venueId: string;
    /** Supported advanced metrics window. */
    readonly window: '7d' | '30d' | '90d';
}

/**
 * The daily-series output item produced by
 * {@link EntityViewService.getDailySeriesForHostAccommodations}.
 *
 * Each entry represents one calendar day in the requested window.
 * `total` is the sum of deduplicated visits across all of the host's
 * accommodations for that day. Gap-filled days have `total: 0`.
 */
export interface HostViewDailySeriesOutputItem {
    /** Calendar date in 'YYYY-MM-DD' format. */
    readonly date: string;
    /** Deduplicated total visits across all owned accommodations for the day. */
    readonly total: number;
}

/**
 * Service-layer input for
 * {@link EntityViewService.getDailySeriesComparisonForOwnListing} (HOS-2184).
 *
 * The actor's ownership of `listingId` is the gate (resolved through the
 * vertical model's `findIdsByOwnerId`, which skips soft-deleted rows); there is
 * no `PermissionEnum` check, like {@link GetStatsForOwnListingsInput}.
 */
export interface GetDailySeriesComparisonForOwnListingInput {
    /** Authenticated actor performing the request. */
    readonly actor: Actor;
    /** Listing vertical. */
    readonly entityType:
        | EntityTypeEnum.ACCOMMODATION
        | EntityTypeEnum.VENUE
        | EntityTypeEnum.EXPERIENCE;
    /** The listing to read. */
    readonly listingId: string;
    /** Length of the period: '1d', '7d', '30d' or '90d'. */
    readonly window: EntityViewWindow | '1d' | '90d';
}

/**
 * Output of {@link EntityViewService.getDailySeriesComparisonForOwnListing}.
 * Both series are gap-filled, ordered by date ASC, and have exactly the same
 * length (the window's days).
 */
export interface ListingViewsComparison {
    /** The most recent `window` local days, today included. */
    readonly current: readonly HostViewDailySeriesOutputItem[];
    /**
     * The `window` local days right before `current`, or `null` when that
     * period would reach back beyond the `entity_views` retention (see
     * {@link ENTITY_VIEWS_RETENTION_DAYS}): the data no longer exists, so there
     * is nothing honest to compare against.
     */
    readonly previous: readonly HostViewDailySeriesOutputItem[] | null;
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

/**
 * Service for the `entity_views` telemetry table (SPEC-159 T-006/T-007).
 *
 * Responsibilities:
 *   - `capture` — validate and record a single anonymous view event.
 *   - `getStatsForHostAccommodations` — return view stats for all of the
 *     authenticated host's accommodations over a rolling window.
 *   - `getStatsForEditorEntities` — return view stats for a caller-supplied
 *     batch of POST or EVENT entities over a rolling window (editor dashboard).
 *
 * Does NOT extend `BaseCrudService`: `entity_views` is an append-only
 * telemetry table, not a user-facing CRUD entity. The `capture` path has no
 * actor and requires no permission check by design (rate-limiting and
 * bot-filtering are route-layer concerns).
 */
export class EntityViewService extends BaseService {
    static readonly ENTITY_NAME = 'entity_views';
    protected readonly entityName = EntityViewService.ENTITY_NAME;
    private readonly modelOverride: EntityViewModel | undefined;
    private readonly accommodationModelOverride: AccommodationModel | undefined;
    private accommodationModelLazy: AccommodationModel | undefined;
    private readonly venueModelOverride: VenueModel | undefined;
    private venueModelLazy: VenueModel | undefined;
    private readonly experienceModelOverride: ExperienceModel | undefined;
    private experienceModelLazy: ExperienceModel | undefined;
    private readonly interactionModelOverride: EntityInteractionModel | undefined;
    private interactionModelLazy: EntityInteractionModel | undefined;

    constructor(
        ctx: ServiceConfig,
        model?: EntityViewModel,
        accommodationModel?: AccommodationModel,
        venueModel?: VenueModel,
        experienceModel?: ExperienceModel,
        interactionModel?: EntityInteractionModel
    ) {
        super(ctx, EntityViewService.ENTITY_NAME);
        // IMPORTANT: do NOT dereference @repo/db exports here. The singleton
        // below is constructed at barrel import time; touching `entityViewModel`
        // or `AccommodationModelClass` in the constructor breaks every test
        // that partially mocks '@repo/db' (vitest mock proxies throw on access
        // to undefined exports). Resolution is deferred to the lazy getters.
        this.modelOverride = model;
        this.accommodationModelOverride = accommodationModel;
        this.venueModelOverride = venueModel;
        this.experienceModelOverride = experienceModel;
        this.interactionModelOverride = interactionModel;
    }

    /**
     * Lazily resolves the entity-view model: injected override or the shared
     * singleton. First dereference of `entityViewModel` happens on first
     * method call, never at import/construction time.
     */
    protected get model(): EntityViewModel {
        return this.modelOverride ?? entityViewModel;
    }

    /** Resolves the click telemetry model only when venue metrics are requested. */
    private get interactionModel(): EntityInteractionModel {
        this.interactionModelLazy ??=
            this.interactionModelOverride ?? new EntityInteractionModelClass();
        return this.interactionModelLazy;
    }

    /**
     * Lazily resolves the accommodation model used for host ownership lookups.
     * Instantiated once on first use (or the injected override).
     */
    private get accommodationModel(): AccommodationModel {
        if (!this.accommodationModelLazy) {
            this.accommodationModelLazy =
                this.accommodationModelOverride ?? new AccommodationModelClass();
        }
        return this.accommodationModelLazy;
    }

    /**
     * Lazily resolves the venue model used for owner ownership lookups
     * (HOS-734). Instantiated once on first use (or the injected override) —
     * mirrors {@link accommodationModel}.
     */
    private get venueModel(): VenueModel {
        if (!this.venueModelLazy) {
            this.venueModelLazy = this.venueModelOverride ?? new VenueModelClass();
        }
        return this.venueModelLazy;
    }

    /**
     * Lazily resolves the experience model used for owner ownership lookups
     * (HOS-734). Instantiated once on first use (or the injected override) —
     * mirrors {@link accommodationModel}.
     */
    private get experienceModel(): ExperienceModel {
        if (!this.experienceModelLazy) {
            this.experienceModelLazy = this.experienceModelOverride ?? new ExperienceModelClass();
        }
        return this.experienceModelLazy;
    }

    /**
     * Resolves the listing model for a given vertical (HOS-734).
     * Single dispatch point so `getStatsForOwnListings` and
     * `getDailySeriesForOwnListings` share the same lookup instead of
     * each re-deriving the VENUE/EXPERIENCE branch.
     */
    private listingModelFor(
        entityType: EntityTypeEnum.VENUE | EntityTypeEnum.EXPERIENCE
    ): VenueModel | ExperienceModel {
        return entityType === EntityTypeEnum.VENUE ? this.venueModel : this.experienceModel;
    }

    /**
     * Records a single view event for the given entity.
     *
     * **No permission check** — capture is an anonymous public write. The route
     * layer is responsible for rate-limiting, bot-filtering, and origin
     * validation before calling this method. See SPEC-159 §4.1 for the full
     * security rationale.
     *
     * Validates the complete payload (entityType UUID format, visitorHash
     * non-empty) via `EntityViewServiceCaptureSchema` before delegating to the
     * model. Returns a typed `ServiceOutput` so the caller never receives an
     * unhandled exception.
     *
     * @param input - The view event to record (entity type + id + server-derived fields).
     * @returns `ServiceOutput<EntityView>` — success carries the inserted row;
     *   failure carries a typed error with `VALIDATION_ERROR` or `INTERNAL_ERROR`.
     *
     * @example
     * ```ts
     * const result = await entityViewService.capture({
     *   entityType: 'ACCOMMODATION',
     *   entityId: '550e8400-e29b-41d4-a716-446655440000',
     *   visitorHash: 'a3f2b1...',
     *   isAuthenticated: false,
     * });
     * if (result.error) {
     *   // handle validation or DB error
     * }
     * ```
     */
    public async capture(input: EntityViewCaptureServiceInput): Promise<ServiceOutput<EntityView>> {
        const parseResult = EntityViewServiceCaptureSchema.safeParse(input);

        if (!parseResult.success) {
            const fieldErrors = parseResult.error.flatten().fieldErrors;
            const formErrors = parseResult.error.flatten().formErrors;

            const errorMessages: string[] = [];
            for (const [field, errors] of Object.entries(fieldErrors)) {
                if (Array.isArray(errors) && errors.length > 0) {
                    errorMessages.push(`${field}: ${errors.join(', ')}`);
                }
            }
            if (formErrors.length > 0) {
                errorMessages.push(`Form errors: ${formErrors.join(', ')}`);
            }

            const message =
                errorMessages.length > 0
                    ? `Validation failed: ${errorMessages.join('; ')}`
                    : 'Invalid input data provided.';

            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message,
                    details: {
                        fieldErrors,
                        formErrors,
                        issues: parseResult.error.issues
                        // input intentionally omitted — it contains visitorHash,
                        // which must never appear in logs or forwarded error details
                        // (privacy contract, see docs/guides/view-tracking-privacy.md)
                    }
                }
            };
        }

        const validated = parseResult.data;

        try {
            const inserted = await this.model.insertView({
                entityType: validated.entityType,
                entityId: validated.entityId,
                visitorHash: validated.visitorHash,
                isAuthenticated: validated.isAuthenticated
            });

            // The model returns SelectEntityView, whose entityType is the FULL
            // EntityTypeEnum union; EntityView narrows it to the trackable
            // subset. Build the result explicitly from the inserted row plus the
            // already-validated entityType — no cast needed.
            const entityView: EntityView = {
                id: inserted.id,
                entityType: validated.entityType,
                entityId: inserted.entityId,
                visitorHash: inserted.visitorHash,
                isAuthenticated: inserted.isAuthenticated,
                viewedAt: inserted.viewedAt
            };

            this.logger.info(
                {
                    entityType: validated.entityType,
                    entityId: validated.entityId,
                    isAuthenticated: validated.isAuthenticated
                },
                'entity_views capture recorded'
            );

            return { data: entityView };
        } catch (error) {
            const message =
                error instanceof Error
                    ? `Failed to record view: ${error.message}`
                    : 'Failed to record view: unknown error';

            this.logger.error(
                {
                    error,
                    entityType: validated.entityType,
                    entityId: validated.entityId,
                    isAuthenticated: validated.isAuthenticated
                    // visitorHash intentionally omitted — privacy contract
                },
                'entity_views capture failed'
            );

            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message,
                    details: error
                }
            };
        }
    }

    // -------------------------------------------------------------------------
    // T-007: Aggregation methods (require authenticated actor)
    // -------------------------------------------------------------------------

    /**
     * Returns view-count statistics for every accommodation owned by the actor.
     *
     * **Permission:** `ACCOMMODATION_VIEW_OWN`. `actor.id` is used to resolve
     * owned IDs — no `ownerId` param is accepted (anti-peeking).
     *
     * **Zero-view normalization:** DB omits entities with no rows in the window;
     * this method adds them back as `{ unique: 0, total: 0 }`.
     *
     * @param input - Actor + rolling window.
     * @returns One `EntityViewStats` entry per owned accommodation.
     */
    public async getStatsForHostAccommodations(
        input: GetStatsForHostAccommodationsInput
    ): Promise<ServiceOutput<EntityViewStats[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getStatsForHostAccommodations',
            input: { actor, ...params },
            schema: GetStatsForHostAccommodationsSchema,
            execute: async (validated, validatedActor) => {
                if (!hasPermission(validatedActor, PermissionEnum.ACCOMMODATION_VIEW_OWN)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ACCOMMODATION_VIEW_OWN required to view accommodation stats'
                    );
                }

                const ownedIds = await this.accommodationModel.findIdsByOwnerId(validatedActor.id);

                if (ownedIds.length === 0) {
                    return [];
                }

                const windowDays = WINDOW_DAYS[validated.window];
                const modelStats = await this.model.getStatsForEntities({
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    entityIds: ownedIds,
                    windowDays
                });

                return normalizeStats(ownedIds, modelStats);
            }
        });
    }

    /**
     * Returns view-count statistics for a caller-supplied batch of POST or EVENT
     * entities (editor dashboard widget).
     *
     * **Permissions:** `POST_VIEW_ALL` for POST, `EVENT_VIEW_ALL` for EVENT.
     * ACCOMMODATION is rejected — use `getStatsForHostAccommodations` instead.
     *
     * **entityIds cap:** Max 100 IDs — prevents widget calls from becoming bulk
     * exports (SPEC-159 §5).
     *
     * @param input - Actor, entity type, entity IDs (≤100), and rolling window.
     * @returns One `EntityViewStats` entry per requested ID (zero-view included).
     */
    public async getStatsForEditorEntities(
        input: GetStatsForEditorEntitiesInput
    ): Promise<ServiceOutput<EntityViewStats[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getStatsForEditorEntities',
            input: { actor, ...params },
            schema: GetStatsForEditorEntitiesSchema,
            execute: async (validated, validatedActor) => {
                const requiredPermission =
                    validated.entityType === 'POST'
                        ? PermissionEnum.POST_VIEW_ALL
                        : PermissionEnum.EVENT_VIEW_ALL;

                if (!hasPermission(validatedActor, requiredPermission)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        `Permission denied: ${requiredPermission} required to view ${validated.entityType} stats`
                    );
                }

                const windowDays = WINDOW_DAYS[validated.window];
                const modelStats = await this.model.getStatsForEntities({
                    entityType: validated.entityType,
                    entityIds: validated.entityIds,
                    windowDays
                });

                return normalizeStats(validated.entityIds, modelStats);
            }
        });
    }

    // -------------------------------------------------------------------------
    // SPEC-197: Admin aggregation methods (require ANALYTICS_VIEW permission)
    // -------------------------------------------------------------------------

    /**
     * Returns platform-wide view totals per entity type for a given window.
     *
     * **Permission:** `ANALYTICS_VIEW`.
     *
     * **Zero-fill guarantee:** The result always contains exactly three items —
     * one per trackable entity type (ACCOMMODATION, POST, EVENT). Entity types
     * absent from the model result (zero views in the window) are zero-filled.
     *
     * @param input - Actor and rolling window ('7d' or '30d').
     * @returns Array of three `AdminSummaryTotalsRow` items, one per entity type.
     *
     * @example
     * ```ts
     * const result = await entityViewService.getAdminSummary({ actor, window: '30d' });
     * if (!result.error) {
     *   // result.data has exactly 3 items
     * }
     * ```
     */
    public async getAdminSummary(
        input: GetAdminSummaryInput
    ): Promise<ServiceOutput<AdminSummaryTotalsRow[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getAdminSummary',
            input: { actor, ...params },
            schema: GetAdminSummarySchema,
            execute: async (validated, validatedActor) => {
                if (!hasPermission(validatedActor, PermissionEnum.ANALYTICS_VIEW)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ANALYTICS_VIEW required to access admin view summary'
                    );
                }

                const windowDays = WINDOW_DAYS[validated.window];
                const rows = await this.model.getAdminSummaryTotals({ windowDays });
                return normalizeAdminSummary(rows);
            }
        });
    }

    /**
     * Returns view-count statistics for a caller-supplied batch of entity IDs.
     *
     * **Permission:** `ANALYTICS_VIEW`.
     *
     * **entityIds cap:** Max 100 IDs. Exceeding this limit returns a
     * `VALIDATION_ERROR` ServiceError before the model is called.
     *
     * **Zero-fill guarantee:** Every requested entity ID appears in the result.
     * IDs absent from the model result (zero views) are zero-filled.
     *
     * @param input - Actor, entity type, entity IDs (≤100), and rolling window.
     * @returns One `EntityViewStats` entry per requested ID.
     *
     * @example
     * ```ts
     * const result = await entityViewService.getAdminBatch({
     *   actor,
     *   entityType: 'ACCOMMODATION',
     *   entityIds: ['uuid1', 'uuid2'],
     *   window: '30d',
     * });
     * ```
     */
    public async getAdminBatch(
        input: GetAdminBatchInput
    ): Promise<ServiceOutput<EntityViewStats[]>> {
        const { actor, ...params } = input;

        // Validate the 100-item cap before runWithLoggingAndValidation so the
        // error is typed as VALIDATION_ERROR and not wrapped as INTERNAL_ERROR.
        if (params.entityIds.length > 100) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'entityIds must contain at most 100 items',
                    details: { count: params.entityIds.length, max: 100 }
                }
            };
        }

        return this.runWithLoggingAndValidation({
            methodName: 'getAdminBatch',
            input: { actor, ...params },
            schema: GetAdminBatchSchema,
            execute: async (validated, validatedActor) => {
                if (!hasPermission(validatedActor, PermissionEnum.ANALYTICS_VIEW)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ANALYTICS_VIEW required to access admin batch stats'
                    );
                }

                const windowDays = WINDOW_DAYS[validated.window];
                const modelStats = await this.model.getStatsForEntities({
                    entityType: validated.entityType,
                    entityIds: validated.entityIds,
                    windowDays
                });

                return normalizeStats(validated.entityIds, modelStats);
            }
        });
    }

    /**
     * Returns the top-N most-viewed entities for a given entity type and window.
     *
     * **Permission:** `ANALYTICS_VIEW`.
     *
     * **limit cap:** Max 50. Exceeding this limit returns a `VALIDATION_ERROR`
     * ServiceError before the model is called.
     *
     * @param input - Actor, entity type, windowDays, and limit (≤50, default 10).
     * @returns Array of `EntityViewStats` ordered by `total DESC`, length ≤ limit.
     *
     * @example
     * ```ts
     * const result = await entityViewService.getAdminTopEntities({
     *   actor,
     *   entityType: 'POST',
     *   windowDays: 30,
     *   limit: 10,
     * });
     * ```
     */
    public async getAdminTopEntities(
        input: GetAdminTopEntitiesInput
    ): Promise<ServiceOutput<EntityViewStats[]>> {
        const { actor, ...params } = input;

        // Validate the 50-item cap before runWithLoggingAndValidation.
        if (params.limit > 50) {
            return {
                error: {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'limit must be at most 50',
                    details: { limit: params.limit, max: 50 }
                }
            };
        }

        return this.runWithLoggingAndValidation({
            methodName: 'getAdminTopEntities',
            input: { actor, ...params },
            schema: GetAdminTopEntitiesSchema,
            execute: async (validated, validatedActor) => {
                if (!hasPermission(validatedActor, PermissionEnum.ANALYTICS_VIEW)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ANALYTICS_VIEW required to access admin top entities'
                    );
                }

                return this.model.getTopViewedEntities({
                    entityType: validated.entityType,
                    windowDays: validated.windowDays,
                    limit: validated.limit
                });
            }
        });
    }

    /**
     * Returns the 30-day daily view-count series grouped by entity type,
     * gap-filled to exactly 90 rows (3 entity types × 30 days).
     *
     * **Permission:** `ANALYTICS_VIEW`.
     *
     * **Gap-fill semantics:** For any (date, entityType) pair absent from the
     * model result, the service emits `{ date, entityType, total: 0 }`. The
     * date range is the last `windowDays` calendar days in UTC, matching the
     * `DATE_TRUNC('day', viewed_at)` bucketing used by the SQL query.
     *
     * @param input - Actor and windowDays (fixed at 30 for V1).
     * @returns Exactly 90 `DailySeriesRow` items ordered by date ASC, entityType ASC.
     *
     * @example
     * ```ts
     * const result = await entityViewService.getAdminDailySeries({ actor, windowDays: 30 });
     * if (!result.error) {
     *   // result.data.length === 90
     * }
     * ```
     */
    public async getAdminDailySeries(
        input: GetAdminDailySeriesInput
    ): Promise<ServiceOutput<DailySeriesRow[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getAdminDailySeries',
            input: { actor, ...params },
            schema: GetAdminDailySeriesSchema,
            execute: async (validated, validatedActor) => {
                if (!hasPermission(validatedActor, PermissionEnum.ANALYTICS_VIEW)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ANALYTICS_VIEW required to access admin daily series'
                    );
                }

                const modelRows = await this.model.getDailySeries({
                    windowDays: validated.windowDays
                });
                return gapFillDailySeries(modelRows, validated.windowDays);
            }
        });
    }

    // -------------------------------------------------------------------------
    // SPEC-207: Per-host daily series (require ACCOMMODATION_VIEW_OWN permission)
    // -------------------------------------------------------------------------

    /**
     * Returns a gap-filled daily view-count series for all accommodations owned
     * by the authenticated host over a rolling window (7 or 30 days).
     *
     * **Permission:** `ACCOMMODATION_VIEW_OWN`. `actor.id` is used to resolve
     * owned IDs — no `ownerId` param is accepted (anti-peeking).
     *
     * **Aggregation:** totals are summed across ALL of the host's accommodations
     * per day, producing a single series (NOT split by accommodation or entity
     * type). This is the data shape expected by the web host-dashboard trend
     * chart.
     *
     * **Gap-fill semantics:** For any calendar day absent from the model result
     * (no views that day), the service emits `{ date, total: 0 }`. The date
     * range is the last `windowDays` calendar days in UTC, matching the SQL
     * `DATE_TRUNC('day', viewed_at)` bucketing. If the host owns zero
     * accommodations, an all-zero gap-filled series is returned immediately
     * without a model call.
     *
     * @param input - Actor + rolling window ('7d' or '30d').
     * @returns Gap-filled array of exactly `windowDays` items ordered by date ASC.
     *
     * @example
     * ```ts
     * const result = await entityViewService.getDailySeriesForHostAccommodations({
     *   actor,
     *   window: '30d',
     * });
     * if (!result.error) {
     *   // result.data.length === 30, dates are consecutive
     * }
     * ```
     */
    public async getDailySeriesForHostAccommodations(
        input: GetDailySeriesForHostAccommodationsInput
    ): Promise<ServiceOutput<HostViewDailySeriesOutputItem[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getDailySeriesForHostAccommodations',
            input: { actor, ...params },
            schema: GetDailySeriesForHostAccommodationsSchema,
            execute: async (validated, validatedActor) => {
                if (!hasPermission(validatedActor, PermissionEnum.ACCOMMODATION_VIEW_OWN)) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ACCOMMODATION_VIEW_OWN required to view accommodation daily series'
                    );
                }

                const windowDays = WINDOW_DAYS[validated.window];
                const ownedIds = await this.accommodationModel.findIdsByOwnerId(validatedActor.id);

                // Zero-accommodation host: return a fully gap-filled all-zero series
                // without making any model call for view data.
                if (ownedIds.length === 0) {
                    return gapFillHostDailySeries([], windowDays);
                }

                const modelRows = await this.model.getDailySeriesForEntityIds({
                    entityType: EntityTypeEnum.ACCOMMODATION,
                    windowDays,
                    entityIds: ownedIds
                });

                return gapFillHostDailySeries(modelRows, windowDays);
            }
        });
    }

    // -------------------------------------------------------------------------
    // HOS-734: listing vertical aggregation methods (venue / EXPERIENCE)
    // -------------------------------------------------------------------------

    /**
     * Returns advanced views and click metrics for one owned venue.
     *
     * @param input - Actor, owned venue id and rolling window.
     * @returns Gap-filled venue metrics with all click channels represented.
     */
    public async getStatsForVenue(
        input: GetStatsForVenueInput
    ): Promise<ServiceOutput<VenueListingStats>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getStatsForVenue',
            input: { actor, ...params },
            schema: GetStatsForVenueSchema,
            execute: async (validated, validatedActor) => {
                const ownedIds = await this.venueModel.findIdsByOwnerId(validatedActor.id);
                if (!ownedIds.includes(validated.venueId)) {
                    throw entityNotFoundError({ entityName: 'venue' });
                }

                const windowDays = VENUE_STATS_WINDOW_DAYS[validated.window];
                const [viewStats, dailyRows, clickStats] = await Promise.all([
                    this.model.getStatsForEntities({
                        entityType: EntityTypeEnum.VENUE,
                        entityIds: [validated.venueId],
                        windowDays
                    }),
                    this.model.getDailySeriesForEntityIds({
                        entityType: EntityTypeEnum.VENUE,
                        entityIds: [validated.venueId],
                        windowDays
                    }),
                    this.interactionModel.getClickStatsForEntity({
                        entityType: EntityTypeEnum.VENUE,
                        entityId: validated.venueId,
                        windowDays
                    })
                ]);

                const views = viewStats[0] ?? { unique: 0, total: 0 };
                const dailyViews = gapFillHostDailySeries(dailyRows, windowDays);
                const empty = { unique: 0, total: 0 };
                const byKind = {
                    PHONE_CLICK: { ...empty },
                    MAP_CLICK: { ...empty },
                    WEBSITE_CLICK: { ...empty },
                    INSTAGRAM_CLICK: { ...empty },
                    TICKET_CLICK: { ...empty },
                    WHATSAPP_CLICK: { ...empty }
                };
                for (const row of clickStats.byKind) {
                    const key = row.kind as keyof typeof byKind;
                    if (key in byKind) {
                        byKind[key].unique += row.unique;
                        byKind[key].total += row.total;
                    }
                }
                const total = Object.values(byKind).reduce((sum, count) => sum + count.total, 0);
                const clickRate =
                    views.total === 0
                        ? null
                        : Math.min(1, clickStats.visitsWithClick / views.total);

                return {
                    window: validated.window,
                    views: { unique: views.unique, total: views.total },
                    dailyViews,
                    clicks: { total, byKind },
                    clickRate
                } satisfies VenueListingStats;
            }
        });
    }

    /**
     * Returns view-count statistics for every venue or experience listing
     * owned by the actor (SPEC-159's "basic stats" extended to listing —
     * HOS-734).
     *
     * **Ownership, not a `PermissionEnum`:** unlike
     * `getStatsForHostAccommodations`, there is no venue/experience "view
     * own" permission — `actor.id` resolving owned IDs IS the security
     * boundary, matching `protectedListMyvenueRoute`'s existing
     * convention. The former route-layer plan entitlement gate was removed by
     * HOS-1352 (transitional until V3, HOS-1357); no entitlement is checked
     * here either.
     *
     * **Zero-view normalization:** DB omits entities with no rows in the window;
     * this method adds them back as `{ unique: 0, total: 0 }`.
     *
     * @param input - Actor + listing vertical (venue/EXPERIENCE) + rolling window.
     * @returns One `EntityViewStats` entry per owned listing.
     */
    public async getStatsForOwnListings(
        input: GetStatsForOwnListingsInput
    ): Promise<ServiceOutput<EntityViewStats[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getStatsForOwnListings',
            input: { actor, ...params },
            schema: GetStatsForOwnListingsSchema,
            execute: async (validated, validatedActor) => {
                const ownedIds = await this.listingModelFor(validated.entityType).findIdsByOwnerId(
                    validatedActor.id
                );

                if (ownedIds.length === 0) {
                    return [];
                }

                const windowDays = WINDOW_DAYS[validated.window];
                const modelStats = await this.model.getStatsForEntities({
                    entityType: validated.entityType,
                    entityIds: ownedIds,
                    windowDays
                });

                return normalizeStats(ownedIds, modelStats);
            }
        });
    }

    /**
     * Returns view-count statistics for every listing the actor owns in one
     * vertical, over the Argentina calendar days `from`..`to` (both inclusive),
     * as ONE aggregation (HOS-2371), so `unique` is distinct visitors over the
     * whole range, not a per-day sum.
     *
     * **Authorization:** accommodations need `ACCOMMODATION_VIEW_OWN` (like
     * {@link getStatsForHostAccommodations}); venues and experiences are gated
     * by ownership alone (like {@link getStatsForOwnListings}). `actor.id`
     * resolves the owned ids; no owner id is accepted.
     *
     * **Retention:** a range starting before the oldest day still kept
     * ({@link ENTITY_VIEWS_RETENTION_DAYS}) is rejected with
     * `VALIDATION_ERROR` naming that day; it never answers a smaller number.
     *
     * **Zero-view normalization:** owned listings without views are added back
     * as `{ unique: 0, total: 0 }`.
     *
     * @param input - Actor, vertical and the inclusive local day range.
     * @returns One `EntityViewStats` entry per owned listing.
     */
    public async getStatsForOwnListingsInRange(
        input: GetStatsForOwnListingsInRangeInput
    ): Promise<ServiceOutput<EntityViewStats[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getStatsForOwnListingsInRange',
            input: { actor, ...params },
            schema: GetStatsForOwnListingsInRangeSchema,
            execute: async (validated, validatedActor) => {
                if (
                    validated.entityType === EntityTypeEnum.ACCOMMODATION &&
                    !hasPermission(validatedActor, PermissionEnum.ACCOMMODATION_VIEW_OWN)
                ) {
                    throw new ServiceError(
                        ServiceErrorCode.FORBIDDEN,
                        'Permission denied: ACCOMMODATION_VIEW_OWN required to view accommodation stats'
                    );
                }
                if (validated.from > validated.to) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `Invalid range: from ${validated.from} is after to ${validated.to}`
                    );
                }
                const oldest = getOldestRetainedViewDate({
                    retentionDays: ENTITY_VIEWS_RETENTION_DAYS,
                    now: validated.now ?? new Date()
                });
                if (validated.from < oldest) {
                    throw new ServiceError(
                        ServiceErrorCode.VALIDATION_ERROR,
                        `Views are only kept for ${ENTITY_VIEWS_RETENTION_DAYS} days: the oldest day available is ${oldest}`
                    );
                }

                const ownerModel =
                    validated.entityType === EntityTypeEnum.ACCOMMODATION
                        ? this.accommodationModel
                        : this.listingModelFor(validated.entityType);
                const ownedIds = await ownerModel.findIdsByOwnerId(validatedActor.id);
                if (ownedIds.length === 0) {
                    return [];
                }

                const modelStats = await this.model.getStatsForEntitiesInRange({
                    entityType: validated.entityType,
                    entityIds: ownedIds,
                    from: getUtcInstantForLocalMidnight({ date: validated.from }),
                    toExclusive: getUtcInstantForLocalMidnight({
                        date: nextLocalDate(validated.to)
                    })
                });

                return normalizeStats(ownedIds, modelStats);
            }
        });
    }

    /**
     * Returns a gap-filled daily view-count series for every venue or
     * experience listing owned by the actor (HOS-734). Mirrors
     * {@link getDailySeriesForHostAccommodations}.
     *
     * See {@link getStatsForOwnListings} for the ownership/entitlement
     * split rationale — identical here.
     *
     * @param input - Actor + listing vertical (venue/EXPERIENCE) + rolling window.
     * @returns Gap-filled array of exactly `windowDays` items ordered by date ASC.
     */
    public async getDailySeriesForOwnListings(
        input: GetStatsForOwnListingsInput
    ): Promise<ServiceOutput<HostViewDailySeriesOutputItem[]>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getDailySeriesForOwnListings',
            input: { actor, ...params },
            schema: GetStatsForOwnListingsSchema,
            execute: async (validated, validatedActor) => {
                const windowDays = WINDOW_DAYS[validated.window];
                const ownedIds = await this.listingModelFor(validated.entityType).findIdsByOwnerId(
                    validatedActor.id
                );

                // Zero-listing owner: return a fully gap-filled all-zero series
                // without making any model call for view data.
                if (ownedIds.length === 0) {
                    return gapFillHostDailySeries([], windowDays);
                }

                const modelRows = await this.model.getDailySeriesForEntityIds({
                    entityType: validated.entityType,
                    windowDays,
                    entityIds: ownedIds
                });

                return gapFillHostDailySeries(modelRows, windowDays);
            }
        });
    }

    // -------------------------------------------------------------------------
    // HOS-2184: per-listing series with previous-period comparison
    // -------------------------------------------------------------------------

    /**
     * Returns the daily view series of ONE listing the actor owns, for the
     * rolling window and for the equally long period right before it, so a
     * caller can compare them (HOS-2184 `get_listing_stats`).
     *
     * One model query covers both periods (`2 * window` days, within the
     * 120-day retention of `entity_views`); the gap-filled result is then split
     * in two. For the 90-day window the previous period would reach back 180
     * days, past the retention, so only the current window is queried and
     * `previous` is `null`. Both periods use the same local-calendar-day bucketing as
     * {@link getDailySeriesForOwnListings}, so their totals are comparable.
     *
     * **Ownership:** the listing must be among the actor's own, non-deleted
     * listings of that vertical. Anything else (missing, foreign, soft-deleted)
     * answers the same NOT_FOUND, so the reply never tells whether an id
     * exists. No `PermissionEnum` is checked, as for the other owner-listing
     * view reads.
     *
     * @param input - Actor, vertical, listing id and window.
     * @returns The `current` and `previous` daily series.
     */
    public async getDailySeriesComparisonForOwnListing(
        input: GetDailySeriesComparisonForOwnListingInput
    ): Promise<ServiceOutput<ListingViewsComparison>> {
        const { actor, ...params } = input;
        return this.runWithLoggingAndValidation({
            methodName: 'getDailySeriesComparisonForOwnListing',
            input: { actor, ...params },
            schema: GetDailySeriesComparisonForOwnListingSchema,
            execute: async (validated, validatedActor) => {
                const ownerModel =
                    validated.entityType === EntityTypeEnum.ACCOMMODATION
                        ? this.accommodationModel
                        : this.listingModelFor(validated.entityType);
                const ownedIds = await ownerModel.findIdsByOwnerId(validatedActor.id);
                if (!ownedIds.includes(validated.listingId)) {
                    throw entityNotFoundError({ entityName: 'listing' });
                }

                const windowDays = LISTING_COMPARISON_WINDOW_DAYS[validated.window];
                // The previous period is read only while it still exists.
                const withPrevious = windowDays * 2 <= ENTITY_VIEWS_RETENTION_DAYS;
                const queriedDays = withPrevious ? windowDays * 2 : windowDays;
                const modelRows = await this.model.getDailySeriesForEntityIds({
                    entityType: validated.entityType,
                    windowDays: queriedDays,
                    entityIds: [validated.listingId]
                });
                const series = gapFillHostDailySeries(modelRows, queriedDays);

                return {
                    previous: withPrevious ? series.slice(0, windowDays) : null,
                    current: series.slice(withPrevious ? windowDays : 0)
                };
            }
        });
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Normalizes model stats to guarantee every requested entity ID appears in the
 * result, inserting `{ unique: 0, total: 0 }` for IDs absent from the DB query
 * result (zero-view entities are omitted by the model per its contract).
 *
 * @param requestedIds - Full list of entity IDs that should appear in output.
 * @param modelStats - Partial list returned by the DB (omits zero-view entities).
 * @returns Complete list with one entry per requested ID.
 */
function normalizeStats(
    requestedIds: readonly string[],
    modelStats: readonly EntityViewStats[]
): EntityViewStats[] {
    const statsMap = new Map<string, EntityViewStats>(modelStats.map((s) => [s.entityId, s]));
    return requestedIds.map((id) => statsMap.get(id) ?? { entityId: id, unique: 0, total: 0 });
}

/** The calendar day after `date` (`YYYY-MM-DD`), by integer arithmetic anchored at UTC. */
function nextLocalDate(date: string): string {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(Date.UTC(year ?? 0, (month ?? 1) - 1, (day ?? 1) + 1))
        .toISOString()
        .slice(0, 10);
}

/** All trackable entity types, in stable order for zero-fill iteration. */
const TRACKABLE_ENTITY_TYPES: readonly TrackableEntityType[] = [
    EntityTypeEnum.ACCOMMODATION,
    EntityTypeEnum.POST,
    EntityTypeEnum.EVENT
];

/**
 * Normalizes admin summary rows to guarantee all three entity types are present.
 * Model rows absent from the DB result (zero views) are zero-filled.
 *
 * @param modelRows - Partial array from `getAdminSummaryTotals` (may omit types).
 * @returns Array of exactly three rows, one per trackable entity type.
 */
function normalizeAdminSummary(
    modelRows: readonly AdminSummaryTotalsRow[]
): AdminSummaryTotalsRow[] {
    const rowMap = new Map<TrackableEntityType, AdminSummaryTotalsRow>(
        modelRows.map((r) => [r.entityType, r])
    );
    return TRACKABLE_ENTITY_TYPES.map(
        (entityType) => rowMap.get(entityType) ?? { entityType, unique: 0, total: 0 }
    );
}

/**
 * Gap-fills a daily series result so that every (date, entityType) combination
 * in the last `windowDays` LOCAL calendar days (`MARKET_TIMEZONE`) has an
 * entry.
 *
 * The date range is generated via {@link getLocalDayWindow} to match the
 * `DATE_TRUNC('day', viewed_at AT TIME ZONE MARKET_TIMEZONE)` bucketing used
 * by the model SQL query (HOS-1169 — both sides MUST derive "today" and "N
 * days ago" from the same helper, or the fill produces gaps/duplicates).
 * "Today" is the current local date; the range includes `windowDays` dates:
 * from `today - (windowDays - 1) days` through `today` inclusive (so a
 * 30-day window yields exactly 30 distinct dates).
 *
 * Missing (date, entityType) pairs are emitted as `{ date, entityType, total: 0 }`.
 *
 * @param modelRows - Rows returned by `getDailySeries` (only days with data).
 * @param windowDays - Number of calendar days in the window (always 30 for V1).
 * @returns Gap-filled array of exactly `windowDays * 3` rows ordered by date ASC,
 *   entityType ASC.
 */
function gapFillDailySeries(
    modelRows: readonly DailySeriesRow[],
    windowDays: number
): DailySeriesRow[] {
    // Build a lookup keyed by "date|entityType" for O(1) access.
    const rowMap = new Map<string, DailySeriesRow>(
        modelRows.map((r) => [`${r.date}|${r.entityType}`, r])
    );

    const { dates } = getLocalDayWindow({ windowDays });

    const result: DailySeriesRow[] = [];

    for (const dateStr of dates) {
        for (const entityType of TRACKABLE_ENTITY_TYPES) {
            const key = `${dateStr}|${entityType}`;
            result.push(rowMap.get(key) ?? { date: dateStr, entityType, total: 0 });
        }
    }

    return result;
}

/**
 * Gap-fills a per-host daily series result so that every LOCAL calendar day
 * (`MARKET_TIMEZONE`) in the last `windowDays` days has an entry, even if no
 * views were recorded.
 *
 * The date range is generated via {@link getLocalDayWindow} to match the
 * `DATE_TRUNC('day', viewed_at AT TIME ZONE MARKET_TIMEZONE)` bucketing used
 * by the model SQL query (HOS-1169). "Today" is the current local date; the
 * range includes `windowDays` dates: from `today - (windowDays - 1)` through
 * `today` inclusive.
 *
 * Missing days are emitted as `{ date, total: 0 }`.
 *
 * @param modelRows - Rows returned by `getDailySeriesForEntityIds` (only days with data).
 * @param windowDays - Number of calendar days in the window (7 or 30 for V1).
 * @returns Gap-filled array of exactly `windowDays` items ordered by date ASC.
 */
function gapFillHostDailySeries(
    modelRows: readonly HostDailySeriesRow[],
    windowDays: number
): HostViewDailySeriesOutputItem[] {
    // Build a lookup keyed by 'YYYY-MM-DD' for O(1) access.
    const rowMap = new Map<string, number>(modelRows.map((r) => [r.date, r.total]));

    const { dates } = getLocalDayWindow({ windowDays });

    const result: HostViewDailySeriesOutputItem[] = [];

    for (const dateStr of dates) {
        result.push({ date: dateStr, total: rowMap.get(dateStr) ?? 0 });
    }

    return result;
}

// ---------------------------------------------------------------------------
// Singleton
// ---------------------------------------------------------------------------

/**
 * Singleton instance of {@link EntityViewService} for use across the application.
 * Mirrors the convention established in every other service file (e.g.,
 * `AppLogEntryService`, `CronRunService`).
 */
export const entityViewService = new EntityViewService({});
