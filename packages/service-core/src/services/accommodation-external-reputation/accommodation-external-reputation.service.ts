/**
 * AccommodationExternalReputationService (SPEC-237 T-007, updated SPEC-250 Phase 4)
 *
 * Stateless-helper service (does NOT extend BaseCrudService) for the three
 * higher-level operations on external reputation data:
 *
 * - {@link refresh}: iterate enabled listings, call adapters with inline/async split,
 *   upsert cache rows or enqueue Apify runs (SPEC-250 Phase 4).
 * - {@link listForDisplay}: assemble the public-detail-page reputation block,
 *   applying master toggle, per-platform toggle filtering, and Google snippet TTL.
 * - {@link disableReputation}: admin takedown that silences all listing toggles.
 *
 * @module services/accommodation-external-reputation/accommodation-external-reputation.service
 */

import type {
    AccommodationExternalListingModel,
    AccommodationExternalReputationModel,
    AccommodationModel
} from '@repo/db';
import { ExternalReputationParentModel, withTransaction } from '@repo/db';
import type {
    AccommodationExternalListing,
    AccommodationExternalReputation,
    ExternalReputationBlock,
    ReputationTarget
} from '@repo/schemas';
import {
    buildExternalReputationBlock,
    type ExternalFetchStatus,
    type ExternalPlatformEnum,
    type ExternalReputationRunStatus,
    ServiceErrorCode
} from '@repo/schemas';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { ServiceError } from '../../types/index.js';
import { logError } from '../../utils/logging.js';
import { hasPermission } from '../../utils/permission.js';
import { serviceLogger } from '../../utils/service-logger.js';
import type { ReputationFailureCode } from './adapters/adapter.types.js';
import type { ReputationAdapterCredentials } from './adapters/index.js';
import { getReputationAdapter } from './adapters/index.js';
import { isWorkingReputationResult } from './is-working-reputation-result.js';
import {
    assertReputationEdit,
    REPUTATION_PERMISSIONS,
    reputationParentNotFound,
    reputationScope
} from './reputation-scope.js';

/**
 * Maps an adapter's {@link ReputationFailureCode} onto the persisted
 * `fetch_status` vocabulary.
 *
 * `null` — the adapter reached the platform — is the ONLY input that yields
 * `'ok'`. Before H-132 every inline run was recorded as `'ok'` regardless, so
 * an adapter that never issued a request was indistinguishable from a place
 * with no reviews.
 *
 * @param failureCode - The adapter's failure code, or `null` on success.
 * @returns The `fetch_status` value to persist.
 */
const failureCodeToFetchStatus = (
    failureCode: ReputationFailureCode | null
): ExternalFetchStatus => {
    if (failureCode === null) {
        return 'ok';
    }
    return failureCode === 'not_found' ? 'not_found' : 'error';
};

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

/**
 * Per-platform status summary returned by {@link AccommodationExternalReputationService.getRefreshStatus}.
 *
 * Contains the raw run state and latest data quality fields for a single platform.
 * This is an internal-only view — it includes `runStatus` which is never exposed
 * on public block schemas.
 */
export interface PlatformRefreshStatus {
    /** Current async run state ('idle' | 'pending' | 'running'). Internal only. */
    readonly runStatus: ExternalReputationRunStatus;
    /** Outcome of the last completed fetch ('ok' | 'blocked' | 'not_found' | 'error'). */
    readonly fetchStatus: ExternalFetchStatus;
    /** Numeric rating from the platform, or null when unavailable. */
    readonly rating: number | null | undefined;
    /** Total review count from the platform, or null when unavailable. */
    readonly reviewsCount: number | null | undefined;
    /** ISO 8601 timestamp of the last successful aggregate fetch, or null. */
    readonly aggregateFetchedAt: string | null;
}

/**
 * Result returned by {@link AccommodationExternalReputationService.getRefreshStatus}.
 *
 * Provides a lightweight per-platform snapshot used by the owner panel's polling
 * hook to decide whether to keep polling or stop.
 */
export interface RefreshStatusResult {
    /**
     * Per-platform status map.
     * Only platforms that have at least one reputation row are included.
     */
    readonly platforms: Partial<Record<ExternalPlatformEnum, PlatformRefreshStatus>>;
    /**
     * True when every platform's runStatus is 'idle' (no active Apify runs).
     * The UI polling hook should stop when this is true.
     */
    readonly allSettled: boolean;
}

/**
 * Describes a single platform fetch failure captured during {@link refresh}.
 */
export interface RefreshFailureEntry {
    /** The platform that errored. */
    readonly platform: ExternalPlatformEnum;
    /** Error message from the adapter or DB. */
    readonly error: string;
}

/**
 * Result returned by {@link AccommodationExternalReputationService.refresh}
 * (SPEC-250 Phase 4 — inline/async split).
 *
 * Platforms are categorised into three buckets:
 * - `inlineSucceeded`: resolved synchronously (Google JSON-LD, Booking JSON-LD fast path).
 * - `enqueuedAsync`: an Apify actor run was successfully started (Booking Apify path, Airbnb).
 * - `inlineFailed`: inline fetch failed AND async enqueue either was unavailable or failed.
 *
 * AC-2.3: partial failure is the expected model — one platform erroring must
 * NOT prevent other platforms from being refreshed.
 */
export interface RefreshResult {
    /**
     * Platforms that resolved inline and whose data has been persisted immediately.
     * The caller can present these as "updated now".
     */
    readonly inlineSucceeded: readonly ExternalPlatformEnum[];
    /**
     * Platforms for which an Apify actor run was successfully enqueued.
     * The DB rows for these platforms have `run_status = 'pending'`.
     * Results will appear after the polling cron resolves the runs.
     */
    readonly enqueuedAsync: readonly ExternalPlatformEnum[];
    /**
     * Platforms that could not be resolved either inline or via async enqueue.
     * Their DB rows have been updated with `fetch_status = 'error'`.
     */
    readonly inlineFailed: readonly RefreshFailureEntry[];
}

// ---------------------------------------------------------------------------
// Rate-limit helpers
// ---------------------------------------------------------------------------

/**
 * Parses a rate-limit string of the form `"N/S"` (N requests per S seconds).
 *
 * @param raw - Rate-limit string, e.g. `"1/600"`.
 * @returns Parsed `{ maxRequests, windowSeconds }`, or `null` when the string
 *   is not parseable (rate limiting is then skipped).
 *
 * @example
 * ```ts
 * parseRateLimit('1/600') // { maxRequests: 1, windowSeconds: 600 }
 * ```
 */
function parseRateLimit(raw: string): { maxRequests: number; windowSeconds: number } | null {
    const parts = raw.split('/');
    if (parts.length !== 2) return null;
    const maxRequests = Number.parseInt(parts[0] ?? '', 10);
    const windowSeconds = Number.parseInt(parts[1] ?? '', 10);
    if (
        Number.isNaN(maxRequests) ||
        Number.isNaN(windowSeconds) ||
        maxRequests < 1 ||
        windowSeconds < 1
    ) {
        return null;
    }
    return { maxRequests, windowSeconds };
}

/**
 * Returns `true` when the last fetch for the accommodation is within the
 * rate-limit window.
 *
 * @param lastFetchedAt - Timestamp of the last aggregate fetch (`null` → never fetched).
 * @param windowSeconds - Rate-limit window in seconds.
 * @returns `true` when re-fetch is blocked (too soon); `false` when allowed.
 */
function isRateLimited(lastFetchedAt: Date | null | undefined, windowSeconds: number): boolean {
    if (lastFetchedAt == null) return false;
    const elapsed = (Date.now() - lastFetchedAt.getTime()) / 1000;
    return elapsed < windowSeconds;
}

// ---------------------------------------------------------------------------
// Permission helpers
// ---------------------------------------------------------------------------

/**
 * Asserts that the actor can update the given accommodation (by ownership or
 * by admin `UPDATE_ANY`), resolving the ownerId from the accommodation model.
 *
 * @throws {ServiceError} NOT_FOUND if the accommodation is missing or deleted.
 * @throws {ServiceError} FORBIDDEN if the actor lacks the required permission.
 */
async function assertCanUpdateAccommodation(
    actor: Actor,
    target: ReturnType<typeof reputationScope>,
    accommodationModel: AccommodationModel | ExternalReputationParentModel,
    tx?: Parameters<AccommodationModel['findById']>[1],
    checkPermission = true
): Promise<void> {
    const accommodation = await accommodationModel.findById(target.listingId, tx);
    if (!accommodation || accommodation.deletedAt !== null) {
        throw reputationParentNotFound(target);
    }
    if (checkPermission) assertReputationEdit(actor, target, accommodation.ownerId);
}

// ---------------------------------------------------------------------------
// Service class
// ---------------------------------------------------------------------------

/**
 * Dependencies injected into {@link AccommodationExternalReputationService}.
 */
export interface AccommodationExternalReputationServiceDeps {
    /** Model for `accommodation_external_listings`. */
    readonly listingModel: AccommodationExternalListingModel;
    /** Model for `accommodation_external_reputation`. */
    readonly reputationModel: AccommodationExternalReputationModel;
    /** Model for `accommodations` (ownership + master toggle). */
    readonly accommodationModel: AccommodationModel;
    /** Credentials forwarded to reputation adapters. */
    readonly adapterCredentials?: ReputationAdapterCredentials;
}

/**
 * Stateless helper service for accommodation external reputation data
 * (SPEC-237 T-007, updated SPEC-250 Phase 4).
 *
 * Does NOT extend `BaseCrudService` — reputation rows are written exclusively
 * by automated fetch jobs (no owner CRUD pipeline needed).
 *
 * @example
 * ```ts
 * const svc = new AccommodationExternalReputationService(ctx, {
 *   listingModel,
 *   reputationModel,
 *   accommodationModel,
 *   // Pass the FULL credential set — Google key + Apify token + actor slugs.
 *   // Omitting the Apify fields silently disables Booking fallback + Airbnb.
 *   adapterCredentials: {
 *     googlePlacesApiKey: env.HOSPEDA_GOOGLE_PLACES_API_KEY,
 *     apifyToken: env.HOSPEDA_APIFY_TOKEN,
 *     apifyBookingActor: env.HOSPEDA_APIFY_BOOKING_ACTOR,
 *     apifyAirbnbActor: env.HOSPEDA_APIFY_AIRBNB_ACTOR,
 *   },
 * });
 * const result = await svc.refresh(accommodationId, actor);
 * if (result.data?.enqueuedAsync.length) {
 *   // Return HTTP 202 — some platforms are pending async resolution
 * }
 * ```
 */
export class AccommodationExternalReputationService {
    private readonly listingModel: AccommodationExternalListingModel;
    private readonly reputationModel: AccommodationExternalReputationModel;
    private readonly accommodationModel: AccommodationModel;
    private readonly adapterCredentials: ReputationAdapterCredentials;

    constructor(_ctx: ServiceConfig, deps: AccommodationExternalReputationServiceDeps) {
        this.listingModel = deps.listingModel;
        this.reputationModel = deps.reputationModel;
        this.accommodationModel = deps.accommodationModel;
        this.adapterCredentials = deps.adapterCredentials ?? {};
    }

    // -------------------------------------------------------------------------
    // refresh
    // -------------------------------------------------------------------------

    /**
     * Fetches reputation data from all enabled (showReviews=true) external
     * platforms for the given accommodation and upserts the cached rows.
     *
     * **Inline/async split (SPEC-250 Phase 4)**:
     * For each enabled listing the service decides between two paths:
     * - **Inline path**: the adapter's `fetch()` returns a non-null rating (or the
     *   adapter has no `startRun` method). Data is persisted immediately with
     *   `run_status = 'idle'`. The platform is added to `inlineSucceeded`.
     * - **Async path**: `fetch()` returns all-null aggregates AND the adapter
     *   implements `startRun()`. The service calls `startRun()`, and on success
     *   persists `{ run_status='pending', apify_run_id, apify_dataset_id,
     *   run_started_at }` atomically in a **single upsert** (OQ-1 resolution —
     *   no partial-state window). The platform is added to `enqueuedAsync`.
     * - **Failure path**: `startRun()` returns null, or an adapter throws. The DB
     *   row is updated with `fetch_status='error'` and `run_status='idle'`. The
     *   platform is added to `inlineFailed`.
     *
     * **Rate limiting**: Before iterating listings, the service reads
     * `HOSPEDA_EXTREP_REFRESH_RATE_LIMIT` from `process.env` (format `N/S`,
     * e.g. `"1/600"` = 1 refresh per accommodation per 600 s). If the most
     * recent `aggregateFetchedAt` across all reputation rows for this
     * accommodation is within the window, a `QUOTA_EXCEEDED` error is returned
     * immediately with reason `RATE_LIMIT_ERROR`.
     *
     * Set `bypassRateLimit: true` to skip the per-accommodation rate-limit check.
     * This is intended exclusively for cron/system callers that already throttle
     * the batch at the job level (e.g. the `refresh-external-reputation` weekly job).
     *
     * **Partial failure (AC-2.3)**: one platform erroring writes
     * `fetchStatus='error'` for that row and continues to the next platform.
     * The returned {@link RefreshResult} distinguishes the three outcome buckets.
     *
     * @param accommodationId - UUID of the accommodation to refresh.
     * @param actor - The actor requesting the refresh. Must own the accommodation
     *   or hold `ACCOMMODATION_UPDATE_ANY`.
     * @param ctx - Optional service context (transaction).
     * @param options - Optional call options.
     * @param options.bypassRateLimit - When `true`, skips the per-accommodation
     *   rate-limit check. Defaults to `false`. For system/cron callers only.
     * @returns A discriminated ServiceOutput with {@link RefreshResult} on success.
     */
    async refresh(
        target: string | ReputationTarget,
        actor: Actor,
        ctx?: ServiceContext,
        options?: { bypassRateLimit?: boolean }
    ): Promise<ServiceOutput<RefreshResult>> {
        return this.executeRefresh(target, actor, ctx, options?.bypassRateLimit ?? false, false);
    }

    /** Refresh a configured parent selected by the background job. */
    async refreshScheduled(
        target: ReputationTarget,
        actor: Actor
    ): Promise<ServiceOutput<RefreshResult>> {
        return this.executeRefresh(target, actor, undefined, true, true);
    }

    private async executeRefresh(
        target: string | ReputationTarget,
        actor: Actor,
        ctx: ServiceContext | undefined,
        bypassRateLimit: boolean,
        scheduled: boolean
    ): Promise<ServiceOutput<RefreshResult>> {
        const scope = reputationScope(target);
        const accommodationId = scope.listingId;
        const parentModel =
            typeof target === 'string'
                ? this.accommodationModel
                : new ExternalReputationParentModel(scope.vertical);
        const writeScope = typeof target === 'string' ? { accommodationId } : { target };
        try {
            await assertCanUpdateAccommodation(actor, scope, parentModel, ctx?.tx, !scheduled);

            // --- Rate limit check ---
            const rateLimitRaw = process.env.HOSPEDA_EXTREP_REFRESH_RATE_LIMIT ?? '1/600';
            const rateLimit = parseRateLimit(rateLimitRaw);

            if (rateLimit && !bypassRateLimit) {
                // Find the most recent aggregateFetchedAt across all reputation rows for this accommodation.
                const { items: existingReps } = await this.reputationModel.findAll(
                    scope.filter,
                    undefined,
                    undefined,
                    ctx?.tx
                );
                const mostRecentFetchedAt = existingReps.reduce<Date | null>((latest, rep) => {
                    if (rep.aggregateFetchedAt == null) return latest;
                    const d =
                        rep.aggregateFetchedAt instanceof Date
                            ? rep.aggregateFetchedAt
                            : new Date(rep.aggregateFetchedAt);
                    return latest === null || d > latest ? d : latest;
                }, null);

                if (isRateLimited(mostRecentFetchedAt, rateLimit.windowSeconds)) {
                    return {
                        error: {
                            code: ServiceErrorCode.QUOTA_EXCEEDED,
                            message: `Reputation refresh is rate-limited: at most ${rateLimit.maxRequests} refresh(es) per ${rateLimit.windowSeconds}s per accommodation`,
                            details: {
                                reason: 'RATE_LIMIT_ERROR',
                                windowSeconds: rateLimit.windowSeconds
                            }
                        }
                    };
                }
            }

            // --- Fetch enabled listings ---
            const allListings = await this.listingModel.findByAccommodation(target, ctx?.tx);
            const enabledListings = allListings.filter((l) => l.showReviews && l.deletedAt == null);

            const inlineSucceeded: ExternalPlatformEnum[] = [];
            const enqueuedAsync: ExternalPlatformEnum[] = [];
            const inlineFailed: RefreshFailureEntry[] = [];

            // The automatic enable fires at most once per refresh run: the
            // first platform that comes back working decides the whole run.
            // The model primitive is idempotent regardless, but this keeps the
            // intent explicit and avoids N conditional UPDATEs per run.
            let autoEnableAttempted = false;

            for (const listing of enabledListings) {
                try {
                    const platform = listing.platform as ExternalPlatformEnum;
                    const adapter = getReputationAdapter(platform, this.adapterCredentials);
                    const inlineResult = await adapter.fetch(listing);

                    const hasInlineData = inlineResult.rating !== null;
                    // Capture startRun so TypeScript narrows the type to a defined function
                    // in the else branch (direct property check narrows correctly).
                    const startRunFn = adapter.startRun;

                    if (hasInlineData || !startRunFn) {
                        // --- Inline path ---
                        // Either we got data from fetch(), or the adapter has no async path.
                        //
                        // H-132: this branch used to hardcode `fetchStatus: 'ok'` and push
                        // the platform onto `inlineSucceeded` unconditionally. Any adapter
                        // without a `startRun` (Google) therefore reported success even when
                        // it had degraded before making a single network call — the stored
                        // row, the API response, and the host's dashboard all said "ok"
                        // while every aggregate was NULL. An adapter that reports a
                        // `failureCode` is now believed.
                        const failureCode = inlineResult.failureCode ?? null;
                        const now = new Date();
                        await this.reputationModel.upsertReputation(
                            {
                                ...writeScope,
                                platform: listing.platform,
                                listingId: listing.id,
                                rating: inlineResult.rating,
                                reviewsCount: inlineResult.reviewsCount,
                                deepLink: inlineResult.deepLink,
                                snippets: inlineResult.snippets ? [...inlineResult.snippets] : null,
                                snippetsFetchedAt: inlineResult.snippets ? now : null,
                                aggregateFetchedAt: now,
                                fetchStatus: failureCodeToFetchStatus(failureCode),
                                fetchMessage: failureCode,
                                runStatus: 'idle'
                            },
                            ctx?.tx
                        );
                        if (failureCode === null) {
                            inlineSucceeded.push(platform);
                        } else {
                            inlineFailed.push({ platform, error: failureCode });
                        }

                        // One-time opt-in: the FIRST working provider enables
                        // the section for the owner. A failure here must never
                        // fail the refresh — the data was already persisted.
                        if (
                            !autoEnableAttempted &&
                            isWorkingReputationResult({
                                fetchStatus: failureCodeToFetchStatus(failureCode),
                                rating: inlineResult.rating,
                                snippets: inlineResult.snippets,
                                listing
                            })
                        ) {
                            autoEnableAttempted = true;
                            try {
                                const { enabled } =
                                    await parentModel.autoEnableExternalReputationIfUndecided(
                                        { id: accommodationId },
                                        ctx?.tx
                                    );
                                if (enabled) {
                                    serviceLogger.info(
                                        {
                                            accommodationId,
                                            platform: listing.platform,
                                            actorId: actor.id
                                        },
                                        'Auto-enabled external reputation after first working provider'
                                    );
                                }
                            } catch (autoEnableErr) {
                                logError(
                                    'accommodationExternalReputation.autoEnableExternalReputation',
                                    autoEnableErr instanceof Error
                                        ? autoEnableErr
                                        : new Error(String(autoEnableErr)),
                                    { accommodationId, platform: listing.platform },
                                    actor
                                );
                            }
                        }
                    } else {
                        // --- Async path ---
                        // fetch() returned all-null and adapter.startRun is available.
                        // OQ-1: atomically persist run_status='pending' + run IDs in a single upsert.
                        const runResult = await startRunFn.call(
                            adapter,
                            listing as AccommodationExternalListing
                        );

                        if (runResult) {
                            // Single atomic write: no partial-state window (OQ-1 resolution).
                            await this.reputationModel.upsertReputation(
                                {
                                    ...writeScope,
                                    platform: listing.platform,
                                    listingId: listing.id,
                                    // Preserve any existing data quality fields unchanged.
                                    // Drizzle skips undefined values in the SET clause on conflict.
                                    rating: undefined,
                                    reviewsCount: undefined,
                                    deepLink: undefined,
                                    snippets: undefined,
                                    snippetsFetchedAt: undefined,
                                    aggregateFetchedAt: undefined,
                                    fetchStatus: undefined,
                                    fetchMessage: undefined,
                                    // Run-state fields: set atomically.
                                    runStatus: 'pending',
                                    apifyRunId: runResult.runId,
                                    apifyDatasetId: runResult.datasetId,
                                    runStartedAt: new Date()
                                },
                                ctx?.tx
                            );
                            enqueuedAsync.push(platform);
                        } else {
                            // startRun returned null — adapter degraded gracefully.
                            await this.reputationModel.upsertReputation(
                                {
                                    ...writeScope,
                                    platform: listing.platform,
                                    listingId: listing.id,
                                    rating: null,
                                    reviewsCount: null,
                                    deepLink: null,
                                    snippets: null,
                                    snippetsFetchedAt: null,
                                    aggregateFetchedAt: null,
                                    fetchStatus: 'error',
                                    fetchMessage: 'startRun failed',
                                    runStatus: 'idle',
                                    apifyRunId: null,
                                    apifyDatasetId: null,
                                    runStartedAt: null
                                },
                                ctx?.tx
                            );
                            inlineFailed.push({ platform, error: 'startRun failed' });
                        }
                    }
                } catch (platformErr) {
                    const errorMessage =
                        platformErr instanceof Error ? platformErr.message : String(platformErr);

                    // AC-2.3: write error status and continue.
                    try {
                        await this.reputationModel.upsertReputation(
                            {
                                ...writeScope,
                                platform: listing.platform,
                                listingId: listing.id,
                                rating: null,
                                reviewsCount: null,
                                deepLink: null,
                                snippets: null,
                                snippetsFetchedAt: null,
                                aggregateFetchedAt: null,
                                fetchStatus: 'error',
                                fetchMessage: errorMessage,
                                runStatus: 'idle'
                            },
                            ctx?.tx
                        );
                    } catch {
                        // Upsert of error row also failed — still continue.
                    }

                    inlineFailed.push({
                        platform: listing.platform as ExternalPlatformEnum,
                        error: errorMessage
                    });
                }
            }

            return { data: { inlineSucceeded, enqueuedAsync, inlineFailed } };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message, details: err.details } };
            }
            // Log the full error server-side; never return the raw driver text
            // (a DbError message carries the SQL and its bind params).
            logError(
                'accommodationExternalReputation.refresh',
                err instanceof Error ? err : new Error(String(err)),
                { accommodationId },
                actor
            );
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Could not refresh the external reputation. Please try again later.'
                }
            };
        }
    }

    // -------------------------------------------------------------------------
    // listForDisplay
    // -------------------------------------------------------------------------

    /**
     * Returns the toggle-filtered, TTL-degraded reputation block for the
     * **public** accommodation detail page.
     *
     * No authentication required — this is a public-read operation.
     *
     * Filtering rules (applied in order):
     * 1. If `accommodations.showExternalReputation` is `false` → return empty block.
     * 2. The block is built from the accommodation's visible **listings** (not
     *    only its reputation rows): every non-deleted listing with
     *    `showLink OR showReviews` produces one item, joined to its reputation
     *    row by `listingId` only (never by platform — see the body) or left with null
     *    aggregate/deepLink/snippets when no row exists yet. A link-only listing
     *    therefore still appears before its first fetch.
     * 3. For Google: if `snippetsFetchedAt` is older than
     *    `HOSPEDA_EXTREP_GOOGLE_SNIPPET_TTL_DAYS` (default 30 d), snippets are
     *    stripped from the response (AC-7.2 degrade) but the aggregate
     *    (rating, reviewsCount) is still shown.
     *
     * @param accommodationId - UUID of the accommodation.
     * @param ctx - Optional service context.
     * @returns The public reputation block. Never returns an error; on any DB
     *   failure the empty block is returned so the detail page never breaks.
     */
    async listForDisplay(
        target: string | ReputationTarget,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ExternalReputationBlock>> {
        try {
            const scope = reputationScope(target);
            const parentModel =
                typeof target === 'string'
                    ? this.accommodationModel
                    : new ExternalReputationParentModel(scope.vertical);
            const accommodation = await parentModel.findById(scope.listingId, ctx?.tx);
            if (
                typeof target !== 'string' &&
                (!accommodation ||
                    accommodation.deletedAt ||
                    accommodation.publicationStatus !== 'PUBLISHED')
            ) {
                throw reputationParentNotFound(scope);
            }

            // Master toggle: if off, return empty block immediately.
            if (!accommodation?.showExternalReputation) {
                return { data: { items: [] } };
            }

            // Load the non-deleted listings first: they are the source of the
            // block. A listing with no reputation row yet must still be shown if
            // the owner enabled its link or its reviews.
            const allListings = await this.listingModel.findByAccommodation(target, ctx?.tx);
            const visibleListings = allListings.filter((l) => l.showLink || l.showReviews);
            if (visibleListings.length === 0) {
                return { data: { items: [] } };
            }

            // Reputation rows are joined to listings by `listingId` ONLY, never by
            // platform. The reputation table is keyed by (accommodation,
            // platform) and `remove()` soft-deletes the listing without touching
            // its reputation row, so after a remove + re-add the old row still
            // carries the DELETED listing's id, rating, snippets and deepLink. A
            // platform fallback would publish that data — and link visitors to
            // the old place — under the new listing until the next fetch
            // rewrites the row. Unjoined, the new listing shows as link-only.
            // Bounded: at most one row per platform (4 enum members).
            const { items: reputationRows } = await this.reputationModel.findAll(
                scope.filter,
                { pageSize: 200 },
                undefined,
                ctx?.tx
            );

            const reputationByListingId = new Map<string, AccommodationExternalReputation>();
            for (const rep of reputationRows) {
                reputationByListingId.set(rep.listingId, rep);
            }

            // Determine Google snippet TTL from env.
            const ttlDays = Number.parseInt(
                process.env.HOSPEDA_EXTREP_GOOGLE_SNIPPET_TTL_DAYS ?? '30',
                10
            );
            const safeDay = Number.isNaN(ttlDays) || ttlDays < 1 ? 30 : ttlDays;
            const ttlMs = safeDay * 24 * 60 * 60 * 1000;

            // Build one source per visible listing, joined to ITS reputation row,
            // or nulls when this listing has never been fetched.
            const sources = visibleListings.map((listing) => {
                const rep = reputationByListingId.get(listing.id) ?? null;
                return {
                    platform: listing.platform,
                    url: listing.url,
                    showLink: listing.showLink,
                    showReviews: listing.showReviews,
                    verified: listing.verified,
                    rating: rep?.rating ?? null,
                    reviewsCount: rep?.reviewsCount ?? null,
                    deepLink: rep?.deepLink ?? null,
                    snippets: rep?.snippets ?? null,
                    snippetsFetchedAt: rep?.snippetsFetchedAt ?? null
                };
            });

            const block = buildExternalReputationBlock(sources, ttlMs);
            return { data: block };
        } catch (_err) {
            if (_err instanceof ServiceError)
                return { error: { code: _err.code, message: _err.message } };
            // Public read: degrade gracefully — never surface 500 errors to the detail page.
            return { data: { items: [] } };
        }
    }

    // -------------------------------------------------------------------------
    // disableReputation
    // -------------------------------------------------------------------------

    /**
     * Admin-only soft-disable: sets `showLink=false` and `showReviews=false` on
     * ALL non-deleted listings for the accommodation.
     *
     * This is a minimal takedown operation (micro-decision 2). It does NOT
     * delete any rows or modify the master toggle.  To restore visibility the
     * owner must manually re-enable their listings via {@link AccommodationExternalListingService.update}.
     *
     * Requires {@link PermissionEnum.ACCOMMODATION_UPDATE_ANY}.
     *
     * @param accommodationId - UUID of the accommodation to silence.
     * @param actor - The admin actor performing the operation.
     * @param ctx - Optional service context (transaction).
     * @returns `{ data: { disabled: number } }` with the count of rows silenced.
     */
    async disableReputation(
        target: string | ReputationTarget,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ disabled: number }>> {
        const scope = reputationScope(target);
        const accommodationId = scope.listingId;
        const parentModel =
            typeof target === 'string'
                ? this.accommodationModel
                : new ExternalReputationParentModel(scope.vertical);
        try {
            if (!hasPermission(actor, REPUTATION_PERMISSIONS[scope.vertical].any)) {
                return {
                    error: {
                        code: ServiceErrorCode.FORBIDDEN,
                        message: 'Permission denied: ACCOMMODATION_UPDATE_ANY required'
                    }
                };
            }

            const accommodation = await parentModel.findById(accommodationId, ctx?.tx);
            if (!accommodation || accommodation.deletedAt !== null) {
                return {
                    error: {
                        code: ServiceErrorCode.NOT_FOUND,
                        message: reputationParentNotFound(scope).message
                    }
                };
            }

            // FIX L6: wrap the update loop in a transaction so the takedown is
            // all-or-nothing. A mid-loop failure rolls back all partial updates.
            const listingModelRef = this.listingModel;
            const disabled = await withTransaction(async (tx) => {
                const listings = await listingModelRef.findByAccommodation(target, tx);

                let count = 0;
                for (const listing of listings) {
                    if (listing.deletedAt != null) continue;
                    await listingModelRef.update(
                        { id: listing.id },
                        {
                            showLink: false,
                            showReviews: false,
                            // TYPE-WORKAROUND: BaseModel.update inferred type omits the updatedById audit field.
                            updatedById: actor.id
                        } as unknown as Partial<AccommodationExternalListing>,
                        tx
                    );
                    count++;
                }
                return count;
            }, ctx?.tx);

            return { data: { disabled } };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message, details: err.details } };
            }
            // Log the full error server-side; never return the raw driver text
            // (a DbError message carries the SQL and its bind params).
            logError(
                'accommodationExternalReputation.disableReputation',
                err instanceof Error ? err : new Error(String(err)),
                { accommodationId },
                actor
            );
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Could not disable the external reputation. Please try again later.'
                }
            };
        }
    }

    // -------------------------------------------------------------------------
    // getRefreshStatus
    // -------------------------------------------------------------------------

    /**
     * Returns the current async refresh status for all platforms of the given
     * accommodation without triggering any Apify calls.
     *
     * Used by the owner panel's polling hook
     * (`GET /api/v1/protected/accommodations/:id/external-reputation/status`) to
     * decide whether to continue polling (`allSettled = false`) or stop
     * (`allSettled = true`).
     *
     * **Ownership enforcement** mirrors {@link refresh}:
     * the actor must own the accommodation OR hold `ACCOMMODATION_UPDATE_ANY`.
     *
     * **Raw state**: the returned status includes `runStatus` (an internal
     * coordination column). This method intentionally does NOT apply the
     * public-display toggles (`showReviews`, `showLink`) — the owner panel
     * needs the raw run state regardless of display settings.
     *
     * **Pure read**: this method never writes to the database or calls Apify.
     *
     * @param accommodationId - UUID of the accommodation.
     * @param actor - The actor requesting the status. Must own the accommodation
     *   or hold `ACCOMMODATION_UPDATE_ANY`.
     * @param ctx - Optional service context (transaction).
     * @returns `{ data: RefreshStatusResult }` on success; error otherwise.
     */
    async getRefreshStatus(
        target: string | ReputationTarget,
        actor: Actor,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<RefreshStatusResult>> {
        const scope = reputationScope(target);
        const accommodationId = scope.listingId;
        const parentModel =
            typeof target === 'string'
                ? this.accommodationModel
                : new ExternalReputationParentModel(scope.vertical);
        try {
            await assertCanUpdateAccommodation(actor, scope, parentModel, ctx?.tx);

            // Read all reputation rows for this accommodation — no display-toggle
            // filtering applied here, because the owner sees raw run state.
            // pageSize=200 safely covers all platforms (an accommodation has ≤5).
            const { items: reputationRows } = await this.reputationModel.findAll(
                scope.filter,
                { pageSize: 200 },
                undefined,
                ctx?.tx
            );

            const platforms: Partial<Record<ExternalPlatformEnum, PlatformRefreshStatus>> = {};
            let allSettled = true;

            for (const rep of reputationRows) {
                const platform = rep.platform as ExternalPlatformEnum;
                const runStatus = (rep.runStatus ?? 'idle') as ExternalReputationRunStatus;

                if (runStatus !== 'idle') {
                    allSettled = false;
                }

                platforms[platform] = {
                    runStatus,
                    fetchStatus: rep.fetchStatus as ExternalFetchStatus,
                    rating: rep.rating,
                    reviewsCount: rep.reviewsCount,
                    aggregateFetchedAt: rep.aggregateFetchedAt
                        ? rep.aggregateFetchedAt instanceof Date
                            ? rep.aggregateFetchedAt.toISOString()
                            : String(rep.aggregateFetchedAt)
                        : null
                };
            }

            return { data: { platforms, allSettled } };
        } catch (err) {
            if (err instanceof ServiceError) {
                return { error: { code: err.code, message: err.message, details: err.details } };
            }
            // Log the full error server-side; never return the raw driver text
            // (a DbError message carries the SQL and its bind params).
            logError(
                'accommodationExternalReputation.getRefreshStatus',
                err instanceof Error ? err : new Error(String(err)),
                { accommodationId },
                actor
            );
            return {
                error: {
                    code: ServiceErrorCode.INTERNAL_ERROR,
                    message: 'Could not read the refresh status. Please try again later.'
                }
            };
        }
    }
}
