/**
 * Protected and auxiliary endpoint functions for consuming API routes.
 * Auth, user bookmarks, user profile, tags, exchange rates, reviews, and the
 * other protected surfaces. The old billing client (`billingApi`, `plansApi`,
 * `userApi.getSubscription`) was removed with the old billing (HOS-1637,
 * AC:B13a:22): every method targeted a route the API no longer registers.
 *
 * All protected endpoints require an authenticated session (credentials: 'include').
 * The apiClient methods `getProtected` and `postProtected` handle this automatically.
 */
import type {
    AccommodationCalendarSyncStatus,
    AccommodationComparisonResponse,
    AccommodationImportAccessResponse,
    AccommodationImportAsyncStartResponse,
    AccommodationImportResponse,
    AccommodationImportStatusQuery,
    AccommodationImportStatusResponse,
    AccommodationOccupancy,
    AccommodationReviewListItem,
    CancellationReasonEnum,
    ConversationListingAvailability,
    ConversationVertical,
    DestinationReviewListItem,
    ExperienceComparisonResponse,
    HostTradeBenefitTypeEnum,
    HostTradeCategoryRef,
    HostTradeOwnerUpdate,
    HostTradeProviderTabCounts,
    HostTradeReviewCreateBody,
    HostTradeReviewUpdateBody,
    ListingEngagementStats,
    ListingEngagementWindow,
    ListingNoticesResponse,
    ListingPhotoAllowance,
    ListingPurgePreviewResponse,
    ListingSupportEditsResponse,
    ListingTrafficStatsEntityType,
    ListingTrafficStatsWindow,
    OccupancySourceEnum,
    PendingAttemptCancellationResponseSchema,
    PendingAttemptCheckResponseSchema,
    PendingItemsResponse,
    PriceAlertResponse,
    PricingSituationResponse,
    PricingSituationVertical,
    ProtectedEffectiveSetResponse,
    ProviderContactStats,
    PublicationStatusEnum,
    RedeemPromoCodeResponseSchema,
    ReportFixedResponse,
    SelfCancellationExpectedStatus,
    SignupNoticeResponse,
    StartSubscriptionResponseSchema,
    SubscribeDestinationResponseSchema,
    TrialSummaryResponse,
    UserBookmark,
    UserProtected,
    UserPublic,
    UserStatsResponse,
    VenueComparisonResponse,
    VenueEventStatsOutput,
    VenueEventStatsWindow,
    VenueListingStats,
    VenueStatsWindow,
    VerticalEnum
} from '@repo/schemas';
import {
    type AccommodationListingSectionStatesSchema,
    type ExperienceListingSectionStatesSchema,
    MAX_BULK_CHECK_ENTITY_IDS,
    type OwnManualInstallmentsResponse,
    type OwnReceiptsResponseSchema,
    type OwnSubscriptionsResponseSchema,
    type PartnerClaimCheckResponseSchema,
    type PartnerClaimResponseSchema,
    type SelfSubscriptionPausePreviewResponseSchema,
    type SelfSubscriptionPauseResponseSchema,
    type SelfSubscriptionResumeResponseSchema,
    type SubscriptionCancellationPreviewResponseSchema,
    type SubscriptionCancellationResponseSchema,
    type SubscriptionPlanChangePreviewResponseSchema,
    type SubscriptionPlanChangeResponseSchema,
    type VenueListingSectionStatesSchema
} from '@repo/schemas';
import type { z } from 'zod';
import type { MediaAttribution } from '../media';
import { apiClient } from './client';
import { transformProtectedEffectiveSet } from './transform-effective-set';
import type { ApiResult, PaginatedResponse } from './types';

/**
 * The two venue/experience verticals that share the granular media endpoint shape
 * (HOS-372). Duplicated (not imported) from `@/lib/listing/owner-listings`
 * to avoid this low-level endpoints module depending on a higher-level
 * feature module — mirrors how other entity-scoped unions in this file are
 * hand-declared rather than imported (see `CalendarProviderToken` above).
 */
export type ListingMediaVertical = 'venue' | 'experience';

const BASE = '/api/v1/public';
const PROTECTED = '/api/v1/protected';

// --- Auth ---

/** Auth-related public endpoints */
export const authApi = {
    /**
     * Get the current authenticated user and their auth status.
     *
     * @returns The authenticated user's public profile and a flag indicating if they are signed in.
     *
     * @example
     * ```ts
     * const result = await authApi.me();
     * if (result.ok && result.data.isAuthenticated) {
     *   console.log(result.data.actor.name);
     * }
     * ```
     */
    me(): Promise<ApiResult<{ readonly actor: UserPublic; readonly isAuthenticated: boolean }>> {
        return apiClient.get({ path: `${BASE}/auth/me` });
    }
};

// --- User Bookmarks (Protected) ---

/** Entity type allowed for bookmarks */
type BookmarkEntityType =
    | 'ACCOMMODATION'
    | 'ATTRACTION'
    | 'DESTINATION'
    | 'EVENT'
    | 'EXPERIENCE'
    | 'VENUE'
    | 'POST';

/** Protected user bookmark API endpoints */
export const userBookmarksApi = {
    /**
     * List bookmarks for the authenticated user.
     *
     * @param params - Optional pagination and entity type filter
     * @returns List of bookmarks and total count
     *
     * @example
     * ```ts
     * const result = await userBookmarksApi.list({ pageSize: 10 });
     * ```
     */
    list(params?: {
        readonly page?: number;
        readonly pageSize?: number;
        readonly entityType?: BookmarkEntityType;
    }): Promise<
        ApiResult<{ readonly bookmarks: readonly UserBookmark[]; readonly total: number }>
    > {
        return apiClient.getProtected({ path: `${PROTECTED}/user-bookmarks`, params });
    },

    /**
     * Check if an entity is bookmarked by the authenticated user.
     *
     * @param params - Entity ID and type to check
     * @returns Whether the entity is bookmarked and the bookmark ID if it exists
     *
     * @example
     * ```ts
     * const result = await userBookmarksApi.checkStatus({ entityId: '...', entityType: 'ACCOMMODATION' });
     * if (result.ok && result.data.isFavorited) { ... }
     * ```
     */
    checkStatus(params: {
        readonly entityId: string;
        readonly entityType: BookmarkEntityType;
        /**
         * SSR-only: raw `Cookie` header forwarded to the API so the request
         * carries the user's session. Browser callers should omit this.
         */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly isFavorited: boolean; readonly bookmarkId: string | null }>> {
        const { cookieHeader, ...rest } = params;
        return apiClient.getProtected({
            path: `${PROTECTED}/user-bookmarks/check`,
            params: rest,
            cookieHeader
        });
    },

    /**
     * Bulk-check bookmark status for many entities of the same type.
     * Used by listing pages to pre-hydrate FavoriteButton state without
     * issuing one /check call per card (SPEC-098 T-041).
     *
     * Accepts any number of `entityIds`: the endpoint caps each request at
     * {@link MAX_BULK_CHECK_ENTITY_IDS}, so longer lists are split across
     * requests here and the results merged. Callers do not need to know the
     * cap (HOS-186) — over-sending would otherwise 400 the whole request, and
     * a caller degrading from that failure falls back to one check per card,
     * which is the N+1 the bulk endpoint exists to avoid.
     *
     * Fails as a unit: if any chunk fails, the whole call reports that error
     * rather than returning a partial map that would read as "not bookmarked"
     * for the missing entries.
     *
     * @param body - The shared `entityType` and the list of `entityIds` to check
     * @returns A map keyed by entityId with `{ isBookmarked, bookmarkId }` per entry.
     *
     * @example
     * ```ts
     * const result = await userBookmarksApi.checkBulk({
     *   entityType: 'ACCOMMODATION',
     *   entityIds: ['uuid-1', 'uuid-2']
     * });
     * if (result.ok) console.log(result.data.checks['uuid-1'].isBookmarked);
     * ```
     */
    async checkBulk(body: {
        readonly entityType: BookmarkEntityType;
        readonly entityIds: readonly string[];
        /**
         * SSR-only: raw `Cookie` header forwarded to the API so the request
         * carries the user's session. Browser callers should omit this.
         */
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{
            readonly checks: Readonly<
                Record<
                    string,
                    { readonly isBookmarked: boolean; readonly bookmarkId: string | null }
                >
            >;
        }>
    > {
        const { cookieHeader, entityType, entityIds } = body;

        const chunks: string[][] = [];
        for (let i = 0; i < entityIds.length; i += MAX_BULK_CHECK_ENTITY_IDS) {
            chunks.push(entityIds.slice(i, i + MAX_BULK_CHECK_ENTITY_IDS));
        }

        const requestChunk = (ids: readonly string[]) =>
            apiClient.postProtected<{
                readonly checks: Readonly<
                    Record<
                        string,
                        { readonly isBookmarked: boolean; readonly bookmarkId: string | null }
                    >
                >;
            }>({
                path: `${PROTECTED}/user-bookmarks/check-bulk`,
                body: { entityType, entityIds: ids },
                cookieHeader
            });

        // Single-chunk (the overwhelming majority) stays a plain pass-through.
        if (chunks.length <= 1) {
            return requestChunk(entityIds);
        }

        const results = await Promise.all(chunks.map(requestChunk));

        const merged: Record<
            string,
            { readonly isBookmarked: boolean; readonly bookmarkId: string | null }
        > = {};
        for (const result of results) {
            if (!result.ok) return result;
            Object.assign(merged, result.data.checks);
        }

        return { ok: true, data: { checks: merged } };
    },

    /**
     * Toggle a bookmark for an entity.
     * Creates the bookmark if it does not exist, deletes it if it does.
     *
     * @param body - Entity to toggle and optional display name
     * @returns Whether the bookmark was created (true) or removed (false)
     *
     * @example
     * ```ts
     * const result = await userBookmarksApi.toggle({ entityId: '...', entityType: 'ACCOMMODATION' });
     * ```
     */
    toggle(body: {
        readonly entityId: string;
        readonly entityType: BookmarkEntityType;
        readonly name?: string;
    }): Promise<ApiResult<{ readonly toggled: boolean; readonly bookmark: UserBookmark | null }>> {
        return apiClient.postProtected({ path: `${PROTECTED}/user-bookmarks`, body });
    },

    /**
     * Delete a bookmark by ID.
     *
     * @param params - Bookmark ID to delete
     * @returns Whether the deletion succeeded
     *
     * @example
     * ```ts
     * const result = await userBookmarksApi.delete({ id: 'bookmark-uuid' });
     * ```
     */
    delete({ id }: { readonly id: string }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({ path: `${PROTECTED}/user-bookmarks/${id}` });
    },

    /**
     * Update the name and/or description notes on an existing bookmark.
     * Only the bookmark owner can call this endpoint.
     *
     * @param params - Bookmark ID and the fields to update
     * @returns The updated bookmark entity
     *
     * @example
     * ```ts
     * const result = await userBookmarksApi.update({
     *   id: 'bookmark-uuid',
     *   input: { name: 'Must revisit', description: 'Great place for summer' }
     * });
     * if (result.ok) console.log(result.data.name);
     * ```
     */
    update({
        id,
        input
    }: {
        readonly id: string;
        readonly input: { readonly name?: string; readonly description?: string };
    }): Promise<ApiResult<UserBookmark>> {
        return apiClient.patch({ path: `${PROTECTED}/user-bookmarks/${id}`, body: input });
    }
};

// --- User (Protected) ---

/** Protected user API endpoints */
export const userApi = {
    /**
     * Get the authenticated user's profile by ID.
     *
     * @param params - User ID to fetch
     * @returns The full protected user profile
     *
     * @example
     * ```ts
     * const result = await userApi.getProfile({ id: 'user-uuid' });
     * ```
     */
    getProfile({ id }: { readonly id: string }): Promise<ApiResult<UserProtected>> {
        return apiClient.getProtected({ path: `${PROTECTED}/users/${id}` });
    },

    /**
     * Get statistics for the authenticated user.
     *
     * @returns Bookmark count, review count, current plan info, and how many
     *   product domains carry a live subscription. `plan` is populated only
     *   when `activeSubscriptionsCount` is exactly 1 — with 0 or 2+, `plan`
     *   is `null` and the count is what a caller should render instead
     *   (HOS-1066: see `resolveUserPlanSummary` in the API's `stats.ts`).
     *
     * @example
     * ```ts
     * const result = await userApi.getStats();
     * if (result.ok) console.log(result.data.bookmarkCount);
     * ```
     */
    getStats(): Promise<ApiResult<UserStatsResponse>> {
        return apiClient.getProtected({ path: `${PROTECTED}/users/me/stats` });
    },

    /**
     * Get reviews submitted by the authenticated user.
     *
     * @param params - Optional pagination and type filter
     * @returns Accommodation reviews, destination reviews, and totals
     *
     * @example
     * ```ts
     * const result = await userApi.getReviews({ type: 'accommodation' });
     * ```
     */
    getReviews(params?: {
        readonly page?: number;
        readonly pageSize?: number;
        readonly type?: 'accommodation' | 'destination' | 'all';
    }): Promise<
        ApiResult<{
            readonly accommodationReviews: readonly AccommodationReviewListItem[];
            readonly destinationReviews: readonly DestinationReviewListItem[];
            readonly totals: {
                readonly accommodationReviews: number;
                readonly destinationReviews: number;
                readonly total: number;
            };
        }>
    > {
        return apiClient.getProtected({ path: `${PROTECTED}/users/me/reviews`, params });
    },

    /**
     * Update the authenticated user's profile with partial data.
     *
     * @param params - User ID and data fields to update
     * @returns The updated user profile
     *
     * @example
     * ```ts
     * const result = await userApi.updateProfile({ id: 'user-uuid', data: { name: 'New Name' } });
     * ```
     */
    updateProfile({
        id,
        data
    }: {
        readonly id: string;
        readonly data: Record<string, unknown>;
    }): Promise<ApiResult<UserProtected>> {
        return apiClient.patch({ path: `${PROTECTED}/users/${id}`, body: data });
    },

    /**
     * Change the authenticated user's password.
     *
     * @param params - Current password and new password
     * @returns Whether the password change succeeded
     *
     * @example
     * ```ts
     * const result = await userApi.changePassword({ currentPassword: '...', newPassword: '...' });
     * ```
     */
    changePassword(params: {
        readonly currentPassword: string;
        readonly newPassword: string;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/users/me/change-password`,
            body: params
        });
    }
};

// --- Reviews (Protected) ---

/** Rating aspects required for an accommodation review */
export interface AccommodationReviewRating {
    readonly cleanliness: number;
    readonly hospitality: number;
    readonly services: number;
    readonly accuracy: number;
    readonly communication: number;
    readonly location: number;
}

/** Data sent when creating an accommodation review */
export interface CreateAccommodationReviewBody {
    readonly rating: AccommodationReviewRating;
    readonly title?: string;
    readonly content?: string;
}

/** Protected review API endpoints */
export const reviewsApi = {
    /**
     * Create a new review for an accommodation.
     *
     * @param params - Accommodation ID and review data
     * @returns The created review record
     *
     * @example
     * ```ts
     * const result = await reviewsApi.create({
     *   accommodationId: 'acc-uuid',
     *   body: { rating: { cleanliness: 5, hospitality: 5, services: 5, accuracy: 5, communication: 5, location: 5 } }
     * });
     * ```
     */
    create({
        accommodationId,
        body
    }: {
        readonly accommodationId: string;
        readonly body: CreateAccommodationReviewBody;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${accommodationId}/reviews`,
            body
        });
    },

    /**
     * Update an existing review.
     *
     * @param params - Review ID and updated data
     * @returns The updated review record
     *
     * @example
     * ```ts
     * const result = await reviewsApi.update({ reviewId: 'rev-uuid', body: { content: 'Updated review' } });
     * ```
     */
    update({
        reviewId,
        body
    }: {
        readonly reviewId: string;
        readonly body: Partial<CreateAccommodationReviewBody>;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.patch({
            path: `${PROTECTED}/reviews/${reviewId}`,
            body
        });
    },

    /**
     * Delete a review by ID.
     *
     * @param params - Review ID to delete
     * @returns Whether the deletion succeeded
     *
     * @example
     * ```ts
     * const result = await reviewsApi.delete({ reviewId: 'rev-uuid' });
     * ```
     */
    delete({
        reviewId
    }: {
        readonly reviewId: string;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({ path: `${PROTECTED}/reviews/${reviewId}` });
    }
};

// --- Destination Reviews (Protected) ---

/** Rating dimensions required for a destination review (18 aspects) */
export interface DestinationReviewRating {
    readonly landscape: number;
    readonly attractions: number;
    readonly accessibility: number;
    readonly safety: number;
    readonly cleanliness: number;
    readonly hospitality: number;
    readonly culturalOffer: number;
    readonly gastronomy: number;
    readonly affordability: number;
    readonly nightlife: number;
    readonly infrastructure: number;
    readonly environmentalCare: number;
    readonly wifiAvailability: number;
    readonly shopping: number;
    readonly beaches: number;
    readonly greenSpaces: number;
    readonly localEvents: number;
    readonly weatherSatisfaction: number;
}

/** Data sent when creating a destination review. userId and destinationId are NOT included. */
export interface CreateDestinationReviewBody {
    readonly rating: DestinationReviewRating;
    readonly title?: string;
    readonly content?: string;
}

/** Protected destination review API endpoints */
export const destinationReviewsApi = {
    /**
     * Create a new review for a destination.
     *
     * The authenticated user's id is injected server-side; do NOT include
     * `userId` in the body — the endpoint will reject it with a 400.
     *
     * @param params - Destination ID and review data
     * @returns The created review record (moderationState will be PENDING)
     *
     * @example
     * ```ts
     * const result = await destinationReviewsApi.create({
     *   destinationId: 'dest-uuid',
     *   body: {
     *     rating: { landscape: 5, attractions: 4, accessibility: 4, safety: 5,
     *               cleanliness: 5, hospitality: 5, culturalOffer: 4, gastronomy: 5,
     *               affordability: 4, nightlife: 3, infrastructure: 4, environmentalCare: 4,
     *               wifiAvailability: 3, shopping: 3, beaches: 5, greenSpaces: 4,
     *               localEvents: 4, weatherSatisfaction: 5 },
     *     title: 'Hermoso lugar',
     *     content: 'Pasamos un finde excelente, mucha naturaleza.'
     *   }
     * });
     * ```
     */
    create({
        destinationId,
        body
    }: {
        readonly destinationId: string;
        readonly body: CreateDestinationReviewBody;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/destinations/${destinationId}/reviews`,
            body
        });
    }
};

// --- Exchange Rates (Public) ---

/**
 * Exchange rate item returned by the public exchange-rates endpoint.
 * `rate` is the conversion factor: 1 unit of `fromCurrency` expressed in `toCurrency`.
 */
export interface ExchangeRateItem {
    readonly id: string;
    readonly fromCurrency: string;
    readonly toCurrency: string;
    readonly rate: number;
    readonly inverseRate: number;
    readonly rateType: string;
    readonly source: string;
    readonly isManualOverride: boolean;
    readonly fetchedAt: string;
}

/** Exchange rate configuration returned by the config endpoint */
export interface ExchangeRateConfig {
    readonly defaultFromCurrency: string;
    readonly defaultToCurrency: string;
    readonly updateIntervalMinutes: number;
}

/** Public exchange rate API endpoints */
export const exchangeRatesApi = {
    /**
     * List current exchange rates with optional currency filters.
     * Results are cached server-side for 5 minutes.
     *
     * @param params - Optional currency filters and pagination
     * @returns Paginated list of exchange rate records
     *
     * @example
     * ```ts
     * const result = await exchangeRatesApi.list({ fromCurrency: 'USD', toCurrency: 'ARS' });
     * ```
     */
    list(params?: {
        readonly fromCurrency?: string;
        readonly toCurrency?: string;
        readonly page?: number;
        readonly pageSize?: number;
    }): Promise<ApiResult<PaginatedResponse<ExchangeRateItem>>> {
        return apiClient.getList({ path: `${BASE}/exchange-rates`, params });
    },

    /**
     * Get the exchange rate configuration (default currencies and update interval).
     *
     * @returns Exchange rate configuration record
     *
     * @example
     * ```ts
     * const result = await exchangeRatesApi.getConfig();
     * ```
     */
    getConfig(): Promise<ApiResult<ExchangeRateConfig>> {
        return apiClient.get({ path: `${BASE}/exchange-rates/config` });
    }
};

// --- Tags (Public) ---

/** Public tag response (subset of full Tag model) */
export interface TagPublicResponse {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
}

/** Public tag API endpoints */
export const tagsApi = {
    /**
     * Get a tag by its slug.
     *
     * @param params - Tag slug to look up
     * @returns The matching tag record
     *
     * @example
     * ```ts
     * const result = await tagsApi.getBySlug({ slug: 'nature' });
     * ```
     */
    getBySlug({ slug }: { readonly slug: string }): Promise<ApiResult<TagPublicResponse>> {
        return apiClient.get({ path: `${BASE}/tags/by-slug/${slug}` });
    }
};

// --- Conversations (Protected) ---

/** Message item in a protected conversation thread */
export interface ConversationMessageItem {
    readonly id: string;
    readonly body: string;
    readonly senderType: 'guest' | 'owner' | 'system';
    readonly createdAt: string;
}

/** Conversation summary for inbox list */
export interface ConversationInboxItem {
    readonly id: string;
    readonly accommodationId: string;
    readonly accommodationName: string;
    readonly lastMessageExcerpt: string | null;
    readonly unreadCount: number;
    /**
     * Last activity instant. `null` while the conversation has no message yet
     * (an anonymous inquiry awaiting email verification, HOS-2568): the
     * column is nullable and the API sends it as is (HOS-2600).
     */
    readonly lastActivityAt: string | null;
    readonly status: string;
    readonly archivedByGuest: boolean;
}

/** One line of the units an inquiry asked about (HOS-55), with the name it had then. */
export interface RequestedUnitItem {
    readonly unitGroupId: string;
    readonly name: string;
    readonly count: number;
}

/** What the visitor said about the stay when opening the conversation. */
export interface InquiryDetails {
    /** Inquiry check-in date (`YYYY-MM-DD`), when the visitor gave one (HOS-2534). */
    readonly checkIn?: string | null;
    /** Inquiry check-out date (`YYYY-MM-DD`), when the visitor gave one (HOS-2534). */
    readonly checkOut?: string | null;
    /** Inquiry guest count, when the visitor gave one (HOS-2534). */
    readonly guests?: number | null;
    /** Units asked about in a complex or hotel; `null` for a general inquiry (HOS-55). */
    readonly requestedUnits?: readonly RequestedUnitItem[] | null;
}

/** Full conversation detail for thread view */
export interface ConversationDetail extends InquiryDetails {
    readonly id: string;
    readonly accommodationId: string;
    readonly accommodationName: string;
    readonly ownerName: string;
    readonly status: string;
    readonly lastReadAtByOwner: string | null;
    readonly archivedByGuest: boolean;
    readonly createdAt: string;
}

/** Thread response for protected conversation detail */
export interface ConversationThreadResponse {
    readonly conversation: ConversationDetail;
    readonly messages: readonly ConversationMessageItem[];
    /** Cursor (oldest message's createdAt) for loading the previous page, or
     * null when there are no older messages. Matches the API response shape;
     * mirrors OwnerConversationThreadResponse. */
    readonly nextCursor: string | null;
    /** Whether the tourist can still write about the listing (HOS-1492, rows
     * 28 and 35): `GONE` once it reached `PURGED`, `NOT_PUBLISHED` while it is
     * not public (without saying why), otherwise `AVAILABLE`. */
    readonly listingAvailability: ConversationListingAvailability;
}

/** Protected conversations API endpoints (require auth session) */
export const protectedConversationsApi = {
    /**
     * Initiate a new conversation as an authenticated user.
     *
     * @param params - Accommodation ID and initial message
     * @returns Conversation ID, new flag, and message ID
     */
    initiate(params: {
        readonly accommodationId: string;
        readonly message: string;
        readonly checkIn?: string;
        readonly checkOut?: string;
        readonly guests?: number;
    }): Promise<
        ApiResult<{
            readonly conversationId: string;
            readonly isNew: boolean;
            readonly messageId: string;
        }>
    > {
        return apiClient.postProtected({
            path: `${PROTECTED}/conversations/initiate`,
            body: params
        });
    },

    /**
     * List all conversations in the authenticated user's inbox.
     *
     * @param params - Optional pagination, archive filter, and SSR cookie header
     */
    list(params?: {
        readonly page?: number;
        readonly pageSize?: number;
        readonly archivedByGuest?: boolean;
        /**
         * Filter the inbox by a single accommodation. Useful to answer
         * "has the visitor already contacted the host of this property?"
         * — the accommodation detail page uses this to gate the review form.
         */
        readonly accommodationId?: string;
        /**
         * SSR-only: raw `Cookie` header forwarded to the API so the request
         * carries the user's session. Browser callers should omit this.
         */
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{
            readonly items: readonly ConversationInboxItem[];
            readonly pagination: {
                readonly page: number;
                readonly pageSize: number;
                readonly total: number;
                readonly totalPages: number;
            };
        }>
    > {
        const { cookieHeader, ...rest } = params ?? {};
        return apiClient.getProtected({
            path: `${PROTECTED}/conversations`,
            params: rest as Record<string, unknown>,
            cookieHeader
        });
    },

    /**
     * Get a conversation thread by ID.
     *
     * @param params - Conversation ID, optional cursor/limit, and SSR cookie header
     */
    getThread(params: {
        readonly id: string;
        readonly cursor?: string;
        readonly limit?: number;
        /**
         * SSR-only: raw `Cookie` header forwarded to the API so the request
         * carries the user's session. Browser callers should omit this.
         */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<ConversationThreadResponse>> {
        const { id, cookieHeader, ...rest } = params;
        return apiClient.getProtected({
            path: `${PROTECTED}/conversations/${id}`,
            params: rest as Record<string, unknown>,
            cookieHeader
        });
    },

    /**
     * Send a reply to a conversation.
     *
     * @param params - Conversation ID and message body
     * @returns The created message
     */
    sendMessage(params: {
        readonly id: string;
        readonly body: string;
    }): Promise<ApiResult<ConversationMessageItem>> {
        const { id, body } = params;
        return apiClient.postProtected({
            path: `${PROTECTED}/conversations/${id}/messages`,
            body: { body }
        });
    },

    /**
     * Archive or unarchive a conversation.
     *
     * @param params - Conversation ID and archived flag
     */
    setArchived(params: {
        readonly id: string;
        readonly archived: boolean;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        const { id, archived } = params;
        return apiClient.patch({
            path: `${PROTECTED}/conversations/${id}/archive`,
            body: { archived }
        });
    },

    /**
     * Get the count of unread messages for the authenticated user.
     *
     * @returns Unread message count
     */
    getUnreadCount(): Promise<ApiResult<{ readonly count: number }>> {
        return apiClient.getProtected({ path: `${PROTECTED}/conversations/unread-count` });
    }
};

// --- Owner Conversations (Protected — SPEC-206) ---

/** Conversation summary item in the owner inbox */
export interface OwnerConversationInboxItem {
    readonly listingDeleted?: boolean;
    readonly id: string;
    readonly accommodationId: string;
    readonly accommodationName: string;
    readonly guestName: string;
    readonly guestId: string | null;
    readonly lastMessageExcerpt: string | null;
    readonly unreadCount: number;
    /**
     * Last activity instant. `null` while the conversation has no message yet
     * (an anonymous inquiry awaiting email verification, HOS-2568): the
     * column is nullable and the API sends it as is (HOS-2600).
     */
    readonly lastActivityAt: string | null;
    readonly status: string;
}

/** Conversation detail for the owner thread view */
export interface OwnerConversationDetail extends InquiryDetails {
    readonly listingDeleted?: boolean;
    readonly id: string;
    readonly accommodationId: string;
    readonly accommodationName: string;
    readonly guestName: string;
    readonly guestId: string | null;
    readonly status: string;
    readonly lastReadAtByOwner: string | null;
    readonly createdAt: string;
}

/** Thread response for the owner conversation detail */
export interface OwnerConversationThreadResponse {
    readonly conversation: OwnerConversationDetail;
    readonly messages: readonly ConversationMessageItem[];
    readonly nextCursor: string | null;
    /** Whether the owner can still write about the listing (HOS-1492, row 28):
     * `GONE` once it reached `PURGED`, otherwise `AVAILABLE`. */
    readonly listingAvailability: ConversationListingAvailability;
}

/** Protected owner conversations API endpoints (require auth + host role) */
export const ownerConversationsApi = {
    /**
     * List conversations for the authenticated owner's accommodations.
     *
     * @param params - Optional pagination, status filter, search, and SSR cookie header
     *
     * @example
     * ```ts
     * const result = await ownerConversationsApi.list({ pageSize: 20 });
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    list(params?: {
        readonly page?: number;
        readonly pageSize?: number;
        readonly status?: string;
        readonly search?: string;
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{
            readonly items: readonly OwnerConversationInboxItem[];
            readonly pagination: {
                readonly page: number;
                readonly pageSize: number;
                readonly total: number;
                readonly totalPages: number;
            };
        }>
    > {
        const { cookieHeader, ...rest } = params ?? {};
        return apiClient.getProtected({
            path: `${PROTECTED}/conversations/owner`,
            params: rest as Record<string, unknown>,
            cookieHeader
        });
    },

    /**
     * Get a conversation thread by ID (owner side).
     *
     * @param params - Conversation ID, optional cursor/limit, and SSR cookie header
     *
     * @example
     * ```ts
     * const result = await ownerConversationsApi.getById({ id: 'conv-uuid' });
     * if (result.ok) console.log(result.data.messages);
     * ```
     */
    getById(params: {
        readonly id: string;
        readonly cursor?: string;
        readonly limit?: number;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<OwnerConversationThreadResponse>> {
        const { id, cookieHeader, ...rest } = params;
        return apiClient.getProtected({
            path: `${PROTECTED}/conversations/owner/${id}`,
            params: rest as Record<string, unknown>,
            cookieHeader
        });
    },

    /**
     * Get the count of unread conversations for the authenticated owner.
     *
     * @returns Unread conversation count
     *
     * @example
     * ```ts
     * const result = await ownerConversationsApi.getUnreadCount();
     * if (result.ok) console.log(result.data.count);
     * ```
     */
    getUnreadCount(): Promise<ApiResult<{ readonly count: number }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/conversations/owner/unread-count`
        });
    },

    /**
     * Send a reply to a conversation (owner side).
     *
     * @param params - Conversation ID and message body
     * @returns The created message
     *
     * @example
     * ```ts
     * const result = await ownerConversationsApi.reply({
     *   id: 'conv-uuid',
     *   message: 'Gracias por tu consulta!'
     * });
     * ```
     */
    reply(params: {
        readonly id: string;
        readonly message: string;
    }): Promise<ApiResult<ConversationMessageItem>> {
        const { id, message } = params;
        return apiClient.postProtected({
            path: `${PROTECTED}/conversations/owner/${id}/messages`,
            body: { body: message }
        });
    }
};

// --- Host Dashboard (Protected) ---

/** Plan info returned by the host dashboard endpoint */
export interface HostDashboardPlanInfo {
    readonly slug: string;
    readonly name: string;
    readonly status: 'active' | 'trial' | 'cancelled' | 'expired' | 'past_due';
    readonly isTrial: boolean;
}

// --- Pending items (Protected — HOS-2756) ---

/**
 * Pending items API (HOS-2756): everything waiting on the signed-in user,
 * aggregated by the API so the Menú counter and Inicio read one source.
 */
export const pendingItemsApi = {
    /**
     * Get the signed-in user's pending items (unread messages, benefit usages
     * to confirm, reviews to answer), ordered by severity. Zero counts are
     * omitted; `partial` is true when the API could not check every source.
     *
     * @returns Total, items and the partial flag. 401 for a guest.
     */
    get(): Promise<ApiResult<PendingItemsResponse>> {
        return apiClient.getProtected({ path: `${PROTECTED}/users/me/pending` });
    }
};

/** Property counts returned by the host dashboard endpoint */
export interface HostDashboardProperties {
    readonly total: number;
    readonly published: number;
    readonly draft: number;
    readonly archived: number;
}

/** Host dashboard aggregated response from the API */
export interface HostDashboardApiResponse {
    readonly properties: HostDashboardProperties;
    readonly plan: HostDashboardPlanInfo | null;
    readonly unreadConversations: number;
}

/**
 * Protected host dashboard API endpoints.
 * Returns aggregated dashboard data for the authenticated host user.
 * Gated by VIEW_BASIC_STATS entitlement (SPEC-205).
 */
export const hostDashboardApi = {
    /**
     * Get the host dashboard aggregated data.
     *
     * @returns Property counts, plan info, and unread conversation count
     *
     * @example
     * ```ts
     * const result = await hostDashboardApi.get();
     * if (result.ok) console.log(result.data.properties.published);
     * ```
     */
    get(): Promise<ApiResult<HostDashboardApiResponse>> {
        return apiClient.getProtected({ path: `${PROTECTED}/host/dashboard` });
    }
};

// --- Alliance applications (Protected — HOS-278 AC-5 / AC-14) ---

/** One of the caller's own "aliados" applications, as the account page shows it. */
export interface MyAllianceLeadItem {
    readonly id: string;
    readonly kind: 'partner' | 'sponsor' | 'editor' | 'service_provider';
    readonly status: 'pending' | 'reviewing' | 'approved' | 'rejected';
    /** ISO-8601 submission timestamp. */
    readonly createdAt: string;
}

/** Response envelope for `GET /protected/alliance/leads/mine`. */
export interface MyAllianceLeadsResponse {
    readonly leads: ReadonlyArray<MyAllianceLeadItem>;
}

/**
 * Applicant self-service view of their own alliance applications.
 *
 * Auth-only — the endpoint scopes to the caller's own `applicantUserId`, and
 * answers `{ leads: [] }` rather than an error when there are none, which is
 * the common case (HOS-278 AC-5).
 */
export const allianceLeadsApi = {
    /**
     * Lists the caller's own applications, newest first.
     *
     * @param params - `{ cookieHeader }` when calling from SSR; omit in the browser.
     * @returns The caller's applications, or an error the page degrades from.
     */
    mine({
        cookieHeader
    }: {
        cookieHeader?: string;
    } = {}): Promise<ApiResult<MyAllianceLeadsResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/alliance/leads/mine`,
            cookieHeader
        });
    }
};

// --- Host-trade self-service (Protected — HOS-278 AC-7 .. AC-10) ---

/**
 * The caller's own `host_trades` directory listing, as the account page shows
 * it. A read allowlist mirroring `HostTradeOwnerViewSchema` field-for-field
 * (same precedent as {@link MyAllianceLeadItem} — the web declares its own
 * read interface rather than importing the Zod-inferred type directly).
 *
 * `benefit`/`benefitType`/`benefitValue` are the LIVE, publicly visible offer.
 * `pendingBenefit*` + `benefitReviewState` describe an edit awaiting admin
 * review (HOS-278 AC-8) — they never overwrite the live trio until approved.
 */
export interface MyHostTrade {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    /** Catalog categories, in catalog order (HOS-919). */
    readonly categories: ReadonlyArray<HostTradeCategoryRef>;
    readonly contact: string;
    /** Fine print of the LIVE benefit (conditions, exclusions, validity). */
    readonly benefit: string;
    readonly benefitType: HostTradeBenefitTypeEnum | null;
    readonly benefitValue: number | null;
    readonly pendingBenefitType: HostTradeBenefitTypeEnum | null;
    readonly pendingBenefitValue: number | null;
    /** Fine print of the PENDING benefit edit, when one is awaiting review. */
    readonly pendingBenefitText: string | null;
    readonly benefitReviewState: 'pending' | null;
    readonly destinationId: string;
    readonly is24h: boolean;
    readonly scheduleText: string | null;
    readonly isActive: boolean;
    /** Set once the listing has been taken down (HOS-278 R-4) — the row survives. */
    readonly revokedAt: string | null;
    readonly revokeReason: string | null;
    /**
     * Set while the listing may not declare usages (HOS-376 §6.5).
     *
     * Distinct from `revokedAt`: a revoked listing is gone from the directory,
     * a suspended one is still listed and still accrues confirmations — it just
     * cannot open new declarations. `declarationSuspendedById` is deliberately
     * not here: who moderated is the moderator's business, not the provider's.
     */
    readonly declarationSuspendedAt: string | null;
    readonly declarationSuspendReason: string | null;
}

/** Response envelope for `GET /protected/host-trades/mine`. */
export interface MyHostTradeResponse {
    /** `null` when the caller owns no listing — never a 403/404. */
    readonly trade: MyHostTrade | null;
}

/**
 * The host-facing read shape of a directory provider.
 *
 * Mirrors `HostTradePublicSchema` field-for-field — the same read-allowlist
 * precedent as {@link MyHostTrade}: the web declares its own interface rather
 * than importing the Zod-inferred type, so a schema change surfaces here as a
 * typecheck failure instead of silently reshaping a rendered page.
 */
export interface DirectoryProvider {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    /** Catalog categories, in catalog order (HOS-919). */
    readonly categories: ReadonlyArray<HostTradeCategoryRef>;
    readonly contact: string;
    readonly benefit: string;
    readonly destinationId: string;
    readonly is24h: boolean;
    readonly scheduleText: string | null;
    readonly confirmedUsesCount: number;
    readonly distinctHostsCount: number;
    readonly reviewsCount: number;
    readonly averageRating: number;
    readonly benefitRespectedCount: number;
}

/** Response envelope for `GET /protected/host-trades/{slug}`. */
export interface DirectoryProviderResponse {
    readonly hostTrade: DirectoryProvider;
}

/** Response envelope for the QR declaration. */
export interface DeclaredUsageResponse {
    readonly usage: {
        readonly id: string;
        readonly status: string;
        readonly servicedAt: string;
        readonly expiresAt: string;
    };
}

/** The four states of the usage machine (HOS-376 §6.1). */
export type BenefitUsageStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'EXPIRED';

/** Which side opened the record — and therefore which side must answer it. */
export type BenefitUsageDeclaredBy = 'PROVIDER' | 'HOST';

/**
 * A benefit usage as the HOST's own screens read it (HOS-376 T-046).
 *
 * A read allowlist mirroring `HostTradeBenefitUsageWithProviderSchema`, same
 * precedent as {@link MyHostTrade}: the web declares its own interface so a
 * schema change surfaces here as a typecheck failure instead of silently
 * reshaping a rendered page.
 *
 * `hostTrade` is nullable because the API declares it nullable — the FK cascades
 * so it should always resolve, which is precisely why nothing here may depend on
 * it being present.
 */
export interface BenefitUsage {
    readonly id: string;
    readonly hostTradeId: string;
    readonly hostUserId: string;
    readonly declaredBy: BenefitUsageDeclaredBy;
    readonly declaredById: string;
    readonly creationChannel: string;
    readonly status: BenefitUsageStatus;
    /** Calendar date of the service, as `YYYY-MM-DD` — never a `Date`. */
    readonly servicedAt: string;
    readonly note: string | null;
    readonly expiresAt: string;
    readonly confirmedAt: string | null;
    readonly rejectedAt: string | null;
    readonly rejectionNote: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
    /** Who the provider is. Null only if the listing could not be resolved. */
    readonly hostTrade: {
        readonly id: string;
        readonly slug: string;
        readonly name: string;
        /** Catalog categories, in catalog order (HOS-919). */
        readonly categories: ReadonlyArray<HostTradeCategoryRef>;
    } | null;
    /**
     * Whether this host already reviewed this provider — what decides whether
     * the card's button offers to write a review or to edit one.
     *
     * Keyed by (host, provider), so every row naming the same provider reports
     * the same value. The API always sends it (the schema defaults it to
     * `false`); an absent value would simply read as "not reviewed yet", which
     * is the recoverable direction.
     */
    readonly hasReview: boolean;
    /**
     * The host's display name, on the PROVIDER's own list only (HOS-2376,
     * `GET /mine/usages`). Never an e-mail. Absent on the host's lists and
     * `null` when the host did not resolve.
     */
    readonly hostDisplayName?: string | null;
}

/** Response envelope shared by the three usage transitions. */
export interface BenefitUsageTransitionResponse {
    readonly usage: BenefitUsage;
}

/**
 * One entry of the provider's declaration selector (HOS-376 §6.2b).
 *
 * A name and an id, never an email. "Already served" is not consent to hand
 * over a stored address, and a provider who needs the email channel already has
 * the address — what he must not receive is an export of past clients' contacts.
 */
export interface LinkedHost {
    readonly id: string;
    readonly displayName: string;
}

/**
 * A review of the caller's own listing, with his answer (HOS-376 T-050).
 *
 * The reply carries its `moderationState` — the one thing the directory shape
 * omits — because its author is the one reading: an answer awaiting moderation
 * has to read as "in review", never as absent.
 */
export interface OwnerReviewRow {
    readonly review: HostTradeReview;
    readonly author: {
        readonly id: string;
        readonly displayName: string | null;
        readonly image: string | null;
    } | null;
    readonly reply: OwnerReviewReply | null;
}

/** The moderation states a reply can be read in. */
export type ReplyModerationState = 'PENDING' | 'APPROVED' | 'REJECTED';

/**
 * A reply as the provider's own panel reads it (`GET /mine/reviews`).
 *
 * Carries `moderationReason`, which the directory listing does not: the rejected
 * author is the one person who needs to know why.
 */
export interface OwnerReviewReply {
    readonly id: string;
    readonly content: string;
    readonly moderationState: ReplyModerationState;
    readonly moderationReason: string | null;
    readonly reviewEditedAfterReply: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/**
 * A reply as the two WRITE endpoints hand it back (HOS-376 T-051).
 *
 * Deliberately NOT {@link OwnerReviewReply}: this shape mirrors
 * `HostTradeReviewReplyProtectedSchema`, which carries `reviewId` and omits
 * `moderationReason`. The omission is not a gap to paper over — a reply that was
 * just created or just edited has NO standing moderation decision (editing
 * discards the previous one, AC-23), so the only honest reason to show
 * alongside it is none. A caller merging this into a panel row supplies
 * `moderationReason: null` explicitly, rather than carrying a stale one over.
 */
export interface SavedReviewReply {
    readonly id: string;
    readonly reviewId: string;
    readonly content: string;
    readonly moderationState: ReplyModerationState;
    readonly reviewEditedAfterReply: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/**
 * The provider's answer as the DIRECTORY serves it (HOS-376 T-053, HOS-1067).
 *
 * Narrower than {@link SavedReviewReply} by two fields, and neither absence is
 * an oversight. Arriving here carries a claim the write path cannot make: a
 * moderator cleared it. The endpoint omits an answer that is PENDING or
 * REJECTED, so `null` on a row means "no answer a reader may see", NEVER "no
 * answer exists" — which is why `moderationState` must not be here. It would be
 * the constant `'APPROVED'`, and a reader holding it could separate a rejected
 * answer from an absent one, undoing what the omission protects. `reviewId`
 * goes because the review is the object this hangs off.
 *
 * The provider's own panel reads a different endpoint with a different shape
 * ({@link OwnerReviewReply}, which keeps the state and the reason) — that is
 * the reader `moderationState` exists for.
 *
 * This used to alias {@link SavedReviewReply}, and the API declared the same
 * wider shape while its query projected these five: every answered provider
 * returned 500 (HOS-1067).
 */
export interface DirectoryReviewReply {
    readonly id: string;
    readonly content: string;
    readonly reviewEditedAfterReply: boolean;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/**
 * One row of a provider's public review list (HOS-376 T-053).
 *
 * Only APPROVED reviews are listed, and the moderation state of the answer is
 * expressed by its presence rather than by a field — see
 * {@link DirectoryReviewReply}.
 */
export interface DirectoryReviewRow {
    readonly review: HostTradeReview;
    readonly author: {
        readonly id: string;
        readonly displayName: string | null;
        readonly image: string | null;
    } | null;
    readonly reply: DirectoryReviewReply | null;
}

/** The optional three-dimension breakdown a host may add to a review. */
export interface HostTradeReviewBreakdown {
    readonly workQuality?: number;
    readonly punctuality?: number;
    readonly treatment?: number;
}

/**
 * A host's review of a provider, as its author reads it back (HOS-376 T-048).
 *
 * A read allowlist mirroring `HostTradeReviewProtectedSchema`, same precedent
 * as {@link MyHostTrade}. `moderationState` is here because it is what the
 * screen must tell the author: a review that `moderateText()` pushed to
 * PENDING is written but not yet visible in the directory, and silence about
 * that reads as "it did not save".
 */
export interface HostTradeReview {
    readonly id: string;
    readonly hostTradeId: string;
    readonly hostUserId: string;
    readonly overallRating: number;
    readonly rating: HostTradeReviewBreakdown | null;
    readonly averageRating: number | null;
    readonly respectedBenefit: boolean;
    readonly content: string | null;
    readonly moderationState: string;
    readonly editedAt: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/**
 * Reads of the `host_trades` directory, plus a provider's self-service
 * view/edit of their OWN listing.
 *
 * `mine`/`updateMine` are auth-only (no permission — HOS-278 AC-7): an approved
 * service provider is an ordinary tourist account with no role/permission
 * change, so ownership of the row is the only gate. `mine()` answers
 * `{ trade: null }` rather than an error when the caller owns none, mirroring
 * {@link allianceLeadsApi.mine}.
 *
 * `getBySlug` is the other half — a HOST reading a provider, gated by the
 * directory's own `HOST_TRADE_VIEW` permission.
 */
export const hostTradesApi = {
    /**
     * Reads one directory provider by the slug a QR encodes (HOS-376 T-045).
     *
     * Two failures are distinct and both are expected: `404` when no listing
     * carries the slug, and `422 PROVIDER_REVOKED` when the listing was taken
     * down. Callers must branch on them separately — a host holding last
     * season's flyer needs to be told which one happened. The directory list
     * (`GET /protected/host-trades`) cannot answer either question: it takes no
     * slug filter, and in it a revoked listing and one belonging to another
     * destination are the same observation — absent.
     *
     * @param params - The provider `slug`, plus `cookieHeader` when calling from SSR.
     * @returns The host-facing provider view, or a typed error to branch on.
     */
    getBySlug({
        slug,
        cookieHeader
    }: {
        slug: string;
        cookieHeader?: string;
    }): Promise<ApiResult<DirectoryProviderResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/${encodeURIComponent(slug)}`,
            cookieHeader
        });
    },

    /**
     * Declares a benefit usage from the host side — the QR path (HOS-376 §6.2a).
     *
     * Carries no identifiers: the provider comes from the slug in the URL and
     * the host IS the session. The usage is created `PENDING` and waits for the
     * provider to confirm.
     *
     * @param params - The provider `slug`, the `servicedAt` calendar date
     *   (`YYYY-MM-DD` — a plain string, never a `Date`, because the column is a
     *   Postgres `date` and coercing would shift the day backwards for every
     *   UTC-3 caller), and an optional `note`.
     * @returns The created usage, or a typed error (`409 USAGE_PENDING_EXISTS`,
     *   `403 DECLARATION_BLOCKED` / `DECLARATION_SUSPENDED`, `422 PROVIDER_REVOKED`).
     */
    declareUsage({
        slug,
        servicedAt,
        note
    }: {
        slug: string;
        servicedAt: string;
        note?: string;
    }): Promise<ApiResult<DeclaredUsageResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/${encodeURIComponent(slug)}/usages`,
            body: note ? { servicedAt, note } : { servicedAt }
        });
    },
    /**
     * Fetches the caller's own listing, or `null`.
     *
     * @param params - `{ cookieHeader }` when calling from SSR; omit in the browser.
     * @returns The caller's listing, or an error the page degrades from.
     */
    mine({
        cookieHeader
    }: {
        cookieHeader?: string;
    } = {}): Promise<ApiResult<MyHostTradeResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/mine`,
            cookieHeader
        });
    },

    /**
     * Applies an edit to the caller's own listing.
     *
     * Operational fields (`contact`, `scheduleText`, `is24h`) apply
     * immediately; any of `benefitType`/`benefitValue`/`benefitText` present
     * goes to the PENDING columns and waits for admin review (HOS-278 AC-8) —
     * see `HostTradeOwnerUpdateSchema`'s JSDoc for the full contract.
     *
     * @param body - The changed fields only (validated by `HostTradeOwnerUpdateSchema`).
     * @returns The updated listing (owner view shape).
     */
    updateMine(body: HostTradeOwnerUpdate): Promise<ApiResult<{ readonly trade: MyHostTrade }>> {
        return apiClient.patch({ path: `${PROTECTED}/host-trades/mine`, body });
    },

    /**
     * The caller's whole benefit-usage record, newest first (HOS-376 T-046).
     *
     * NOT the same list as {@link hostTradesApi.listPendingUsages}, and the
     * difference is deliberate: this one includes the host's own declarations
     * (which wait on the provider, not on him) and the CONFIRMED rows the review
     * action hangs off. The inbox answers "what awaits your action" and shares
     * that definition with the navigation badge.
     *
     * @param params - Optional `status` filter, page window, and `cookieHeader`
     *   when calling from SSR.
     * @returns The page of usages plus its pagination envelope.
     */
    listUsages({
        status,
        page,
        pageSize,
        cookieHeader
    }: {
        status?: BenefitUsageStatus;
        page?: number;
        pageSize?: number;
        cookieHeader?: string;
    } = {}): Promise<ApiResult<PaginatedResponse<BenefitUsage>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/host-trades/usages`,
            params: { status, page, pageSize },
            cookieHeader
        });
    },

    /**
     * The usages awaiting the caller's own confirmation (HOS-376 T-046/T-047).
     *
     * Scoped to declarations made BY A PROVIDER: a usage the host declared
     * himself is not waiting on him. The navigation badge counts these same
     * rows, so the two can never disagree.
     *
     * @param params - Page window, and `cookieHeader` when calling from SSR.
     * @returns The page of pending usages plus its pagination envelope.
     */
    listPendingUsages({
        page,
        pageSize,
        cookieHeader
    }: {
        page?: number;
        pageSize?: number;
        cookieHeader?: string;
    } = {}): Promise<ApiResult<PaginatedResponse<BenefitUsage>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/host-trades/usages/pending`,
            params: { page, pageSize },
            cookieHeader
        });
    },

    /**
     * Publishes the caller's review of a provider (HOS-376 T-048).
     *
     * The provider comes from the path and the host from the session, so the
     * body carries neither. Four server-side gates can refuse it, each with its
     * own code and its own copy: `403 NO_CONFIRMED_USAGE`,
     * `403 SELF_REVIEW_FORBIDDEN`, `409 REVIEW_ALREADY_EXISTS` and
     * `422 PROVIDER_REVOKED`.
     *
     * @param params - The provider `hostTradeId` and the review body.
     * @returns The published review, or a typed error to branch on.
     */
    createReview({
        hostTradeId,
        body
    }: {
        hostTradeId: string;
        body: HostTradeReviewCreateBody;
    }): Promise<ApiResult<{ readonly review: HostTradeReview }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/${encodeURIComponent(hostTradeId)}/reviews`,
            body
        });
    },

    /**
     * Reads a provider's reviews as the directory shows them (HOS-376 T-053).
     *
     * Newest first. The page window is the only thing a caller may steer: there
     * is deliberately no moderation filter to pass, so no caller can ask for the
     * unapproved rows — the endpoint cannot express the request, and the service
     * forces APPROVED regardless.
     *
     * Takes the provider's `hostTradeId`, not its slug, matching the write path
     * ({@link hostTradesApi.createReview}). A page that only holds the slug reads
     * the provider first with {@link hostTradesApi.getBySlug}.
     *
     * @param params - The provider `hostTradeId`, the page window, and
     *   `cookieHeader` when calling from SSR.
     * @returns The page of reviews plus its pagination envelope.
     */
    listDirectoryReviews({
        hostTradeId,
        page,
        pageSize,
        cookieHeader
    }: {
        hostTradeId: string;
        page?: number;
        pageSize?: number;
        cookieHeader?: string;
    }): Promise<ApiResult<PaginatedResponse<DirectoryReviewRow>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/host-trades/${encodeURIComponent(hostTradeId)}/reviews`,
            params: { page, pageSize },
            cookieHeader
        });
    },

    /**
     * Declares a usage from the PROVIDER side (HOS-376 T-050, §6.2b/c).
     *
     * Exactly one host identifier travels: `hostUserId` from the scoped
     * selector, or `hostEmail` from the fallback. Sending both is refused by the
     * API, and sending the email of somebody who is not a host answers
     * `404 HOST_NOT_FOUND` explicitly rather than opaquely — a typo is the most
     * frequent failure here, and hiding it would make the provider wait 30 days
     * for a confirmation that can never arrive.
     *
     * @param params - The service date, one host identifier, and an optional note.
     * @returns The created usage, or a typed error to branch on.
     */
    declareUsageAsProvider({
        servicedAt,
        hostUserId,
        hostEmail,
        note
    }: {
        servicedAt: string;
        hostUserId?: string;
        hostEmail?: string;
        note?: string;
    }): Promise<ApiResult<DeclaredUsageResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/mine/usages`,
            body: {
                servicedAt,
                ...(hostUserId ? { hostUserId } : {}),
                ...(hostEmail ? { hostEmail } : {}),
                ...(note ? { note } : {})
            }
        });
    },

    /**
     * The usages recorded on the caller's own listing (HOS-376 T-050).
     *
     * `status: 'PENDING'` + `declaredBy: 'HOST'` is the PROVIDER'S INBOX — the
     * mirror of {@link hostTradesApi.listPendingUsages} on the host's side. The
     * counterpart answers, always, so "waiting on me" is exactly "pending, and
     * I did not open it".
     *
     * Both filters are sent to the API rather than applied to the page here.
     * Narrowing a `PENDING` page client-side would drop rows that live on the
     * next page, and the failure it produces is an EMPTY inbox announcing "no
     * tenés usos pendientes" to a provider a host is waiting on (H-06/H-65/H-159).
     *
     * @param params - Optional `status` and `declaredBy` filters, page window,
     *   `cookieHeader` from SSR.
     * @returns The page of usages plus its pagination envelope.
     */
    listOwnUsages({
        status,
        declaredBy,
        page,
        pageSize,
        cookieHeader
    }: {
        status?: BenefitUsageStatus;
        declaredBy?: BenefitUsageDeclaredBy;
        page?: number;
        pageSize?: number;
        cookieHeader?: string;
    } = {}): Promise<ApiResult<PaginatedResponse<BenefitUsage>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/host-trades/mine/usages`,
            params: { status, declaredBy, page, pageSize },
            cookieHeader
        });
    },

    /**
     * The hosts the caller may declare on directly (HOS-376 T-050, §6.2b).
     *
     * Scoped to pairs with a CONFIRMED usage, and that scope IS the privacy
     * property: it lists nobody the provider has not already served. The payload
     * carries a display name and never an email.
     *
     * @param params - `cookieHeader` when calling from SSR.
     * @returns The selector's contents.
     */
    listLinkedHosts({
        cookieHeader
    }: {
        cookieHeader?: string;
    } = {}): Promise<ApiResult<{ readonly hosts: readonly LinkedHost[] }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/mine/linked-hosts`,
            cookieHeader
        });
    },

    /**
     * The caller's own QR (HOS-376 T-050, §6.2a; HOS-981 PR 4).
     *
     * Two URLs travel alongside the image because since HOS-981 they are two
     * different things: `url` is what the symbol encodes (`{site}/qr/{qrSlug}/`,
     * readable as text by a provider who cannot scan his own code), and
     * `targetUrl` is where that redirect lands — the usage-registration page,
     * which is what `url` alone used to mean.
     *
     * @param params - `cookieHeader` when calling from SSR.
     * @returns The SVG markup, the URL it encodes, the URL it redirects to, the
     *   listing's slug and the QR code's own slug.
     */
    getMyQr({ cookieHeader }: { cookieHeader?: string } = {}): Promise<
        ApiResult<{
            readonly svg: string;
            readonly url: string;
            readonly targetUrl: string;
            readonly slug: string;
            readonly qrSlug: string;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/mine/qr`,
            cookieHeader
        });
    },

    /**
     * The reviews written about the caller's own listing (HOS-376 T-050).
     *
     * NOT the directory read: here the caller's own reply arrives in whatever
     * moderation state it is in, which is what lets the panel say "in review"
     * instead of showing nothing where the answer should be.
     *
     * @param params - Page window, and `cookieHeader` when calling from SSR.
     * @returns The page of reviews plus its pagination envelope.
     */
    listOwnReviews({
        page,
        pageSize,
        cookieHeader
    }: {
        page?: number;
        pageSize?: number;
        cookieHeader?: string;
    } = {}): Promise<ApiResult<PaginatedResponse<OwnerReviewRow>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/host-trades/mine/reviews`,
            params: { page, pageSize },
            cookieHeader
        });
    },

    /**
     * The count pills of the provider's own tabs in ONE read (owner decision
     * 22, Mi cuenta UI epic): PENDING usages a host declared, and reviews.
     * Each is `null` when its own read failed on the server.
     *
     * @param params - `cookieHeader` when calling from SSR.
     * @returns `{ pendingUsages, reviews }`.
     */
    tabCounts({
        cookieHeader
    }: {
        cookieHeader?: string;
    } = {}): Promise<ApiResult<HostTradeProviderTabCounts>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/mine/tab-counts`,
            cookieHeader
        });
    },

    /**
     * Records that the signed-in viewer followed a provider's OUTBOUND contact
     * link (HOS-920, delivered by HOS-2187). Fire-and-forget: the caller never
     * awaits it for navigation, and it answers 202 whether or not the tap was
     * counted. Opening the contact dialog is NOT a tap and must not call this.
     *
     * @param params - The provider `id`.
     * @returns `{ accepted: true }`, or a typed error nobody needs to act on.
     */
    recordContactClick({ id }: { id: string }): Promise<ApiResult<{ accepted: boolean }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/${encodeURIComponent(id)}/contact-click`,
            // The visitor is about to follow the link (often in the same tab for a
            // `tel:`/`mailto:` hand-off or a navigation): keepalive lets this outlive it.
            keepalive: true
        });
    },

    /**
     * The total contact attempts of the caller's own provider listing, since
     * tracking began (HOS-920). `404` when the caller owns no listing.
     *
     * @param params - `cookieHeader` when calling from SSR.
     * @returns The total and when measuring began.
     */
    contactStats({
        cookieHeader
    }: {
        cookieHeader?: string;
    } = {}): Promise<ApiResult<ProviderContactStats>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/mine/contact-stats`,
            cookieHeader
        });
    },

    /**
     * Reads back the caller's own review of a provider (HOS-376 T-049).
     *
     * Answers `{ review: null }` rather than 404 when none exists — that is an
     * ordinary state, and it is what decides between "write a review" and "edit
     * yours".
     *
     * @param params - The provider `hostTradeId`, plus `cookieHeader` from SSR.
     * @returns The caller's review, or null.
     */
    getMyReview({
        hostTradeId,
        cookieHeader
    }: {
        hostTradeId: string;
        cookieHeader?: string;
    }): Promise<ApiResult<{ readonly review: HostTradeReview | null }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/${encodeURIComponent(hostTradeId)}/my-review`,
            cookieHeader
        });
    },

    /**
     * Edits the caller's own review (HOS-376 T-049).
     *
     * ONLY THE FIELDS SENT ARE CHANGED, and that is load-bearing rather than a
     * convenience: changing the TEXT re-runs moderation and can pull the review
     * out of the directory until it is approved again. Resending an untouched
     * `content` would therefore turn a star-only edit into a rewrite — and could
     * hand back as APPROVED a text a moderator had rejected. Callers must send a
     * diff, never the whole form.
     *
     * @param params - The `reviewId` and the changed fields only.
     * @returns The updated review, or a typed error (404 when it is not yours).
     */
    updateReview({
        reviewId,
        body
    }: {
        reviewId: string;
        body: HostTradeReviewUpdateBody;
    }): Promise<ApiResult<{ readonly review: HostTradeReview }>> {
        return apiClient.patch({
            path: `${PROTECTED}/host-trades/reviews/${encodeURIComponent(reviewId)}`,
            body
        });
    },

    /**
     * Answers a review of the caller's own listing (HOS-376 T-051, §6.4).
     *
     * One reply per review, never a thread: a second attempt answers 409. A
     * review that is not on the caller's listing answers 404, never 403 — the
     * caller must not learn that a review he cannot answer exists.
     *
     * @param params - The `reviewId` being answered and the reply text.
     * @returns The created reply, born awaiting moderation.
     */
    replyToReview({
        reviewId,
        body
    }: {
        reviewId: string;
        body: { readonly content: string };
    }): Promise<ApiResult<{ readonly reply: SavedReviewReply }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/reviews/${encodeURIComponent(reviewId)}/reply`,
            body
        });
    },

    /**
     * Rewrites the caller's own reply (HOS-376 T-051, AC-23).
     *
     * THE EDIT RETURNS THE REPLY TO MODERATION and discards the previous
     * decision, which was made about text that no longer exists. For a published
     * reply that means leaving the directory until it is cleared again — a
     * consequence the caller has to be told about before it is offered, not
     * after.
     *
     * @param params - The `replyId` and the rewritten text.
     * @returns The updated reply, back in PENDING.
     */
    updateReply({
        replyId,
        body
    }: {
        replyId: string;
        body: { readonly content: string };
    }): Promise<ApiResult<{ readonly reply: SavedReviewReply }>> {
        return apiClient.patch({
            path: `${PROTECTED}/host-trades/replies/${encodeURIComponent(replyId)}`,
            body
        });
    },

    /**
     * How many usages await the caller's confirmation (HOS-376 T-047).
     *
     * Backs the navigation badge, and counts the SAME rows
     * {@link hostTradesApi.listPendingUsages} returns — a badge showing 3 over a
     * list of 1 is worse than either number being wrong alone.
     *
     * @param params - `cookieHeader` when calling from SSR; omit in the browser.
     * @returns The pending count.
     */
    countPendingUsages({
        cookieHeader
    }: {
        cookieHeader?: string;
    } = {}): Promise<ApiResult<{ readonly count: number }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-trades/usages/pending-count`,
            cookieHeader
        });
    },

    /**
     * Confirms a usage the counterpart declared.
     *
     * Anything that is not the caller's to answer — someone else's row, or one
     * the caller declared himself — answers 404, never 403, so the endpoint
     * cannot be used to probe which ids exist.
     *
     * @param params - The usage `id`.
     * @returns The confirmed usage, or a typed error.
     */
    confirmUsage({ id }: { id: string }): Promise<ApiResult<BenefitUsageTransitionResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/usages/${encodeURIComponent(id)}/confirm`
        });
    },

    /**
     * Rejects a usage the counterpart declared.
     *
     * The note stays optional on purpose: rejection is the control that keeps
     * the public counter honest, and demanding a written explanation to say
     * "that never happened" taxes the one action the system most needs people
     * to take.
     *
     * @param params - The usage `id` and an optional `note`.
     * @returns The rejected usage, or a typed error.
     */
    rejectUsage({
        id,
        note
    }: {
        id: string;
        note?: string;
    }): Promise<ApiResult<BenefitUsageTransitionResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/usages/${encodeURIComponent(id)}/reject`,
            body: note ? { note } : {}
        });
    },

    /**
     * Returns a rejection to PENDING — only for the account that rejected it.
     *
     * This is what makes rejecting safe to offer: it is reversible, so a host
     * who refuses a usage by mistake is not left having damaged a provider's
     * standing with no way back.
     *
     * @param params - The usage `id`.
     * @returns The usage, back in PENDING, or a typed error.
     */
    undoUsageRejection({ id }: { id: string }): Promise<ApiResult<BenefitUsageTransitionResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/host-trades/usages/${encodeURIComponent(id)}/reject/undo`
        });
    }
};

// --- Partner self-service (Protected — HOS-278 D3) ---

/** Contact details the partner maintains. Mirrors the shared `contactInfo` JSONB. */
export interface MyPartnerContactInfo {
    readonly personalEmail?: string | null;
    readonly workEmail?: string | null;
    readonly homePhone?: string | null;
    readonly workPhone?: string | null;
    readonly mobilePhone?: string | null;
    readonly whatsapp?: string | null;
    readonly website?: string | null;
}

/**
 * Social links the partner maintains. Mirrors the shared `socialNetworks` JSONB.
 * A key is `null` on a write that clears it (and on a read of a cleared one).
 */
export interface MyPartnerSocialNetworks {
    readonly facebook?: string | null;
    readonly instagram?: string | null;
    readonly twitter?: string | null;
    readonly linkedIn?: string | null;
    readonly tiktok?: string | null;
    readonly youtube?: string | null;
}

/**
 * The caller's own `partners` listing, as the account page shows it.
 *
 * A read allowlist mirroring `PartnerOwnerViewSchema` field-for-field (same
 * precedent as {@link MyHostTrade} — the web declares its own read interface
 * rather than importing the Zod-inferred type directly).
 *
 * `logoUrl`/`description`/`websiteUrl` are the LIVE, publicly visible content.
 * `pending*` + `contentReviewState` describe an edit awaiting admin review
 * (§6.3 step 4) — they never overwrite the live trio until approved.
 *
 * `contentApprovedAt` is the payment gate (AC-11): null means no admin has
 * accepted this partner's content yet, so the page must not offer to charge
 * them. It stays set once earned, so a partner editing an already-approved
 * listing keeps the CTA while the new edit waits.
 */
export interface MyPartner {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    /** Catalog type id (HOS-2336). `null` until the release-N backfill reaches the row. */
    readonly typeId?: string | null;
    /** The hydrated catalog type row (HOS-2336), as `PartnerTypeRefSchema` serializes it. */
    readonly partnerType?: {
        readonly id: string;
        readonly slug: string;
        readonly nameI18n: Readonly<Record<string, string | undefined>>;
        readonly lifecycleState: string;
    } | null;
    readonly logoUrl: string | null;
    readonly description: string | null;
    readonly websiteUrl: string | null;
    readonly contactInfo: MyPartnerContactInfo | null;
    readonly socialNetworks: MyPartnerSocialNetworks | null;
    readonly lifecycleState: string;
    readonly pendingLogoUrl: string | null;
    readonly pendingDescription: string | null;
    readonly pendingWebsiteUrl: string | null;
    readonly contentReviewState: 'pending' | 'approved' | 'rejected' | null;
    /** Why an admin turned the last submission down. Null unless rejected. */
    readonly contentReviewNote: string | null;
    /** When content FIRST cleared review — the AC-11 payment gate. */
    readonly contentApprovedAt: string | null;
    /** Set once the partner has been taken down (HOS-278 R-4) — the row survives. */
    readonly revokedAt: string | null;
    readonly revokeReason: string | null;
}

/** Response envelope for `GET /protected/partners/mine`. */
export interface MyPartnerResponse {
    /** `null` when the caller owns no partner listing — never a 403/404. */
    readonly partner: MyPartner | null;
    /** Owner-only explanation of the public presence surfaces (AC:V8b:1; V7 §1.6). */
    readonly presence: MyPartnerPresence | null;
}

/** Presence visibility derived by the API's shared public key reader. */
export interface MyPartnerPresence {
    readonly publicPage: 'visible' | 'hidden';
    readonly carousel: 'visible' | 'hidden';
    readonly moderated: boolean;
    readonly moderationReason: string | null;
}

/**
 * One logged promotion action, as the partner sees it (HOS-377).
 *
 * A read allowlist mirroring `partnerMentionPublicSchema`, same precedent as
 * {@link MyPartner}. The admin-only fields (`internalNote` and the audit
 * authors) are absent from this interface because they are absent from the
 * PAYLOAD — the service strips them server-side, so this is describing what
 * arrives rather than choosing what to render.
 */
export interface MyPartnerMention {
    readonly id: string;
    readonly partnerId: string;
    /** One of the 8 `PartnerMentionChannelEnum` values. */
    readonly channel: string;
    readonly batchId: string | null;
    readonly mentionedAt: string;
    /**
     * Link to the publication, so the partner can verify it.
     *
     * Null for a WhatsApp broadcast or an "other" channel — neither produces a
     * public permalink, which is why the URL is optional per channel rather
     * than globally required.
     */
    readonly url: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/**
 * One submission: a date, and every channel it ran on (AC-10).
 *
 * A campaign that ran on four networks is ONE thing that happened, so the log
 * shows one entry with four links rather than four entries sharing a date. A
 * mention logged on its own arrives as a single-item batch with a null
 * `batchId`, so the view has exactly one shape to render.
 */
export interface MyPartnerMentionBatch {
    readonly batchId: string | null;
    readonly mentionedAt: string;
    readonly mentions: readonly MyPartnerMention[];
}

/** Response envelope for `GET /protected/partners/mine/mentions`. */
export interface MyPartnerMentionsResponse {
    /**
     * Empty when the caller owns no partner, or owns one with nothing logged
     * yet — never a 403/404. Both are ordinary states, and a 403 would confirm
     * that some partner exists.
     */
    readonly batches: readonly MyPartnerMentionBatch[];
}

/** One metric's deduplicated counts over the requested window (HOS-1063). */
export interface MyPartnerStatsCounts {
    readonly unique: number;
    readonly total: number;
}

/**
 * Response envelope for `GET /protected/partners/mine/stats` (HOS-1063 A-4).
 *
 * `available: false` with nothing else is the answer for a caller who owns no
 * partner — never a 403/404, for the same reason the mentions log is not.
 *
 * `views` and `clicks` are present whenever `available` is true, INCLUDING for a
 * partner whose logo links nowhere and who therefore cannot receive clicks. That
 * is deliberate: the honest count of a thing that did not happen is zero, and it
 * is the SECTION that must omit a card whose surface does not exist. The API
 * deciding it instead would be a second source of truth about what the home
 * carousel renders.
 */
export interface MyPartnerStats {
    readonly available: boolean;
    readonly partner?: {
        readonly id: string;
        readonly name: string;
        readonly slug?: string;
        readonly websiteUrl?: string;
        readonly hasPublicPage?: boolean;
    };
    readonly windowDays?: number;
    readonly views?: MyPartnerStatsCounts;
    readonly clicks?: MyPartnerStatsCounts;
}

/** What a partner may PATCH onto their own listing. */
export interface MyPartnerUpdate {
    readonly logoUrl?: string | null;
    readonly description?: string | null;
    readonly websiteUrl?: string | null;
    readonly contactInfo?: MyPartnerContactInfo | null;
    readonly socialNetworks?: MyPartnerSocialNetworks | null;
}

/**
 * Partner self-service view/edit of their OWN `partners` listing.
 *
 * Auth-only (no permission — HOS-278 AC-7): an approved partner is an ordinary
 * account with no role/permission change, so ownership of the row is the only
 * gate. `mine()` answers `{ partner: null }` rather than an error when the
 * caller owns none, mirroring {@link hostTradesApi.mine}.
 */
export const partnersApi = {
    /**
     * Claim an approved Partner using the one-time secret from its email link.
     *
     * @param params - Partner UUID and the secret from the URL fragment.
     * @returns The claim on success; errors distinguish an invalid link (404),
     * an already claimed Partner (409), an account that owns another Partner
     * (409), an account whose email differs from the application's (403
     * `PARTNER_CLAIM_EMAIL_MISMATCH`), or an unauthenticated request (401).
     */
    claim({
        partnerId,
        secret
    }: {
        readonly partnerId: string;
        readonly secret: string;
    }): Promise<ApiResult<z.infer<typeof PartnerClaimResponseSchema>>> {
        return apiClient.postProtected({
            path: '/api/v1/protected/partner-claims',
            body: { partnerId, secret }
        });
    },

    /**
     * Asks whether the signed-in account is the account of a claim link's mailbox
     * (HOS-2353). Answers a boolean only; never the mailbox itself.
     *
     * @param params - Partner UUID and the secret from the URL fragment.
     * @returns `{ emailMatches }`, or an error (404 invalid link, 409 already
     * claimed, 401 unauthenticated).
     */
    checkClaim({
        partnerId,
        secret
    }: {
        readonly partnerId: string;
        readonly secret: string;
    }): Promise<ApiResult<z.infer<typeof PartnerClaimCheckResponseSchema>>> {
        return apiClient.postProtected({
            path: '/api/v1/protected/partner-claims/check',
            body: { partnerId, secret }
        });
    },

    /**
     * Fetches the caller's own partner listing, or `null`.
     *
     * @param params - `{ cookieHeader }` when calling from SSR; omit in the browser.
     * @returns The caller's listing, or an error the page degrades from.
     */
    mine({ cookieHeader }: { cookieHeader?: string } = {}): Promise<ApiResult<MyPartnerResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/partners/mine`,
            cookieHeader
        });
    },

    /**
     * Applies an edit to the caller's own partner listing.
     *
     * `contactInfo`/`socialNetworks` apply immediately and are MERGED with the
     * stored value, so omitting a key preserves it. Any of
     * `logoUrl`/`description`/`websiteUrl` present goes to the PENDING columns
     * and waits for admin review — see `PartnerOwnerUpdateSchema`'s JSDoc for
     * the full contract.
     *
     * @param body - The changed fields only (validated by `PartnerOwnerUpdateSchema`).
     * @returns The updated listing (owner view shape).
     */
    updateMine(body: MyPartnerUpdate): Promise<ApiResult<{ readonly partner: MyPartner }>> {
        return apiClient.patch({ path: `${PROTECTED}/partners/mine`, body });
    },

    /**
     * The caller's own mentions log, grouped by submission, newest first.
     *
     * Answers `{ batches: [] }` rather than an error when the caller owns no
     * partner — the same shape as {@link partnersApi.mine} answering `null`,
     * and for the same reason: owning no listing is an ordinary state, and a
     * 403 would confirm that some partner exists.
     *
     * `internalNote` and the audit authors are stripped by the SERVICE, not by
     * this call, so a future caller cannot forget to omit them.
     *
     * @param params - `{ cookieHeader }` when calling from SSR; omit in the browser.
     * @returns The caller's log, or an error the page degrades from.
     */
    mineMentions({
        cookieHeader
    }: {
        cookieHeader?: string;
    } = {}): Promise<ApiResult<MyPartnerMentionsResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/partners/mine/mentions`,
            cookieHeader
        });
    },

    /**
     * The caller's own in-platform statistics over a 7- or 30-day window
     * (HOS-1063 A-4).
     *
     * Answers `{ available: false }` rather than an error when the caller owns
     * no partner — the same fail-closed shape as {@link partnersApi.mineMentions},
     * and for the same reason: a 403 would confirm a partner exists.
     *
     * The payload carries the NUMBERS plus `slug`/`websiteUrl`, and says
     * nothing about which cards to render. That is `resolvePartnerLogoLink`'s
     * job — see `PartnerStatsSection.astro`.
     *
     * @param params - `{ windowDays }`, and `{ cookieHeader }` when calling from SSR.
     * @returns The caller's statistics, or an error the page degrades from.
     */
    mineStats({
        cookieHeader,
        windowDays = 30
    }: {
        cookieHeader?: string;
        windowDays?: 7 | 30;
    } = {}): Promise<ApiResult<MyPartnerStats>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/partners/mine/stats?windowDays=${windowDays}`,
            cookieHeader
        });
    }
};

// --- Host Analytics (Protected — SPEC-207) ---

/** Analytics window type for time-range queries */
type AnalyticsWindow = '7d' | '30d';

/**
 * Windows the QR scan aggregate accepts (HOS-1787 leaf 5.7 added `90d` for the
 * business-line removal notice). Deliberately narrower than `AnalyticsWindow`
 * for the view-stat endpoints, which keep the original two values.
 */
type QrScanWindow = AnalyticsWindow | '90d';

/** Protected host analytics API endpoints. All require auth + VIEW_BASIC_STATS entitlement. */
export const hostAnalyticsApi = {
    /**
     * Get accommodation views (cumulative) over a time window.
     *
     * Returns one row per owned accommodation with cumulative view counts
     * for the requested window. Use this for the per-property ranked list
     * in the ViewsWidget.
     *
     * @remarks
     * The daily-series variant (date-bucketed chart data) is implemented in
     * `getViewsDailySeries` — wired as part of SPEC-207 Fase A.
     *
     * @param params - Time window: '7d' or '30d'
     * @returns Cumulative per-accommodation view counts for the window
     */
    getViews({ window: windowParam }: { readonly window: AnalyticsWindow }): Promise<
        ApiResult<
            readonly {
                readonly entityId: string;
                readonly unique: number;
                readonly total: number;
            }[]
        >
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/views/accommodations/me`,
            params: { window: windowParam }
        });
    },

    /**
     * Get the gap-filled daily view-count series for all accommodations owned by
     * the authenticated host over a rolling window.
     *
     * Returns exactly `windowDays` items (7 or 30), one per calendar day ordered
     * oldest → newest. Days with no views have `total: 0` (gap-filled by the
     * server). Gated by the same `view_basic_stats` entitlement as `getViews`.
     *
     * Use this to feed the line chart in the ViewsWidget (SPEC-207 Fase A).
     *
     * @param params - Time window: '7d' or '30d'
     * @returns Daily series `{ window, items: { date, total }[] }`
     */
    getViewsDailySeries({ window: windowParam }: { readonly window: AnalyticsWindow }): Promise<
        ApiResult<{
            readonly window: '7d' | '30d';
            readonly items: readonly { readonly date: string; readonly total: number }[];
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/views/accommodations/me/daily-series`,
            params: { window: windowParam }
        });
    },

    /**
     * List the authenticated host's own accommodations (id + name only needed
     * for cross-referencing analytics by accommodation). Server-side filtered
     * by actor.id.
     *
     * @param params - Optional SSR cookie header (see {@link protectedConversationsApi.list})
     */
    listOwnAccommodations(params?: {
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{ readonly items: readonly { readonly id: string; readonly name: string }[] }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations`,
            params: { pageSize: 50, sortBy: 'createdAt', sortOrder: 'desc' },
            cookieHeader: params?.cookieHeader
        });
    },

    /**
     * Get favorites breakdown per accommodation.
     *
     * @remarks
     * SPEC-207: wired to the real backend endpoint. Returns a raw array of
     * `{accommodationId, slug, bookmarkCount}` items. The caller is responsible
     * for crossing this with the accommodation names map and calling
     * `transformFavoritesBreakdown`. Gated by the `view_advanced_stats`
     * entitlement server-side.
     *
     * @returns Raw per-accommodation bookmark counts array
     *
     * @example
     * ```ts
     * const result = await hostAnalyticsApi.getFavoritesBreakdown();
     * if (result.ok) console.log(result.data[0].bookmarkCount);
     * ```
     */
    getFavoritesBreakdown(): Promise<
        ApiResult<
            readonly {
                readonly accommodationId: string;
                readonly slug: string;
                readonly bookmarkCount: number;
            }[]
        >
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/my/favorites-breakdown`
        });
    },

    /**
     * Get response rate and average response time.
     *
     * @returns Response rate percentage and average response time in minutes
     *
     * @example
     * ```ts
     * const result = await hostAnalyticsApi.getResponseRate();
     * if (result.ok) console.log(result.data.responseRatePct);
     * ```
     */
    getResponseRate(params?: {
        readonly vertical: ConversationVertical;
        readonly listingId?: string;
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{
            readonly responseRatePct: number;
            readonly avgResponseTimeMinutes: number | null;
        }>
    > {
        const { cookieHeader, ...scope } = params ?? {};
        return apiClient.getProtected({
            path: `${PROTECTED}/conversations/me/response-rate`,
            params: scope,
            cookieHeader
        });
    },

    /**
     * Get monthly inquiry trend over the specified number of months.
     *
     * @param params - Number of months to look back (default: 6)
     * @returns Monthly inquiry counts for the host's accommodations
     *
     * @example
     * ```ts
     * const result = await hostAnalyticsApi.getInquiryTrend({ months: 6 });
     * if (result.ok) console.log(result.data.months);
     * ```
     */
    getInquiryTrend({
        months = 6,
        cookieHeader,
        ...scope
    }: {
        readonly months?: number;
        readonly vertical?: ConversationVertical;
        readonly listingId?: string;
        readonly cookieHeader?: string;
    } = {}): Promise<
        ApiResult<{
            readonly months: readonly { readonly month: string; readonly count: number }[];
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/conversations/me/monthly-inquiries`,
            params: { months, ...scope },
            cookieHeader
        });
    },

    /**
     * Get market comparison data for the host's accommodations.
     *
     * @returns Market comparison items with ratings, reviews, and prices
     *
     * @example
     * ```ts
     * const result = await hostAnalyticsApi.getMarketComparison();
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    getMarketComparison(): Promise<
        ApiResult<{
            readonly comparisons: readonly {
                readonly accommodationId: string;
                readonly accommodationName: string;
                readonly accommodationType: string;
                readonly destinationId: string;
                readonly destinationName: string | null;
                readonly yourRating: number | null;
                readonly yourReviews: number;
                readonly destinationAvgRating: number | null;
                readonly destinationReviewsTotal: number;
                readonly yourPrice: number | null;
                readonly destinationAvgPrice: number | null;
            }[];
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/my/market-comparison`
        });
    }
};

// --- Listing Analytics (Protected — HOS-734) ---

/** The two venue/experience verticals — matches `VenueOrExperience` in `@repo/billing`. */
type ListingAnalyticsVertical = 'venue' | 'experience';

/** Path segment each vertical mounts its protected routes under. */
const LISTING_VERTICAL_PATH: Readonly<Record<ListingAnalyticsVertical, string>> = {
    venue: 'venues',
    experience: 'experiences'
};

/**
 * Protected venue/experience basic-stats API endpoints
 * (HOS-734). Mirrors `hostAnalyticsApi`'s accommodation views shape — same
 * `entity_views` telemetry table, same `view_basic_stats` entitlement,
 * applied to the two venue/experience verticals instead of ACCOMMODATION.
 *
 * Venue's menu QR and its scan analytics (HOS-1044) are no longer out of
 * scope: `getMenuQr` and `getMenuQrScans` below, gated by the
 * `menu_qr_scan_metrics` entitlement (granted by `venue-premium` only).
 * Still out of scope, per vertical, and still without an endpoint or
 * entitlement key: venue's most-viewed dishes, and experience's origin
 * destinations.
 */
/**
 * Protected listing endpoints the OWNER reads about their own listings
 * (HOS-1286).
 *
 * Separate from {@link listingAnalyticsApi} on purpose: that object is the
 * `view_basic_stats` surface and everything on it is entitlement-gated
 * telemetry. This is "which listings do I own", which the add-on purchase panel
 * needs to offer a per-listing visibility boost a target to point at, and which
 * no entitlement gates.
 */
export const ownerListingsApi = {
    /**
     * List the caller's own listings in one venue or experience vertical.
     *
     * @param params - `{ vertical }`
     * @returns `{ listings }` — the owner's listing summaries for that vertical.
     */
    listMine({
        vertical,
        cookieHeader
    }: {
        readonly vertical: ListingAnalyticsVertical;
        /** Forwarded when called from SSR, as `hostAnalyticsApi.listOwnAccommodations` does. */
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{
            readonly listings: readonly {
                readonly id: string;
                readonly name: string;
                readonly slug: string;
            }[];
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PATH[vertical]}/mine`,
            cookieHeader
        });
    }
};

/** Section-state response for one vertical, inferred from its catalog schema. */
type ListingSectionStatesResponse<V extends ListingAnalyticsVertical> = V extends 'venue'
    ? z.infer<typeof VenueListingSectionStatesSchema>
    : z.infer<typeof ExperienceListingSectionStatesSchema>;

export const listingAnalyticsApi = {
    /**
     * Read the owner's resolved section and trait availability for one listing.
     *
     * Generic on the vertical so a venue caller keeps the venue-shaped record
     * (`sections.menu.traits.qr`) and an experience caller the experience one.
     * The route already exists for both (`GET /{id}/sections`); until this leaf
     * only the venue half had a web caller.
     */
    getListingSectionStates<V extends ListingAnalyticsVertical>({
        vertical,
        listingId,
        businessLines,
        cookieHeader
    }: {
        readonly vertical: V;
        readonly listingId: string;
        /**
         * HOS-1787 leaf 5.7: comma-separated hypothetical selection. The API
         * resolves the map for it instead of the stored row, which is how the
         * editor learns what a removal would hide before saving it.
         */
        readonly businessLines?: readonly string[];
        /** Forwarded when called from SSR, like `fetchOwnerListingDetail`. */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<ListingSectionStatesResponse<V>>> {
        return apiClient.getProtected<ListingSectionStatesResponse<V>>({
            path: `${PROTECTED}/${LISTING_VERTICAL_PATH[vertical]}/${listingId}/sections`,
            ...(businessLines ? { params: { businessLines: businessLines.join(',') } } : {}),
            cookieHeader
        });
    },

    /**
     * Read the owner's resolved accommodation section and trait availability
     * (HOS-1809). The editor hub shows a `locked` line for a withheld section.
     */
    getAccommodationSectionStates({
        accommodationId,
        cookieHeader
    }: {
        readonly accommodationId: string;
        /** Forwarded when called from SSR. */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<z.infer<typeof AccommodationListingSectionStatesSchema>>> {
        return apiClient.getProtected<z.infer<typeof AccommodationListingSectionStatesSchema>>({
            path: `${PROTECTED}/accommodations/${accommodationId}/sections`,
            cookieHeader
        });
    },

    /** Read the owner's resolved venue section and trait availability. */
    getVenueSectionStates({
        venueId,
        cookieHeader
    }: {
        readonly venueId: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<z.infer<typeof VenueListingSectionStatesSchema>>> {
        return listingAnalyticsApi.getListingSectionStates({
            vertical: 'venue',
            listingId: venueId,
            cookieHeader
        });
    },

    /**
     * Get the Umami-backed traffic breakdown (referrers, countries, devices and,
     * for accommodations, the contact funnel) of ONE owned listing (HOS-2119).
     *
     * The payload is typed `unknown` on purpose: the consumer validates it with
     * `ListingTrafficStatsResponseSchema` and treats any mismatch as "unavailable".
     *
     * @param params - `{ entityType, entityId, window }`
     * @returns The raw response body, to be validated by the caller.
     */
    getTrafficStats({
        entityType,
        entityId,
        window: windowParam
    }: {
        readonly entityType: ListingTrafficStatsEntityType;
        readonly entityId: string;
        readonly window: ListingTrafficStatsWindow;
    }): Promise<ApiResult<unknown>> {
        return apiClient.getProtected<unknown>({
            path: `${PROTECTED}/views/${entityType}/${entityId}/traffic-stats`,
            params: { window: windowParam }
        });
    },

    /**
     * Get view stats (cumulative) for every listing the caller owns in one
     * venue/experience verticals, over a rolling window.
     *
     * @param params - `{ vertical, window }`
     * @returns One `{ entityId, unique, total }` entry per owned listing.
     */
    getViews({
        vertical,
        window: windowParam
    }: {
        readonly vertical: ListingAnalyticsVertical;
        readonly window: AnalyticsWindow;
    }): Promise<
        ApiResult<
            readonly {
                readonly entityId: string;
                readonly unique: number;
                readonly total: number;
            }[]
        >
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PATH[vertical]}/mine/views`,
            params: { window: windowParam }
        });
    },

    /**
     * Get the gap-filled daily view-count series for every listing the
     * caller owns in a venue or experience vertical, over a rolling window.
     * Aggregated across all of the owner's listings of that vertical — one
     * series per vertical, never one per listing.
     *
     * Feeds `ListingViewsDailyChart` inside the `mi-cuenta/comercio` views
     * widget (HOS-1193). Gated by the same `view_basic_stats` entitlement as
     * {@link getViews}, so a `403 ENTITLEMENT_REQUIRED` here means the
     * vertical has no tier and the chart renders nothing.
     *
     * @param params - `{ vertical, window }`
     * @returns Daily series `{ window, items: { date, total }[] }`.
     */
    getViewsDailySeries({
        vertical,
        window: windowParam
    }: {
        readonly vertical: ListingAnalyticsVertical;
        readonly window: AnalyticsWindow;
    }): Promise<
        ApiResult<{
            readonly window: '7d' | '30d';
            readonly items: readonly { readonly date: string; readonly total: number }[];
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PATH[vertical]}/mine/views/daily-series`,
            params: { window: windowParam }
        });
    },

    /**
     * Get the menu QR for one venue listing (HOS-1044 §6.2). Mints the
     * code on first call and reuses it afterwards — the SAME `qr_codes` row
     * every time, even across a slug rename (the target is repointed
     * server-side, not the code itself).
     *
     * Premium-only: a caller on venue basic/pro gets a `403`, which the
     * panel renders as a locked upsell state, never a generic error.
     *
     * @param params - `{ venueId }`
     * @returns The QR's SVG markup, the scan URL it encodes, its target URL,
     *   and both slugs.
     */
    getMenuQr({ venueId }: { readonly venueId: string }): Promise<
        ApiResult<{
            readonly svg: string;
            readonly url: string;
            readonly targetUrl: string;
            readonly slug: string;
            readonly qrSlug: string;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/venues/${venueId}/menu-qr`
        });
    },

    /**
     * Get the scan aggregate for one venue listing's menu QR (HOS-1044
     * §6.4): total, a gap-filled daily series, and device/OS/language
     * breakdowns over a rolling window. A venue with no menu QR minted yet
     * gets an all-zero aggregate — this endpoint never mints a code.
     *
     * Same gate as {@link getMenuQr}: a `403` means the panel should render
     * the locked upsell state.
     *
     * @param params - `{ venueId, window }`
     * @returns The scan aggregate for the requested window.
     */
    getMenuQrScans({
        venueId,
        window: windowParam
    }: {
        readonly venueId: string;
        readonly window: QrScanWindow;
    }): Promise<
        ApiResult<{
            readonly window: QrScanWindow;
            readonly total: number;
            readonly dailySeries: readonly { readonly date: string; readonly total: number }[];
            readonly byDeviceType: Readonly<Record<string, number>>;
            readonly byOs: Readonly<Record<string, number>>;
            readonly byBrowserLanguage: Readonly<Record<string, number>>;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/venues/${venueId}/menu-qr/scans`,
            params: { window: windowParam }
        });
    },

    /**
     * Get advanced daily views and click metrics for one venue listing (HOS-2261).
     *
     * @param params - Venue id and requested rolling window.
     * @returns The venue metrics response or the protected route error.
     */
    getVenueStats({
        id,
        window: windowParam
    }: {
        readonly id: string;
        readonly window: VenueStatsWindow;
    }): Promise<ApiResult<VenueListingStats>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/venues/${id}/stats`,
            params: { window: windowParam }
        });
    },

    /**
     * Per-event statistics of one venue agenda (HOS-2265): `views` (impressions)
     * and `ticketClicks` for each event over a rolling window.
     *
     * Answers `403 ENTITLEMENT_REQUIRED` (`venue_event_stats`) for a plan without
     * the key and `404` for a listing the caller does not own.
     *
     * @param params - Venue id and the rolling window.
     * @returns The per-event stats, or the protected route error.
     */
    getVenueEventStats({
        id,
        window: windowParam
    }: {
        readonly id: string;
        readonly window: VenueEventStatsWindow;
    }): Promise<ApiResult<VenueEventStatsOutput>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/venues/${id}/events/stats`,
            params: { window: windowParam }
        });
    },

    /**
     * Contact attempts and favorites of one owned listing (HOS-2187), for the
     * three verticals, from the one shared reader. The venue is served at
     * `/venues/{id}/engagement`; its `/stats` route keeps the legacy views fields.
     *
     * Answers `403 ENTITLEMENT_REQUIRED` (`view_advanced_stats`) for a plan
     * without advanced stats and `404` for a listing the caller does not own.
     *
     * @param params - Vertical, listing id and the rolling window.
     * @returns The engagement metrics of the window, or the protected route error.
     */
    getEngagementStats({
        vertical,
        id,
        window: windowParam
    }: {
        readonly vertical: 'accommodation' | 'experience' | 'venue';
        readonly id: string;
        readonly window: ListingEngagementWindow;
    }): Promise<ApiResult<ListingEngagementStats>> {
        return apiClient.getProtected({
            path:
                vertical === 'venue'
                    ? `${PROTECTED}/venues/${id}/engagement`
                    : `${PROTECTED}/${vertical === 'accommodation' ? 'accommodations' : 'experiences'}/${id}/stats`,
            params: { window: windowParam }
        });
    }
};

// --- Accommodation Contact (Protected) ---

/** Contact info returned by the protected endpoint. */
interface AccommodationContactResponse {
    readonly email?: string;
    readonly phone?: string;
    readonly website?: string;
}

/**
 * Protected venue reads for signed-in VISITORS (not the owner surfaces).
 *
 * @see GET /api/v1/protected/venues/:id/whatsapp (HOS-2256)
 */
export const protectedVenuesApi = {
    /**
     * Get the WhatsApp number of a published venue for any signed-in account
     * (HOS-2709). The public page is session-blind and edge-cached, so the number
     * is never in the HTML and is fetched here instead.
     *
     * @param params - Venue ID + optional SSR cookie header.
     * @returns `{ number }`, `number` being `null` when the venue shares none.
     */
    getWhatsApp({
        id,
        cookieHeader
    }: {
        readonly id: string;
        /** SSR-only: raw `Cookie` header so the request carries the session. */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly number: string | null }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/venues/${id}/whatsapp`,
            cookieHeader
        });
    },

    /**
     * Hydrate a side-by-side venue comparison (HOS-3128).
     *
     * Same contract as {@link protectedAccommodationsApi.compare}: the server
     * re-validates the tourist `can_compare_accommodations` entitlement and the
     * `max_compare_items` cap, and omits venues the caller cannot view.
     *
     * @param body - The venue IDs to compare (min 2, max 10).
     * @returns The matched venues, ordered to match the request, in `items`.
     */
    compare(body: {
        readonly ids: readonly string[];
    }): Promise<ApiResult<VenueComparisonResponse>> {
        return apiClient.postProtected({ path: `${PROTECTED}/venues/compare`, body });
    }
};

/**
 * Protected experience reads for signed-in VISITORS (not the owner surfaces).
 *
 * @see GET /api/v1/protected/experiences/:id/whatsapp (HOS-2709)
 */
export const protectedExperiencesApi = {
    /**
     * Get the WhatsApp number of a published experience for any signed-in
     * account. The public page is session-blind and edge-cached, so the number
     * is never in the HTML and is fetched here instead.
     *
     * @param params - Experience ID + optional SSR cookie header.
     * @returns `{ number }`, `number` being `null` when the owner configured none.
     */
    getWhatsApp({
        id,
        cookieHeader
    }: {
        readonly id: string;
        /** SSR-only: raw `Cookie` header so the request carries the session. */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly number: string | null }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/experiences/${id}/whatsapp`,
            cookieHeader
        });
    },

    /**
     * Hydrate a side-by-side experience comparison (HOS-3128).
     *
     * Same contract as {@link protectedAccommodationsApi.compare}: the server
     * re-validates the tourist `can_compare_accommodations` entitlement and the
     * `max_compare_items` cap, and omits experiences the caller cannot view.
     *
     * @param body - The experience IDs to compare (min 2, max 10).
     * @returns The matched experiences, ordered to match the request, in `items`.
     */
    compare(body: {
        readonly ids: readonly string[];
    }): Promise<ApiResult<ExperienceComparisonResponse>> {
        return apiClient.postProtected({ path: `${PROTECTED}/experiences/compare`, body });
    }
};

/** Accommodation lifecycle state values used as query filter */

/** Protected accommodation API endpoints (require auth). */
export const protectedAccommodationsApi = {
    /**
     * Get resolved contact info for an accommodation.
     * Only available to authenticated users.
     *
     * @param params - Accommodation ID
     * @returns Resolved email, phone, and/or website (fields omitted when not available)
     */
    getContactInfo({
        id
    }: {
        readonly id: string;
    }): Promise<ApiResult<AccommodationContactResponse>> {
        return apiClient.getProtected({ path: `${PROTECTED}/accommodations/${id}/contact` });
    },

    /**
     * Get the accommodation's WhatsApp number (HOS-19, HOS-2709). Any signed-in
     * account reads it; no plan is consulted. `number` is `null` when the owner
     * configured none.
     *
     * Lives on the protected (per-user, `private, no-store`) route on purpose: the
     * public detail payload is shared-cached, so the number cannot ride it safely.
     *
     * @param params - Accommodation ID + optional SSR cookie header.
     * @returns `{ number }`.
     */
    getWhatsApp({
        id,
        cookieHeader
    }: {
        readonly id: string;
        /** SSR-only: raw `Cookie` header so the request carries the session. */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly number: string | null }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${id}/whatsapp`,
            cookieHeader
        });
    },

    /**
     * List accommodations owned by the authenticated user.
     * Results are filtered server-side to only include accommodations where ownerId === actor.id.
     *
     * @param params - Optional pagination and publication-state filter (HOS-1641:
     *   the query parameter is `publicationStatus`, any `PublicationStatusEnum` value)
     * @returns Paginated list of the user's accommodations
     *
     * @example
     * ```ts
     * const result = await protectedAccommodationsApi.listOwn({ pageSize: 50 });
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    listOwn(params?: {
        readonly page?: number;
        readonly pageSize?: number;
        readonly publicationStatus?: PublicationStatusEnum;
    }): Promise<ApiResult<PaginatedResponse<Record<string, unknown>>>> {
        return apiClient.getListProtected({ path: `${PROTECTED}/accommodations`, params });
    },

    /**
     * Get a single accommodation owned by the authenticated user.
     * Returns the accommodation only if ownerId === actor.id.
     * Returns a non-ok result if not found or not owned.
     *
     * @param params - Accommodation ID
     * @returns The accommodation record or null
     *
     * @example
     * ```ts
     * const result = await protectedAccommodationsApi.getOwnById({ id: 'acc-uuid' });
     * if (result.ok && result.data) { ... }
     * ```
     */
    getOwnById({
        id
    }: {
        readonly id: string;
    }): Promise<ApiResult<Record<string, unknown> | null>> {
        return apiClient.getProtected({ path: `${PROTECTED}/accommodations/${id}` });
    },

    /**
     * Hydrate a side-by-side accommodation comparison (SPEC-288).
     *
     * Sends the selected accommodation IDs and returns the matching
     * accommodation summaries (ordered to match the request, non-viewable
     * entries omitted). The server re-validates the per-plan `MAX_COMPARE_ITEMS`
     * cap, so this can fail with `ENTITLEMENT_REQUIRED` (no compare entitlement)
     * or `LIMIT_REACHED` (too many IDs for the caller's plan).
     *
     * @param body - The accommodation IDs to compare (min 2, max 10).
     * @returns The matched accommodation summaries in `items`.
     *
     * @example
     * ```ts
     * const result = await protectedAccommodationsApi.compare({ ids: ['a', 'b'] });
     * if (result.ok) console.log(result.data.items.length);
     * ```
     */
    compare(body: {
        readonly ids: readonly string[];
    }): Promise<ApiResult<AccommodationComparisonResponse>> {
        return apiClient.postProtected({ path: `${PROTECTED}/accommodations/compare`, body });
    }
};

// --- Media (Protected) ---

/**
 * Protected media API endpoints (require auth session).
 */
export const protectedMediaApi = {
    /**
     * Delete a Cloudinary media asset for an entity owned by the authenticated user.
     *
     * The server verifies that the publicId encodes an entity owned by the actor.
     * Returns { deleted: true, publicId, wasPresent } on success.
     * Best-effort: callers should not block UI on failure.
     *
     * @param params - The Cloudinary publicId of the asset to delete
     * @returns Whether the asset was deleted and whether it was present
     *
     * @example
     * ```ts
     * const result = await protectedMediaApi.deleteMedia({
     *   publicId: 'hospeda/dev/accommodations/uuid/gallery/abc123'
     * });
     * if (result.ok) console.log(result.data.wasPresent);
     * ```
     */
    deleteMedia({ publicId }: { readonly publicId: string }): Promise<
        ApiResult<{
            readonly deleted: true;
            readonly publicId: string;
            readonly wasPresent?: boolean;
        }>
    > {
        const encoded = encodeURIComponent(publicId);
        return apiClient.delete({
            path: `${PROTECTED}/media/delete-entity?publicId=${encoded}`
        });
    }
};

// --- Accommodation Editor (SPEC-208) ---

/**
 * Protected geocoding API endpoints (SPEC-208, Phase C PR2).
 * Wraps the protected geocoding proxy for the web accommodation editor.
 */
export const geocodingApi = {
    /**
     * Search for address suggestions via the geocoding proxy.
     *
     * @param params - Query string and optional locale
     * @returns Array of geocoding suggestions with label, lat, lng, and structured fields
     *
     * @example
     * ```ts
     * const result = await geocodingApi.search({ q: 'Belgrano 123' });
     * if (result.ok) console.log(result.data.suggestions);
     * ```
     */
    search({
        q,
        locale = 'es'
    }: {
        readonly q: string;
        readonly locale?: 'es' | 'en' | 'pt';
    }): Promise<
        ApiResult<{
            readonly suggestions: ReadonlyArray<{
                readonly label: string;
                readonly lat: number;
                readonly lng: number;
                readonly street?: string;
                readonly number?: string;
                readonly city?: string;
                readonly state?: string;
                readonly country?: string;
            }>;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/geocoding/autocomplete`,
            params: { q, locale }
        });
    },

    /**
     * Reverse geocode coordinates to a structured address.
     *
     * @param params - Latitude and longitude
     * @returns A single geocoding suggestion or null
     *
     * @example
     * ```ts
     * const result = await geocodingApi.reverse({ lat: -32.4825, lng: -58.2372 });
     * if (result.ok && result.data.suggestion) console.log(result.data.suggestion.label);
     * ```
     */
    reverse({ lat, lng }: { readonly lat: number; readonly lng: number }): Promise<
        ApiResult<{
            readonly suggestion: {
                readonly label: string;
                readonly lat: number;
                readonly lng: number;
                readonly street?: string;
                readonly number?: string;
                readonly city?: string;
                readonly state?: string;
                readonly country?: string;
            } | null;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/geocoding/reverse`,
            params: { lat, lng }
        });
    }
};

/**
 * A single DRAFT accommodation surfaced by the host-onboarding precheck.
 */
export interface HostOnboardingPrecheckDraft {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
}

/**
 * The six possible outcomes of the host-onboarding precheck decision matrix
 * (BETA-197). Mirrors `OnboardingPrecheckDecision` in
 * `apps/api/src/services/onboarding-precheck.ts` — kept as a local literal
 * union here since the web app does not import API-internal types.
 */
export type HostOnboardingPrecheckDecision =
    | 'create_direct'
    | 'upgrade_only'
    | 'resume_or_create'
    | 'resume_delete_or_upgrade'
    | 'pick_draft_or_create'
    | 'pick_draft_delete_or_upgrade';

/**
 * Response shape for `GET /protected/host-onboarding/precheck`.
 */
export interface HostOnboardingPrecheckResponse {
    /** Total non-deleted accommodations owned by the actor. */
    readonly currentCount: number;
    /** Plan ceiling for accommodations owned; `-1` means unlimited. */
    readonly maxAllowed: number;
    /** Whether the actor's plan still has room for one more accommodation. */
    readonly hasQuota: boolean;
    /** Number of non-deleted DRAFT accommodations owned by the actor. */
    readonly draftCount: number;
    /** The actor's DRAFT accommodations (id/slug/name only). */
    readonly drafts: ReadonlyArray<HostOnboardingPrecheckDraft>;
    /** Which dialog/action the "publicar nueva" flow should show. */
    readonly decision: HostOnboardingPrecheckDecision;
}

/**
 * Host-onboarding precheck API (BETA-197).
 * Read-only endpoint the "publicar nueva" flow calls BEFORE rendering the
 * onboarding form, so it can decide whether to create directly, offer to
 * resume/pick among existing DRAFTs, or send the user to upgrade.
 */
export const hostOnboardingApi = {
    /**
     * Precheck the onboarding decision for the current actor.
     *
     * @param params - Optional SSR cookie header (browser callers omit it;
     *   `credentials: 'include'` covers them).
     * @returns The draft/quota counts and the derived decision.
     *
     * @example
     * ```ts
     * const result = await hostOnboardingApi.precheck({ cookieHeader });
     * if (result.ok) console.log(result.data.decision);
     * ```
     */
    precheck({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    } = {}): Promise<ApiResult<HostOnboardingPrecheckResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/host-onboarding/precheck`,
            cookieHeader
        });
    }
};

/**
 * The three verticals reachable from the header's "Publicar" menu (HOS-1156).
 *
 * A local literal union, same precedent as `HostOnboardingPrecheckDecision`
 * above: the web app does not import `@repo/billing`'s `PublishVertical` here,
 * so a change to the API contract surfaces as a typecheck failure at the call
 * sites rather than silently reshaping a rendered page.
 */
export type PublishVerticalSlug = 'accommodation' | 'venue' | 'experience';
export type SubscribeDestinationResponse = z.infer<typeof SubscribeDestinationResponseSchema>;

/**
 * Publish precheck API (HOS-1156 D-7).
 *
 * The vertical-parameterised generalisation of {@link hostOnboardingApi}: one
 * read-only endpoint each `/publicar/*` page calls BEFORE rendering its create
 * form, to decide whether to create directly, resume/pick among existing
 * DRAFTs, or send the owner to upgrade.
 *
 * The response shape is identical to the accommodation-only ancestor's, so
 * {@link HostOnboardingPrecheckResponse} is reused rather than copied.
 */
export const publishApi = {
    /**
     * Publish a venue or experience listing.
     *
     * @param params.vertical - Listing vertical.
     * @param params.id - Listing identifier.
     * @returns The published listing or a typed API error.
     */
    publish({
        vertical,
        id
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly id: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PLURAL[vertical]}/${id}/publish`
        });
    },

    /**
     * Unpublish one listing the caller owns (PB6, `PUBLISHED` → `DRAFT`), in any
     * publish vertical. It stops appearing on the public site immediately.
     *
     * @param params.vertical - Listing vertical.
     * @param params.id - Listing identifier.
     * @returns The updated listing or a typed API error.
     */
    unpublish({
        vertical,
        id
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly id: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PLURAL[vertical]}/${id}/unpublish`
        });
    },

    /**
     * Precheck publishing in one vertical for the current actor.
     *
     * @param params.vertical - Which vertical to precheck.
     * @param params.cookieHeader - Optional SSR cookie header (browser callers
     *   omit it; `credentials: 'include'` covers them).
     * @returns The listing/draft counts, the quota verdict and the decision.
     *
     * @example
     * ```ts
     * const result = await publishApi.precheck({ vertical: 'venue', cookieHeader });
     * if (result.ok) console.log(result.data.decision);
     * ```
     */
    precheck({
        vertical,
        cookieHeader
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<HostOnboardingPrecheckResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/publish/precheck/${vertical}`,
            cookieHeader
        });
    },

    subscribeDestination({
        vertical,
        cookieHeader
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<SubscribeDestinationResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/publish/subscribe-destination/${vertical}`,
            cookieHeader
        });
    },

    /**
     * Reads the notices of every listing the caller owns in one vertical
     * (HOS-1492, V8a.1b): `PURGED` (rows 20 and 31), archived (row 18),
     * moderated (row 24), fix request and lifted moderation (row 30) and surplus
     * (rows 8/9), plus whether the trial is running (row 2) and the recurring
     * add-ons per listing (rows 18, 24, 25). The surface only shows what the
     * read resolved; it never decides.
     *
     * @param params.vertical - Which vertical to read.
     * @param params.cookieHeader - Optional SSR cookie header.
     * @returns `{ trialRunning, items: { listingId, name, publicationStatus, recurringListingAddons, notices }[] }`.
     *
     * @example
     * ```ts
     * const result = await publishApi.listingNotices({ vertical: 'accommodation', cookieHeader });
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    listingNotices({
        vertical,
        cookieHeader
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<ListingNoticesResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/publish/listing-notices/${vertical}`,
            cookieHeader
        });
    },

    /**
     * Reads the caller's accumulated trial days in one vertical and their origin
     * (HOS-1492, row 4): `{ status: 'NONE' }` without a trial row, otherwise the
     * status, the start and end instants, the total and the days from the plan,
     * from promotions and granted by support. The surface only shows it.
     *
     * @param params.vertical - Which vertical to read.
     * @param params.cookieHeader - Optional SSR cookie header.
     * @returns The trial summary of the vertical.
     *
     * @example
     * ```ts
     * const result = await publishApi.trialSummary({ vertical: 'accommodation', cookieHeader });
     * if (result.ok && result.data.status !== 'NONE') console.log(result.data.totalDays);
     * ```
     */
    trialSummary({
        vertical,
        cookieHeader
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<TrialSummaryResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/publish/trial-summary/${vertical}`,
            cookieHeader
        });
    },

    /**
     * Tells the admin the owner fixed what an open fix request asked (row 30,
     * HOS-1492). Idempotent: a second report answers the first instant. Does
     * not close the request.
     *
     * @param params.vertical - The listing's vertical.
     * @param params.id - The listing id.
     * @returns `{ ownerReportedFixedAt }`; a 409 `NO_OPEN_FIX_REQUEST` when no request is open.
     *
     * @example
     * ```ts
     * const result = await publishApi.reportFixed({ vertical: 'accommodation', id });
     * if (result.ok) console.log(result.data.ownerReportedFixedAt);
     * ```
     */
    reportFixed({
        vertical,
        id
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly id: string;
    }): Promise<ApiResult<ReportFixedResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PLURAL[vertical]}/${id}/fix-request/report-fixed`
        });
    },

    /**
     * Deletes one listing the caller owns by running PB12, in any publish
     * vertical (HOS-1477, AC:V6:25).
     *
     * Calls `POST /protected/{plural}/{id}/purge` on the three verticals. The
     * listing moves to `PURGED`: its content is erased and it never comes back
     * (`PURGED` is final). It is not a soft delete, so `deleted_at` stays NULL.
     *
     * ## Why there is no branch per vertical any more
     *
     * The owner's delete button IS the delete of the design (NUCLEO/08 §3,
     * `02-nucleo.md:1455-1459`): every other door that deleted or restored a
     * listing was retired (HOS-1477), so the three verticals share the same
     * PB12 route and only the plural segment changes.
     *
     * @param params.vertical - Which vertical the listing belongs to.
     * @param params.id - The listing id.
     * @returns The purge result (`{ purged: true }` on success).
     *
     * @example
     * ```ts
     * const result = await publishApi.purge({ vertical: 'venue', id });
     * if (result.ok) window.location.reload();
     * ```
     */
    purge({
        vertical,
        id
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly id: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PLURAL[vertical]}/${id}/purge`
        });
    },

    /**
     * Reads the live listing add-ons that will be left behind by PB12.
     *
     * @param params.vertical - Which listing vertical the listing belongs to.
     * @param params.id - The listing id.
     * @returns `{ lostAddons }`, in acquisition order, or an API error.
     *
     * @example
     * ```ts
     * const result = await publishApi.purgePreview({ vertical: 'accommodation', id });
     * if (result.ok) console.log(result.data.lostAddons);
     * ```
     */
    purgePreview({
        vertical,
        id
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly id: string;
    }): Promise<ApiResult<ListingPurgePreviewResponse>> {
        return apiClient.getProtected<ListingPurgePreviewResponse>({
            path: `${PROTECTED}/${LISTING_VERTICAL_PLURAL[vertical]}/${id}/purge-preview`
        });
    }
};

/** Protected API plural per listing vertical (HOS-1493, row 26 read). */
const LISTING_VERTICAL_PLURAL: Readonly<Record<PublishVerticalSlug, string>> = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
};

/**
 * Support edits of an owned listing (HOS-1493, row 26): the most recent
 * content edits made by support through administrative action 15.
 */
export const listingSupportEditsApi = {
    /**
     * Lists the latest support edits of one listing the caller owns.
     *
     * @param params.vertical - The listing's vertical.
     * @param params.listingId - The listing id.
     * @param params.cookieHeader - Optional SSR cookie header.
     * @returns `{ items: { occurredAt, parts }[] }`, most recent first.
     *
     * @example
     * ```ts
     * const result = await listingSupportEditsApi.list({ vertical: 'accommodation', listingId, cookieHeader });
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    list({
        vertical,
        listingId,
        cookieHeader
    }: {
        readonly vertical: PublishVerticalSlug;
        readonly listingId: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<ListingSupportEditsResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/${LISTING_VERTICAL_PLURAL[vertical]}/${listingId}/support-edits`,
            cookieHeader
        });
    }
};

/**
 * Protected accommodation edit API endpoints.
 * Wraps the protected accommodation GET/PATCH and public amenities/destinations
 * endpoints used by the web editor form.
 */
export const accommodationEditApi = {
    /**
     * Get a single accommodation by ID for editing.
     * Uses the protected endpoint which enforces ownership (ownerId === actor.id).
     *
     * @param params - Accommodation ID and optional SSR cookie header
     * @returns The accommodation record or null
     */
    getById({
        id,
        cookieHeader
    }: {
        readonly id: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<Record<string, unknown> | null>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${id}`,
            cookieHeader
        });
    },

    /**
     * Update an accommodation via PATCH.
     * Only sends the fields provided in `data` (partial update).
     *
     * @param params - Accommodation ID and partial update data
     * @returns The update result
     */
    update({
        id,
        data
    }: {
        readonly id: string;
        readonly data: Record<string, unknown>;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.patch({
            path: `${PROTECTED}/accommodations/${id}`,
            body: data
        });
    },

    /**
     * Publish an accommodation (DRAFT → ACTIVE).
     *
     * Publishing does NOT start a trial. Since card-first (HOS-171) the trial
     * is a MercadoPago preapproval created at checkout, so an owner without an
     * active subscription is rejected with `subscription_required` and sent to
     * the plans page — where the card is collected and the trial begins.
     *
     * Calls the dedicated `/publish` endpoint (HOS-110) instead of the
     * generic `update()` PATCH — publishing is the PB1 transition, and no
     * update input accepts `publicationStatus` (HOS-1641).
     * Only the owner or a user with ACCOMMODATION_UPDATE_ANY can call this.
     *
     * @param params.id - Accommodation ID to publish
     * @param params.unitIds - The units of a complex or hotel that go out (HOS-55): every other
     *   one stays unpublished. A common listing refuses it. After a 5xx or a network failure it
     *   may have been published: read the listing again
     * @returns The updated accommodation record, or an `ApiError` with
     *   `status: 403` and `message: 'subscription_required'` when the owner
     *   already consumed their one-per-life trial and has no active plan.
     *
     * @example
     * ```ts
     * const result = await accommodationEditApi.publish({ id: 'acc-uuid' });
     * if (result.ok) console.log('Accommodation is now live');
     * ```
     */
    publish({
        id,
        unitIds
    }: {
        readonly id: string;
        readonly unitIds?: readonly string[];
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${id}/publish`,
            // Publishing units recounts the plan under a lock: it gets more than the default 10s.
            ...(unitIds ? { body: { unitIds }, timeoutMs: 30_000 } : {})
        });
    },

    /**
     * Fetch all active amenities for the editor's checkbox group.
     * Uses the public amenities endpoint (no auth required).
     *
     * @returns Paginated list of amenity records
     */
    getAmenities(): Promise<
        ApiResult<import('./types').PaginatedResponse<Record<string, unknown>>>
    > {
        return apiClient.getList({
            path: `${BASE}/amenities`,
            params: { pageSize: 200 }
        });
    },

    /**
     * Fetch all destinations for the editor's destination select.
     * Uses the public destinations endpoint (no auth required).
     *
     * @returns Paginated list of destination records
     */
    getDestinations(): Promise<
        ApiResult<import('./types').PaginatedResponse<Record<string, unknown>>>
    > {
        return apiClient.getList({
            path: `${BASE}/destinations`,
            params: { pageSize: 200 }
        });
    }
};

// --- Accommodation FAQs (Protected — HOS-393) ---

/**
 * A single FAQ entry belonging to an accommodation, as returned by the
 * protected FAQ endpoints. Mirrors the display fields of
 * `AccommodationFaqSchema` (`@repo/schemas`) — audit/lifecycle fields are
 * intentionally omitted, the editor UI has no use for them.
 */
export interface AccommodationFaqItem {
    readonly id: string;
    readonly question: string;
    readonly answer: string;
    readonly category: string | null;
    readonly displayOrder: number | null;
    /**
     * Whether the FAQ appears on the accommodation's public page (accordion,
     * FAQ sections, and `FAQPage` JSON-LD). Enforced server-side (HOS-393) —
     * this flag is display-only here, the editor never filters by it.
     */
    readonly isVisibleOnListing: boolean;
    /**
     * Whether the AI chat assistant may use this FAQ to answer guest
     * questions. Enforced where the prompt is assembled (HOS-393). A FAQ
     * that is AI-usable but not `isVisibleOnListing` is NOT private — the
     * assistant will still say it to anyone who asks in chat.
     */
    readonly isUsableByAi: boolean;
}

/**
 * Protected accommodation FAQ API endpoints (HOS-393). Backs the accommodation
 * editor's FAQ section (`FaqSection.client.tsx`).
 *
 * FAQ mutations do NOT go through `accommodationEditApi.update`'s PATCH diff —
 * each call here persists immediately against its own endpoint, so the FAQ
 * section never enters the parent editor's dirty-tracking / unsaved-changes
 * guard (AC-2, HOS-393).
 */
export const accommodationFaqApi = {
    /**
     * List all FAQs for an accommodation.
     *
     * @param params - Accommodation ID and optional SSR cookie header.
     * @returns The accommodation's FAQs.
     *
     * @example
     * ```ts
     * const result = await accommodationFaqApi.list({ accommodationId: 'acc-uuid' });
     * if (result.ok) console.log(result.data.faqs);
     * ```
     */
    list({
        accommodationId,
        cookieHeader
    }: {
        readonly accommodationId: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly faqs: readonly AccommodationFaqItem[] }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${accommodationId}/faqs`,
            cookieHeader
        });
    },

    /**
     * Add a new FAQ to an accommodation.
     *
     * @param params - Accommodation ID and the new FAQ's fields.
     * @returns The newly created FAQ.
     *
     * @example
     * ```ts
     * const result = await accommodationFaqApi.add({
     *   accommodationId: 'acc-uuid',
     *   question: '¿Hay estacionamiento?',
     *   answer: 'Sí, gratuito para huéspedes.'
     * });
     * ```
     */
    add({
        accommodationId,
        question,
        answer,
        category,
        isVisibleOnListing,
        isUsableByAi
    }: {
        readonly accommodationId: string;
        readonly question: string;
        readonly answer: string;
        readonly category?: string;
        /** Defaults to `true` server-side when omitted (HOS-393). */
        readonly isVisibleOnListing?: boolean;
        /** Defaults to `true` server-side when omitted (HOS-393). */
        readonly isUsableByAi?: boolean;
    }): Promise<ApiResult<{ readonly faq: AccommodationFaqItem }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${accommodationId}/faqs`,
            body: { question, answer, category, isVisibleOnListing, isUsableByAi }
        });
    },

    /**
     * Update an existing FAQ.
     *
     * Uses PUT — the backend route for accommodation FAQ edits is
     * `PUT /{id}/faqs/{faqId}` (not PATCH), even though the body is a partial
     * update (`FaqUpdatePayloadSchema`).
     *
     * @param params - Accommodation ID, FAQ ID, and the fields to update.
     * @returns The updated FAQ.
     *
     * @example
     * ```ts
     * const result = await accommodationFaqApi.update({
     *   accommodationId: 'acc-uuid',
     *   faqId: 'faq-uuid',
     *   question: '¿Hay estacionamiento cubierto?'
     * });
     * ```
     */
    update({
        accommodationId,
        faqId,
        question,
        answer,
        category,
        isVisibleOnListing,
        isUsableByAi
    }: {
        readonly accommodationId: string;
        readonly faqId: string;
        readonly question?: string;
        readonly answer?: string;
        readonly category?: string;
        readonly isVisibleOnListing?: boolean;
        readonly isUsableByAi?: boolean;
    }): Promise<ApiResult<{ readonly faq: AccommodationFaqItem }>> {
        return apiClient.put({
            path: `${PROTECTED}/accommodations/${accommodationId}/faqs/${faqId}`,
            body: { question, answer, category, isVisibleOnListing, isUsableByAi }
        });
    },

    /**
     * Delete a FAQ from an accommodation.
     *
     * @param params - Accommodation ID and FAQ ID to delete.
     * @returns Whether the deletion succeeded.
     *
     * @example
     * ```ts
     * const result = await accommodationFaqApi.remove({ accommodationId: 'acc-uuid', faqId: 'faq-uuid' });
     * ```
     */
    remove({
        accommodationId,
        faqId
    }: {
        readonly accommodationId: string;
        readonly faqId: string;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({
            path: `${PROTECTED}/accommodations/${accommodationId}/faqs/${faqId}`
        });
    },

    /**
     * Reorder the FAQs of an accommodation.
     *
     * @param params - Accommodation ID and the desired display order, as an
     *   explicit `{ faqId, displayOrder }[]` array.
     * @returns Whether the reorder succeeded.
     *
     * @example
     * ```ts
     * const result = await accommodationFaqApi.reorder({
     *   accommodationId: 'acc-uuid',
     *   order: [{ faqId: 'faq-1', displayOrder: 0 }, { faqId: 'faq-2', displayOrder: 1 }]
     * });
     * ```
     */
    reorder({
        accommodationId,
        order
    }: {
        readonly accommodationId: string;
        readonly order: ReadonlyArray<{ readonly faqId: string; readonly displayOrder: number }>;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.put({
            path: `${PROTECTED}/accommodations/${accommodationId}/faqs/reorder`,
            body: { order }
        });
    }
};

// --- Post edit (Protected — HOS-374 Phase 2 2C-1) ---

/**
 * Protected post edit API endpoints. Backs the editor's own-content dashboard
 * (`/mi-cuenta/publicaciones`) and the editor form
 * (`/mi-cuenta/publicaciones/[id]/editar`) — HOS-374 §5.2.2.
 *
 * Every endpoint here is author-scoped SERVER-side: authorship comes from the
 * session, never from a parameter this client could widen.
 */
export const postEditApi = {
    /**
     * Load one of the caller's own posts, in whatever moderation and lifecycle
     * state it is in.
     *
     * This goes to the PROTECTED route rather than `GET /public/posts/:id`,
     * which would technically answer (an author may read their own pending
     * post). That route carries `cacheTTL: 300`, so a response shaped by WHO
     * asked would be cached and then served to whoever asked next — an
     * author's unpublished draft handed to an anonymous visitor.
     *
     * @param params - Post ID plus the SSR cookie header.
     * @returns The post, or a 403/404 error when the caller is not its author.
     */
    getById({
        id,
        cookieHeader
    }: {
        readonly id: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.getProtected({ path: `${PROTECTED}/posts/${id}`, cookieHeader });
    },

    /**
     * Publish or unpublish one of the caller's own posts.
     *
     * Moves `visibility` ONLY — the moderation verdict is left intact, so
     * unpublish → edit → republish never re-enters the review queue
     * (HOS-374 §7.6.1). Requires `POST_PUBLISH_OWN` plus authorship (or the
     * broad `POST_PUBLISH_TOGGLE`); a plain editor gets a 403.
     *
     * Do NOT reach for `update({ data: { isPublished } })` instead: that field
     * name lies. `httpToDomainPostUpdate` maps it to the `publishedAt`
     * TIMESTAMP, which no read path consults — it publishes nothing.
     *
     * @param params - Post ID and the target visibility.
     * @returns The updated post.
     */
    setPublishState({
        id,
        visibility
    }: {
        readonly id: string;
        readonly visibility: 'PUBLIC' | 'PRIVATE';
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/posts/${id}/publish-state`,
            body: { visibility }
        });
    },

    /**
     * Approve one of the caller's own posts (HOS-1037): the trusted editor's
     * self-approve action.
     *
     * Moves `moderationState` ONLY — `visibility` is left intact. Requires
     * `POST_PUBLISH_OWN` plus authorship; a plain editor gets a 403, and a
     * post authored by someone else answers 404 (never 403 — see
     * `apps/api/docs/error-contract.md`).
     *
     * @param params - Post ID.
     * @returns The updated post.
     */
    moderate({ id }: { readonly id: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/posts/${id}/moderate`,
            body: { moderationState: 'APPROVED' }
        });
    },
    /**
     * List the authenticated user's own posts, in every moderation and
     * lifecycle state — including drafts, pending-review, and rejected
     * content the public site never shows.
     *
     * Authorship is forced server-side from the session; `authorId` is NOT an
     * accepted query parameter (the endpoint rejects it with a 400).
     *
     * @param params - Pagination, optional moderation/lifecycle filters, sort,
     *   and optional SSR cookie header (see {@link protectedConversationsApi.list}).
     * @returns Paginated list of the caller's own posts.
     *
     * @example
     * ```ts
     * const result = await postEditApi.listOwn({ cookieHeader, moderationState: 'PENDING' });
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    listOwn({
        cookieHeader,
        page,
        pageSize,
        moderationState,
        lifecycleState,
        sortBy,
        sortOrder
    }: {
        readonly cookieHeader?: string;
        readonly page?: number;
        readonly pageSize?: number;
        readonly moderationState?: 'PENDING' | 'APPROVED' | 'REJECTED';
        readonly lifecycleState?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
        readonly sortBy?: string;
        readonly sortOrder?: 'asc' | 'desc';
    } = {}): Promise<ApiResult<PaginatedResponse<Record<string, unknown>>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/posts`,
            params: { page, pageSize, moderationState, lifecycleState, sortBy, sortOrder },
            cookieHeader
        });
    },

    /**
     * Create a new post authored by the caller (HOS-374 §5.2.2 create page).
     *
     * `POST /api/v1/protected/posts`. Authorship (`authorId`) is forced
     * server-side from the authenticated actor by `httpToDomainPostCreate`
     * (HOS-374 D-2) — never sent from here, and the HTTP schema does not even
     * accept it. The created post starts `isPublished: false`; publication is
     * a moderation-gate decision, not the author's, at create time.
     *
     * @param params - The create payload, a `.pick()` subset of
     *   `PostCreateHttpSchema` (see `PostCreateForm.client.tsx`).
     * @returns The created post record.
     */
    create({
        data
    }: {
        readonly data: Record<string, unknown>;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({ path: `${PROTECTED}/posts`, body: data });
    },

    /**
     * Update one of the caller's own posts via PATCH (partial update). Only
     * sends the fields provided in `data`.
     *
     * Not called by the read-only listing (HOS-374 Phase 2 2C-1) — wired
     * ahead of time for the editor form the next slice builds.
     *
     * @param params - Post ID and partial update data
     * @returns The updated post record
     */
    update({
        id,
        data
    }: {
        readonly id: string;
        readonly data: Record<string, unknown>;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.patch({ path: `${PROTECTED}/posts/${id}`, body: data });
    },

    /**
     * Soft-delete one of the caller's own posts.
     *
     * Not called by the read-only listing (HOS-374 Phase 2 2C-1) — wired
     * ahead of time for the editor form the next slice builds.
     *
     * @param params - Post ID to delete
     * @returns The delete result
     */
    softDelete({ id }: { readonly id: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.delete({ path: `${PROTECTED}/posts/${id}` });
    }
};

// --- Event edit (Protected — HOS-374 Phase 2 2C-1 / 2C-3) ---

/**
 * Protected event edit API endpoints. Mirrors {@link postEditApi} method for
 * method — see its JSDoc for the shared rationale (authorship forced
 * server-side, protected `getById` rather than the cacheable public one).
 */
export const eventEditApi = {
    /**
     * Load one of the caller's own events, in whatever moderation and lifecycle
     * state it is in.
     *
     * Goes to the PROTECTED route for the same reason as
     * {@link postEditApi.getById}: the public one carries `cacheTTL: 300`, so a
     * response shaped by WHO asked would be cached and served to the next
     * anonymous visitor.
     *
     * @param params - Event ID plus the SSR cookie header.
     * @returns The event, or a 403/404 error when the caller is not its author.
     */
    getById({
        id,
        cookieHeader
    }: {
        readonly id: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.getProtected({ path: `${PROTECTED}/events/${id}`, cookieHeader });
    },

    /**
     * Publish or unpublish one of the caller's own events.
     *
     * Moves `visibility` ONLY — the moderation verdict survives, so
     * unpublish → edit → republish never re-enters the review queue
     * (HOS-374 §7.6.1). Requires `EVENT_PUBLISH_OWN` plus authorship (or the
     * broad `EVENT_PUBLISH_TOGGLE`).
     *
     * @param params - Event ID and the target visibility.
     * @returns The updated event.
     */
    setPublishState({
        id,
        visibility
    }: {
        readonly id: string;
        readonly visibility: 'PUBLIC' | 'PRIVATE';
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/events/${id}/publish-state`,
            body: { visibility }
        });
    },

    /**
     * Approve one of the caller's own events (HOS-1037): the trusted editor's
     * self-approve action.
     *
     * Moves `moderationState` ONLY — `visibility` is left intact. Requires
     * `EVENT_PUBLISH_OWN` plus authorship; a plain editor gets a 403, and an
     * event authored by someone else answers 404 (never 403 — see
     * `apps/api/docs/error-contract.md`).
     *
     * @param params - Event ID.
     * @returns The updated event.
     */
    moderate({ id }: { readonly id: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/events/${id}/moderate`,
            body: { moderationState: 'APPROVED' }
        });
    },

    /**
     * List the authenticated user's own events, in every moderation and
     * lifecycle state — including drafts, pending-review, and rejected
     * content the public site never shows.
     *
     * Authorship is forced server-side from the session; `authorId` is NOT an
     * accepted query parameter (the endpoint rejects it with a 400).
     *
     * @param params - Pagination, optional moderation/lifecycle filters, sort,
     *   and optional SSR cookie header (see {@link protectedConversationsApi.list}).
     * @returns Paginated list of the caller's own events.
     *
     * @example
     * ```ts
     * const result = await eventEditApi.listOwn({ cookieHeader, lifecycleState: 'DRAFT' });
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    listOwn({
        cookieHeader,
        page,
        pageSize,
        moderationState,
        lifecycleState,
        sortBy,
        sortOrder
    }: {
        readonly cookieHeader?: string;
        readonly page?: number;
        readonly pageSize?: number;
        readonly moderationState?: 'PENDING' | 'APPROVED' | 'REJECTED';
        readonly lifecycleState?: 'DRAFT' | 'ACTIVE' | 'ARCHIVED';
        readonly sortBy?: string;
        readonly sortOrder?: 'asc' | 'desc';
    } = {}): Promise<ApiResult<PaginatedResponse<Record<string, unknown>>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/events`,
            params: { page, pageSize, moderationState, lifecycleState, sortBy, sortOrder },
            cookieHeader
        });
    },

    /**
     * Create a new event authored by the caller (HOS-374 §5.2.2 create page).
     *
     * `POST /api/v1/protected/events`. Authorship (`authorId`) is forced
     * server-side from the authenticated actor by `httpToDomainEventCreate`
     * (HOS-374 D-2) — never sent from here, and the HTTP schema does not even
     * accept it. The created event goes through the normal moderation queue.
     *
     * @param params - The create payload, a `.pick()` subset of
     *   `EventCreateHttpSchema` (see `EventCreateForm.client.tsx`).
     * @returns The created event record.
     */
    create({
        data
    }: {
        readonly data: Record<string, unknown>;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({ path: `${PROTECTED}/events`, body: data });
    },

    /**
     * Update one of the caller's own events via PATCH (partial update). Only
     * sends the fields provided in `data`.
     *
     * Not called by the read-only listing (HOS-374 Phase 2 2C-1) — wired
     * ahead of time for the editor form the next slice builds.
     *
     * @param params - Event ID and partial update data
     * @returns The updated event record
     */
    update({
        id,
        data
    }: {
        readonly id: string;
        readonly data: Record<string, unknown>;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.patch({ path: `${PROTECTED}/events/${id}`, body: data });
    },

    /**
     * Soft-delete one of the caller's own events.
     *
     * Not called by the read-only listing (HOS-374 Phase 2 2C-1) — wired
     * ahead of time for the editor form the next slice builds.
     *
     * @param params - Event ID to delete
     * @returns The delete result
     */
    softDelete({ id }: { readonly id: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.delete({ path: `${PROTECTED}/events/${id}` });
    }
};

// --- Event Organizers (Protected) ---

/**
 * Protected event organizer API endpoints.
 *
 * Just `create` today — needed so `EventCreateForm.client.tsx` (HOS-374
 * §5.2.2) can let an editor whose organizer is not in the public catalog
 * create one inline, since `EventCreateHttpSchema.organizerId` is a required
 * UUID with no other way to satisfy it from `/mi-cuenta`.
 *
 * Gated server-side on `EVENT_ORGANIZER_CREATE` — deliberately narrower than
 * the admin `EVENT_ORGANIZER_MANAGE`/`_VIEW`/`_UPDATE`/`_DELETE` set (see
 * `packages/seed/src/required/rolePermissions.seed.ts`'s EDITOR block): an
 * editor can create an organizer but not list/edit/delete one through this
 * surface.
 */
export const eventOrganizerApi = {
    /**
     * Create a new event organizer authored by the caller.
     *
     * `POST /api/v1/protected/event-organizers`. Only `name` is genuinely
     * required by `EventOrganizerCreateHttpSchema` — every other field
     * (description, logo, contact, social links) is optional, which is why
     * the inline create form only collects a name.
     *
     * @param params - The create payload, a `.pick()` subset of
     *   `EventOrganizerCreateHttpSchema` (see `EventCreateForm.client.tsx`).
     * @returns The created event organizer record.
     */
    create({
        data
    }: {
        readonly data: Record<string, unknown>;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({ path: `${PROTECTED}/event-organizers`, body: data });
    }
};

// --- Comments (Protected — SPEC-165) ---

/**
 * Comment entity returned by the protected create endpoint.
 * This is the full comment schema (includes moderation state, author object, etc.).
 * Only a subset is used by the web frontend.
 */
export interface CommentProtectedItem {
    readonly id: string;
    readonly content: string;
    readonly createdAt: string;
    readonly author: {
        readonly id: string;
        readonly displayName: string | null;
    } | null;
}

/**
 * Protected comment API endpoints (require an authenticated session).
 */
export const protectedCommentsApi = {
    /**
     * Post a new comment on a post or event.
     *
     * Maps to:
     *   POST /api/v1/protected/posts/:postId/comments   (entityType === 'POST')
     *   POST /api/v1/protected/events/:eventId/comments (entityType === 'EVENT')
     *
     * Rate-limited to 5 requests/minute per user. Returns 429 with a
     * `Retry-After` header when the limit is exceeded.
     *
     * @param params - Entity type, entity ID, and comment content
     * @returns The created comment record
     *
     * @example
     * ```ts
     * const result = await protectedCommentsApi.create({
     *   entityType: 'POST',
     *   entityId: post.id,
     *   content: 'Great article!'
     * });
     * if (result.ok) console.log(result.data.id);
     * ```
     */
    create({
        entityType,
        entityId,
        content
    }: {
        readonly entityType: 'POST' | 'EVENT';
        readonly entityId: string;
        readonly content: string;
    }): Promise<ApiResult<CommentProtectedItem>> {
        const segment = entityType === 'EVENT' ? 'events' : 'posts';
        return apiClient.postProtected({
            path: `${PROTECTED}/${segment}/${entityId}/comments`,
            body: { content }
        });
    },

    /**
     * Soft-delete a comment owned by the authenticated user.
     *
     * Maps to: DELETE /api/v1/protected/comments/:commentId
     *
     * Only the comment author can delete their own comment.
     * Returns 204/200 on success, 403 if not the owner.
     *
     * @param params - Comment ID to delete
     * @returns Whether the deletion succeeded
     *
     * @example
     * ```ts
     * const result = await protectedCommentsApi.deleteOwn({ commentId: 'comment-uuid' });
     * if (result.ok) console.log('Deleted');
     * ```
     */
    deleteOwn({
        commentId
    }: {
        readonly commentId: string;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({ path: `${PROTECTED}/comments/${commentId}` });
    }
};

// --- User Bookmark Collections (Protected) ---

/** Usage counters for bookmark collections returned by the list endpoint */
export interface BookmarkCollectionUsage {
    readonly current: number;
    readonly max: number;
}

/** Single bookmark collection item */
export interface BookmarkCollectionItem {
    readonly id: string;
    readonly name: string;
    readonly description: string | null;
    readonly color: string | null;
    readonly icon: string | null;
    readonly bookmarkCount: number;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/**
 * Input for creating a new bookmark collection.
 *
 * `description`/`color`/`icon` accept `null` (in addition to a value or
 * omission) so a caller can explicitly send "no description"/"no
 * color"/"no icon" — the domain schema
 * (`UserBookmarkCollectionSchema.description`/`.color`/`.icon`) is
 * `.nullable().optional()`, so `null` is a real, API-accepted value,
 * distinct from omitting the key.
 */
export interface CreateBookmarkCollectionInput {
    readonly name: string;
    readonly description?: string | null;
    readonly color?: string | null;
    readonly icon?: string | null;
}

/**
 * Input for updating an existing bookmark collection.
 *
 * `description`/`color`/`icon` accept `null` to explicitly CLEAR a
 * previously-set value on a PATCH — sending `undefined` (or omitting the
 * key) leaves the existing value untouched instead (HOS-190 slice 3:
 * "Sin color"/"Sin ícono" in the edit modal used to send `undefined`,
 * which never cleared the field; `description` had the identical bug and
 * was fixed alongside it).
 */
export interface UpdateBookmarkCollectionInput {
    readonly name?: string;
    readonly description?: string | null;
    readonly color?: string | null;
    readonly icon?: string | null;
}

/** Response shape from the user-bookmark-collections list endpoint */
export interface BookmarkCollectionListResponse {
    readonly items: readonly BookmarkCollectionItem[];
    readonly total: number;
    readonly page: number;
    readonly pageSize: number;
    readonly usage: BookmarkCollectionUsage;
}

/** Entity type filter allowed when fetching bookmarks inside a collection */
type CollectionBookmarkEntityType =
    | 'ACCOMMODATION'
    | 'DESTINATION'
    | 'ATTRACTION'
    | 'EVENT'
    | 'POST'
    | 'VENUE'
    | 'EXPERIENCE';

/** Single bookmark row returned inside a collection detail response */
export interface CollectionBookmarkRow {
    readonly id: string;
    readonly entityId: string;
    readonly entityType: CollectionBookmarkEntityType;
    readonly name: string | null;
    readonly description: string | null;
    readonly createdAt: string;
    /** Server-enriched display fields resolved from the referenced entity. */
    readonly entityName?: string | null;
    readonly entitySlug?: string | null;
    readonly entityImage?: string | null;
}

/**
 * Response shape from the user-bookmark-collections/:id endpoint.
 *
 * The server inlines the collection fields at the top level (no `collection`
 * wrapper) and the bookmarks are paginated using the standard `{ data, pagination }`
 * envelope from `PaginationResultSchema`. Mirrors `UserBookmarkCollectionDetailResponseSchema`.
 */
export interface BookmarkCollectionDetailResponse extends BookmarkCollectionItem {
    readonly bookmarks?: {
        readonly data: readonly CollectionBookmarkRow[];
        readonly pagination: {
            readonly page: number;
            readonly pageSize: number;
            readonly total: number;
            readonly totalPages: number;
            readonly hasNextPage: boolean;
            readonly hasPreviousPage: boolean;
        };
    };
}

/** Protected user bookmark collections API endpoints */
export const userBookmarkCollectionsApi = {
    /**
     * Get a single bookmark collection by ID with its paginated bookmarks.
     *
     * @param params - Collection ID, optional bookmarks pagination and entity type filter
     * @returns The collection metadata and a paginated list of bookmark rows
     *
     * @example
     * ```ts
     * const result = await userBookmarkCollectionsApi.getById({
     *   id: 'col-uuid',
     *   bookmarksPage: 1,
     *   bookmarksPageSize: 12
     * });
     * if (result.ok) {
     *   const { collection, bookmarks } = result.data;
     *   console.log(collection.name, bookmarks.total);
     * }
     * ```
     */
    getById({
        id,
        bookmarksPage,
        bookmarksPageSize,
        entityType,
        cookieHeader
    }: {
        readonly id: string;
        readonly bookmarksPage?: number;
        readonly bookmarksPageSize?: number;
        readonly entityType?: CollectionBookmarkEntityType;
        /**
         * SSR-only: raw `Cookie` header forwarded to the API so the request
         * carries the user's session. Browser callers should omit this.
         */
        readonly cookieHeader?: string;
    }): Promise<ApiResult<BookmarkCollectionDetailResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/user-bookmark-collections/${id}`,
            params: {
                bookmarksPage,
                bookmarksPageSize,
                entityType
            } as Record<string, unknown>,
            cookieHeader
        });
    },

    /**
     * List the authenticated user's bookmark collections.
     * Includes a `usage` field with `{ current, max }` indicating how many
     * collections the user has and the plan-level maximum allowed.
     *
     * @param params - Optional pagination and bookmark count inclusion
     * @returns Paginated list of collections with usage counters
     *
     * @example
     * ```ts
     * const result = await userBookmarkCollectionsApi.list({ page: 1, pageSize: 20 });
     * if (result.ok) {
     *   const { usage } = result.data;
     *   console.log(`${usage.current} / ${usage.max} collections used`);
     * }
     * ```
     */
    list(params?: {
        readonly page?: number;
        readonly pageSize?: number;
        readonly includeBookmarkCount?: boolean;
    }): Promise<ApiResult<BookmarkCollectionListResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/user-bookmark-collections`,
            params: params as Record<string, unknown> | undefined
        });
    },

    /**
     * Create a new bookmark collection for the authenticated user.
     *
     * @param input - Collection fields: name (required), plus optional description, color, icon
     * @returns The newly created collection
     *
     * @example
     * ```ts
     * const result = await userBookmarkCollectionsApi.create({ name: 'Mi lista' });
     * if (result.ok) console.log(result.data.id);
     * ```
     */
    create(input: CreateBookmarkCollectionInput): Promise<ApiResult<BookmarkCollectionItem>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/user-bookmark-collections`,
            body: input
        });
    },

    /**
     * Update an existing bookmark collection.
     * Only the collection owner can call this endpoint.
     *
     * @param params - Collection ID and the fields to update (all optional)
     * @returns The updated collection
     *
     * @example
     * ```ts
     * const result = await userBookmarkCollectionsApi.update({
     *   id: 'col-uuid',
     *   input: { name: 'Nuevo nombre' }
     * });
     * if (result.ok) console.log(result.data.name);
     * ```
     */
    update({
        id,
        input
    }: {
        readonly id: string;
        readonly input: UpdateBookmarkCollectionInput;
    }): Promise<ApiResult<BookmarkCollectionItem>> {
        return apiClient.patch({
            path: `${PROTECTED}/user-bookmark-collections/${id}`,
            body: input
        });
    },

    /**
     * Assign a bookmark to a collection.
     * Corresponds to POST /api/v1/protected/user-bookmark-collections/:collectionId/bookmarks/:bookmarkId
     *
     * @param params - Collection ID and bookmark ID to assign
     * @returns The updated bookmark record wrapped in a `data` key
     *
     * @example
     * ```ts
     * const result = await userBookmarkCollectionsApi.addBookmark({
     *   collectionId: 'col-uuid',
     *   bookmarkId: 'bk-uuid'
     * });
     * if (result.ok) console.log(result.data.data.id);
     * ```
     */
    addBookmark({
        collectionId,
        bookmarkId
    }: {
        readonly collectionId: string;
        readonly bookmarkId: string;
    }): Promise<ApiResult<{ readonly data: UserBookmark }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/user-bookmark-collections/${collectionId}/bookmarks/${bookmarkId}`
        });
    },

    /**
     * Remove a bookmark from a collection.
     * Corresponds to DELETE /api/v1/protected/user-bookmark-collections/:collectionId/bookmarks/:bookmarkId
     *
     * @param params - Collection ID and bookmark ID to remove
     * @returns Whether the removal succeeded
     *
     * @example
     * ```ts
     * const result = await userBookmarkCollectionsApi.removeBookmark({
     *   collectionId: 'col-uuid',
     *   bookmarkId: 'bk-uuid'
     * });
     * if (result.ok) console.log(result.data.success);
     * ```
     */
    removeBookmark({
        collectionId,
        bookmarkId
    }: {
        readonly collectionId: string;
        readonly bookmarkId: string;
    }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({
            path: `${PROTECTED}/user-bookmark-collections/${collectionId}/bookmarks/${bookmarkId}`
        });
    },

    /**
     * Delete a bookmark collection by ID.
     * Only the collection owner can call this endpoint.
     *
     * @param params - Collection ID to delete
     * @returns Whether the deletion succeeded
     *
     * @example
     * ```ts
     * const result = await userBookmarkCollectionsApi.delete({ id: 'col-uuid' });
     * if (result.ok) console.log(result.data.success);
     * ```
     */
    delete({ id }: { readonly id: string }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({
            path: `${PROTECTED}/user-bookmark-collections/${id}`
        });
    }
};

// --- Owner Promotions (Protected — SPEC-205) ---

/** Lifecycle state filter for owner promotion list queries */
type OwnerPromotionLifecycleState = 'ACTIVE' | 'DRAFT' | 'ARCHIVED';

/**
 * Protected owner-promotions API endpoints.
 * All operations are scoped to the authenticated owner (server enforces ownerId === actor.id).
 */
export const ownerPromotionApi = {
    /**
     * List the authenticated owner's promotions with optional filters.
     *
     * @param params - Optional lifecycle state filter and pagination
     * @returns Paginated list of the owner's promotions
     *
     * @example
     * ```ts
     * const result = await ownerPromotionApi.list({ lifecycleState: 'ACTIVE', pageSize: 20 });
     * if (result.ok) console.log(result.data.items);
     * ```
     */
    list(params?: {
        readonly lifecycleState?: OwnerPromotionLifecycleState;
        readonly page?: number;
        readonly pageSize?: number;
        readonly sortBy?: string;
        readonly sortOrder?: 'asc' | 'desc';
    }): Promise<ApiResult<PaginatedResponse<Record<string, unknown>>>> {
        return apiClient.getListProtected({
            path: `${PROTECTED}/owner-promotions`,
            params
        });
    },

    /**
     * Get a single owner promotion by ID.
     * Returns non-ok if not found (404) or not owned by the actor (403).
     *
     * @param params - Promotion ID
     * @returns The promotion record or an error result
     *
     * @example
     * ```ts
     * const result = await ownerPromotionApi.getById({ id: 'promo-uuid' });
     * if (result.ok) console.log(result.data.title);
     * ```
     */
    getById({ id }: { readonly id: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.getProtected({ path: `${PROTECTED}/owner-promotions/${id}` });
    },

    /**
     * Create a new owner promotion.
     *
     * @param params - Promotion creation payload
     * @returns The newly created promotion record
     *
     * @example
     * ```ts
     * const result = await ownerPromotionApi.create({
     *   body: { title: 'Summer deal', discountType: 'percentage', discountValue: 10, validFrom: '2026-07-01' }
     * });
     * if (result.ok) console.log(result.data.id);
     * ```
     */
    create({
        body
    }: {
        readonly body: import('./types').OwnerPromotionCreateInput;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/owner-promotions`,
            body
        });
    },

    /**
     * Update an existing owner promotion (full replacement via PUT).
     * Only updates the fields provided in `body`; the server ignores absent fields.
     *
     * @param params - Promotion ID and partial update payload
     * @returns The updated promotion record
     *
     * @example
     * ```ts
     * const result = await ownerPromotionApi.update({ id: 'promo-uuid', body: { title: 'New title' } });
     * if (result.ok) console.log(result.data.updatedAt);
     * ```
     */
    update({
        id,
        body
    }: {
        readonly id: string;
        readonly body: import('./types').OwnerPromotionUpdateInput;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.put({
            path: `${PROTECTED}/owner-promotions/${id}`,
            body
        });
    },

    /**
     * Pause an owner promotion: a PATCH whose body is ONLY a non-ACTIVE
     * `lifecycleState`, which the API accepts without `create_promotions`
     * (owner decision 18, Mi cuenta UI epic).
     *
     * @param params - Promotion ID to pause
     * @returns The updated promotion record
     */
    pause({ id }: { readonly id: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.patch({
            path: `${PROTECTED}/owner-promotions/${id}`,
            body: { lifecycleState: 'INACTIVE' }
        });
    },

    /**
     * Publish a draft or resume a paused promotion (needs `create_promotions`).
     *
     * @param params - Promotion ID
     * @returns The updated promotion or an error result
     */
    activate({ id }: { readonly id: string }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.patch({
            path: `${PROTECTED}/owner-promotions/${id}`,
            body: { lifecycleState: 'ACTIVE' }
        });
    },

    /**
     * Soft-delete an owner promotion.
     *
     * @param params - Promotion ID to delete
     * @returns Whether the deletion succeeded
     *
     * @example
     * ```ts
     * const result = await ownerPromotionApi.remove({ id: 'promo-uuid' });
     * if (result.ok) console.log('Promotion deleted');
     * ```
     */
    remove({ id }: { readonly id: string }): Promise<ApiResult<{ readonly success: boolean }>> {
        return apiClient.delete({ path: `${PROTECTED}/owner-promotions/${id}` });
    }
};

export { experiencePromotionsApi, venuePromotionsApi } from './listing-promotions-api';

// --- Accommodation Import from URL (Protected) ---

/**
 * Narrows an import-from-URL response to the async `202` dispatch shape
 * (HOS-50 / SPEC-277 R3 T-013).
 *
 * The endpoint is a single route with a dual response shape: `fetch`'s
 * `response.ok` is `true` for both `200` and `202`, so `apiClient` cannot
 * distinguish them by status alone — callers narrow structurally instead.
 * `runId` only ever appears on the async start response, never on the
 * synchronous {@link AccommodationImportResponse}.
 *
 * @param data - The `data` field of a successful `importFromUrl` result.
 * @returns `true` when `data` is the async run-handle shape.
 *
 * @example
 * ```ts
 * const result = await accommodationsImportApi.importFromUrl(body);
 * if (result.ok && isAsyncImportStart(result.data)) {
 *   // 202 — start polling GET .../import-from-url/status with result.data.
 * }
 * ```
 */
export function isAsyncImportStart(
    data: AccommodationImportResponse | AccommodationImportAsyncStartResponse
): data is AccommodationImportAsyncStartResponse {
    return 'runId' in data;
}

/** Protected accommodation import-from-URL API endpoint (SPEC-222 / HOS-50). */
export const accommodationsImportApi = {
    /** Read the API's importer entitlement/new-user decision for the create flow. */
    getAccess(): Promise<ApiResult<AccommodationImportAccessResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/import-from-url/access`
        });
    },
    /**
     * Import accommodation data from an external listing URL.
     *
     * The server extracts a per-field draft (with confidence + source) for the
     * host to review before saving. Nothing is persisted. Reviews/ratings are
     * never returned.
     *
     * **HOS-50 / SPEC-277 R3**: for slow/blocked sources (Airbnb, or Booking on
     * its Apify-fallback branch), the server may respond `202` with a run
     * handle instead of resolving inline. Callers MUST check
     * {@link isAsyncImportStart} on `result.data` before treating it as the
     * finalized draft — `fetch`'s `response.ok` is `true` for both `200` and
     * `202`, so `result.ok` alone does not distinguish them.
     *
     * @param body - The listing URL, optional locale, and the legal confirmation
     *   (must be `true` — the host confirms they have the right to import).
     * @returns Either the finalized import response, or (for async sources) a
     *   run handle to poll via the status route, or an API error.
     *
     * @example
     * ```ts
     * const result = await accommodationsImportApi.importFromUrl({
     *   url: 'https://www.airbnb.com.ar/rooms/123',
     *   locale: 'es',
     *   legalConfirmed: true
     * });
     * if (result.ok && !isAsyncImportStart(result.data)) prefillForm(result.data.draft);
     * ```
     */
    importFromUrl(body: {
        readonly url: string;
        readonly locale?: string;
        readonly legalConfirmed: true;
    }): Promise<ApiResult<AccommodationImportResponse | AccommodationImportAsyncStartResponse>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/import-from-url`,
            body
        });
    },

    /**
     * Poll the status of an async accommodation import run started by the
     * `202` branch of {@link accommodationsImportApi.importFromUrl}.
     *
     * The pipeline is stateless server-side — the client echoes back the exact
     * run handle (`runId`, `datasetId`, `source`, `startedAt`, `url`) it
     * received on the `202` response on every poll (HOS-50 / SPEC-277 R3).
     *
     * @param query - The run handle to echo back to the status endpoint.
     * @returns `{ settled: false }` while the run is still in flight, or
     *   `{ settled: true, draft }` / `{ settled: true, failureCode }` once
     *   the run reaches a terminal state, or an API error.
     *
     * @example
     * ```ts
     * const result = await accommodationsImportApi.getStatus(runHandle);
     * if (result.ok && result.data.settled) {
     *   // handle result.data.draft / result.data.failureCode
     * }
     * ```
     */
    getStatus(
        query: AccommodationImportStatusQuery
    ): Promise<ApiResult<AccommodationImportStatusResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/import-from-url/status`,
            params: {
                runId: query.runId,
                datasetId: query.datasetId,
                source: query.source,
                startedAt: query.startedAt,
                url: query.url
            }
        });
    }
};

// --- Accommodation Media (Protected — SPEC-204) ---

/**
 * Row shape returned by the accommodation_media relational endpoints.
 * The `id` is the DB UUID needed for removeMedia / setFeaturedMedia.
 */
export interface AccommodationMediaRow {
    readonly id: string;
    readonly url: string;
    readonly publicId?: string;
    readonly caption?: string;
    readonly description?: string;
    readonly alt?: string;
    /** Photo credit (H-125). `null` when the row has none. */
    readonly attribution?: MediaAttribution | null;
    readonly isFeatured: boolean;
    readonly isCoverProposal?: boolean;
    readonly sortOrder: number;
    readonly state: 'visible' | 'archived';
    readonly moderationState: string;
    readonly rejectionReason?: string | null;
}

/**
 * Granular per-operation protected endpoints for accommodation photo management.
 *
 * These endpoints replace the old JSONB-embedded media approach (SPEC-204).
 * Each operation persists immediately to the `accommodation_media` relational
 * table — the parent PATCH no longer carries photo data.
 *
 * @example
 * ```ts
 * const list = await accommodationMediaApi.listMedia({ id: 'acc-uuid' });
 * const added = await accommodationMediaApi.addMedia({ id: 'acc-uuid', body: { url, publicId } });
 * await accommodationMediaApi.removeMedia({ id: 'acc-uuid', mediaId: added.data.media.id });
 * await accommodationMediaApi.setFeaturedMedia({ id: 'acc-uuid', mediaId: added.data.media.id });
 * await accommodationMediaApi.reorderMedia({ id: 'acc-uuid', orderedIds: ['a', 'b', 'c'] });
 * await accommodationMediaApi.updateMedia({ id: 'acc-uuid', mediaId: added.data.media.id, body: { alt: 'Living con ventanal al jardín' } });
 * ```
 */
export const accommodationMediaApi = {
    /**
     * List visible media rows for an accommodation.
     *
     * @param params - Accommodation ID, optional state filter, optional SSR cookie
     * @returns `{ media: AccommodationMediaRow[] }`
     */
    listMedia({
        id,
        state = 'visible',
        cookieHeader
    }: {
        readonly id: string;
        readonly state?: 'visible' | 'archived';
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly media: readonly AccommodationMediaRow[] }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${id}/media`,
            params: { state },
            cookieHeader
        });
    },

    /**
     * Add a new media row for an accommodation.
     * `sortOrder` and `isFeatured` are server-controlled.
     *
     * @param params - Accommodation ID and media body
     * @returns `{ media: AccommodationMediaRow }` — the newly created row (with DB id)
     */
    addMedia({
        id,
        body
    }: {
        readonly id: string;
        readonly body: {
            readonly url: string;
            readonly publicId?: string;
            readonly caption?: string;
            readonly description?: string;
            readonly alt?: string;
            readonly moderationState?: string;
        };
    }): Promise<ApiResult<{ readonly media: AccommodationMediaRow }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${id}/media`,
            body
        });
    },

    /**
     * Register a photo as the accommodation's COVER in one request (HOS-803).
     *
     * Replaces the old `addMedia` + `setFeaturedMedia` pair. That pair could
     * not run when the gallery was at the plan cap: the first call was refused
     * by the photo limit — which counts the gallery alone, since a cover is not
     * a gallery item — so the promotion was never reached, and the one action
     * exempt from the quota was the only one an owner at the cap could not do.
     *
     * `isFeatured` is not part of the body and cannot be: the endpoint decides
     * it, which is what lets the server waive the gallery cap safely here.
     *
     * @param params - Accommodation ID and media body
     * @returns The created cover, plus the id of the one it replaced — which is
     *   soft-deleted in the same transaction, unconditionally, so the swap costs
     *   the gallery nothing. `null` when the accommodation had no cover before.
     */
    addFeaturedMedia({
        id,
        body
    }: {
        readonly id: string;
        readonly body: {
            readonly url: string;
            readonly publicId?: string;
            readonly caption?: string;
            readonly description?: string;
            readonly alt?: string;
            readonly moderationState?: string;
        };
    }): Promise<
        ApiResult<{
            readonly media: AccommodationMediaRow;
            readonly previousFeatured: { readonly id: string } | null;
        }>
    > {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${id}/media/featured`,
            body
        });
    },

    /**
     * Delete a media row by its DB UUID.
     * Also removes the Cloudinary asset on the server side.
     *
     * @param params - Accommodation ID and media row ID (DB UUID)
     * @returns Delete result
     */
    removeMedia({
        id,
        mediaId
    }: {
        readonly id: string;
        readonly mediaId: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.delete({
            path: `${PROTECTED}/accommodations/${id}/media/${mediaId}`
        });
    },

    /**
     * Mark a media row as the featured (portada) image.
     * Enforces the single-featured invariant: the previous featured row is
     * automatically unmarked by the server and becomes a normal visible row.
     *
     * @param params - Accommodation ID and media row ID (DB UUID) to feature
     * @returns `{ media: AccommodationMediaRow }` — the updated row
     */
    setFeaturedMedia({
        id,
        mediaId
    }: {
        readonly id: string;
        readonly mediaId: string;
    }): Promise<ApiResult<{ readonly media: AccommodationMediaRow }>> {
        return apiClient.put({
            path: `${PROTECTED}/accommodations/${id}/media/${mediaId}/featured`
        });
    },

    /**
     * Reorder the visible gallery photos of an accommodation (HOS-122).
     *
     * The server validates that `orderedIds` matches the CURRENT full set of
     * visible rows exactly — which includes the featured (portada) row, not
     * just the gallery — and rejects the call otherwise. Callers must include
     * the featured row's id even though it never moves in the UI.
     *
     * @param params - Accommodation ID and the full ordered list of visible
     *   media UUIDs (featured id + gallery ids, in the desired order)
     * @returns `{ media: AccommodationMediaRow[] }` — all visible rows in
     *   their new order
     */
    reorderMedia({
        id,
        orderedIds
    }: {
        readonly id: string;
        readonly orderedIds: readonly string[];
    }): Promise<ApiResult<{ readonly media: readonly AccommodationMediaRow[] }>> {
        return apiClient.patch({
            path: `${PROTECTED}/accommodations/${id}/media/reorder`,
            body: { orderedIds }
        });
    },

    /**
     * Correct a media row's text metadata — caption, description, and alt
     * (HOS-125). Lets an owner fix a typo or write missing accessible text
     * without deleting and re-uploading the photo (which would burn a second
     * Cloudinary asset and lose the row's gallery position).
     *
     * Each field is nullable and optional: omit it to leave the column
     * untouched, send `null` to CLEAR it, send a value to replace it. At
     * least one field must be present — an empty body is rejected by the API
     * as `VALIDATION_ERROR`. `attribution` is intentionally not exposed
     * here — it targets image-bank imports (photographer/license/source),
     * not an owner's own photo.
     *
     * @param params - Accommodation ID, media row ID (DB UUID), and the
     *   fields to update
     * @returns `{ media: AccommodationMediaRow }` — the updated row
     */
    updateMedia({
        id,
        mediaId,
        body
    }: {
        readonly id: string;
        readonly mediaId: string;
        readonly body: {
            readonly caption?: string | null;
            readonly description?: string | null;
            readonly alt?: string | null;
            /** Whole credit object, or `null` to clear it. */
            readonly attribution?: MediaAttribution | null;
        };
    }): Promise<ApiResult<{ readonly media: AccommodationMediaRow }>> {
        return apiClient.patch({
            path: `${PROTECTED}/accommodations/${id}/media/${mediaId}`,
            body
        });
    }
};

// --- Accommodation Occupancy Calendar (Protected — HOS-43 Phase 1) ---

/**
 * Owner-facing protected endpoints for the occupancy calendar
 * (`CalendarSection.client.tsx`).
 *
 * `batchToggle` is the primary mutation for the grid UI: it applies a single
 * `isBlocked` value to a list of dates in one request (idempotent on both
 * directions — see `AccommodationOccupancyBatchInputSchema` in `@repo/schemas`).
 * There are no single-day add/remove wrappers here since the batch endpoint
 * already covers a one-date selection (`dates: [date]`).
 *
 * @example
 * ```ts
 * const list = await accommodationOccupancyApi.list({ id: 'acc-uuid', from: '2026-07-01', to: '2026-08-01' });
 * const result = await accommodationOccupancyApi.batchToggle({
 *   id: 'acc-uuid',
 *   dates: ['2026-07-10', '2026-07-11'],
 *   isBlocked: true
 * });
 * ```
 */
export const accommodationOccupancyApi = {
    /**
     * Reads the owner's occupancy rows for an accommodation, optionally
     * scoped to a half-open `[from, to)` date range.
     *
     * @param params - Accommodation ID, optional `from`/`to` range (both
     *   `YYYY-MM-DD`; omit both to fetch every row), and optional SSR cookie.
     * @returns `{ occupancy: AccommodationOccupancy[] }`
     */
    list({
        id,
        from,
        to,
        cookieHeader
    }: {
        readonly id: string;
        readonly from?: string;
        readonly to?: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly occupancy: readonly AccommodationOccupancy[] }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${id}/occupancy`,
            params: { from, to },
            cookieHeader
        });
    },

    /**
     * Blocks or unblocks a set of dates in one request.
     *
     * `isBlocked: true` idempotently upserts `source=MANUAL` rows for every
     * date; `isBlocked: false` deletes only the `MANUAL` rows (sync-sourced
     * rows are left untouched server-side). Returns the post-operation state
     * for exactly the requested dates.
     *
     * @param params - Accommodation ID, the target dates, the desired
     *   `isBlocked` value, and an optional note (applied when blocking).
     * @returns `{ occupancy: AccommodationOccupancy[] }` — the current rows
     *   for the requested dates after the operation.
     */
    batchToggle({
        id,
        dates,
        isBlocked,
        note
    }: {
        readonly id: string;
        readonly dates: readonly string[];
        readonly isBlocked: boolean;
        readonly note?: string;
    }): Promise<ApiResult<{ readonly occupancy: readonly AccommodationOccupancy[] }>> {
        return apiClient.patch({
            path: `${PROTECTED}/accommodations/${id}/occupancy/batch`,
            body: { accommodationId: id, dates, isBlocked, note }
        });
    },

    /**
     * Atomically edits a MANUAL occupancy event: moves its date range and/or
     * changes its text in a single transaction (HOS-175). Only `source=MANUAL`
     * rows across the old range are removed and re-created across the new range
     * with `note`; sync-sourced rows are never touched.
     *
     * @param params - Accommodation ID, the event's current (`old*`) inclusive
     *   range, the edited (`new*`) inclusive range, and the new text (`note`).
     * @returns `{ occupancy: AccommodationOccupancy[] }` — the current rows for
     *   the union of the old and new ranges after the edit.
     */
    updateEvent({
        id,
        oldStartDate,
        oldEndDate,
        newStartDate,
        newEndDate,
        note
    }: {
        readonly id: string;
        readonly oldStartDate: string;
        readonly oldEndDate: string;
        readonly newStartDate: string;
        readonly newEndDate: string;
        readonly note?: string | null;
    }): Promise<ApiResult<{ readonly occupancy: readonly AccommodationOccupancy[] }>> {
        return apiClient.patch({
            path: `${PROTECTED}/accommodations/${id}/occupancy/event`,
            body: { oldStartDate, oldEndDate, newStartDate, newEndDate, note }
        });
    }
};

// --- Accommodation Calendar Sync (Protected — HOS-157 Phase 2, widened HOS-162 Phase 3) ---

/**
 * Public provider token accepted by the `sync` and `disconnect` endpoints —
 * every connectable provider (Google OAuth + the three iCal feed providers).
 * Mirrors `@repo/schemas`' `CalendarProviderTokenSchema`, hand-declared here
 * (this file's convention) so the client-facing shape stays independent of
 * the internal `OccupancySourceEnum` values the API returns.
 */
export type CalendarProviderToken = 'google' | 'airbnb' | 'booking' | 'other';

/**
 * Public provider token accepted by `connectIcal` — excludes `google`
 * (OAuth-only, handled by `connectGoogle`).
 */
export type IcalProviderToken = 'airbnb' | 'booking' | 'other';

/**
 * One provider's connection state, as returned inside the multi-provider
 * `GET .../calendar-sync/status` response array (HOS-162 Phase 3). Mirrors
 * `@repo/schemas`' `CalendarProviderConnectionSchema`.
 */
export interface CalendarProviderConnectionStatus {
    /**
     * Which provider this row describes. Reuses `OccupancySourceEnum` (the
     * same enum backing `accommodation_occupancy.source`) rather than a
     * hand-rolled string union — it's a value the API returns verbatim and
     * needs to round-trip as a `Record` key elsewhere in this panel.
     */
    readonly provider: OccupancySourceEnum;
    /** Whether this connection is currently active. */
    readonly connected: boolean;
    /** Timestamp of the most recent sync attempt (success or failure), if any. */
    readonly lastSyncAt: string | null;
    /** Outcome of the most recent sync attempt. */
    readonly lastSyncStatus: 'PENDING' | 'OK' | 'ERROR';
    /** Error detail from the most recent failed sync attempt, if any. */
    readonly lastErrorMessage: string | null;
    /** Google only (HOS-3112): the external calendar id being read (`primary` on old connections). */
    readonly externalCalendarId?: string | null;
    /** Google only (HOS-3112): display name of the calendar being read, when known. */
    readonly externalCalendarName?: string | null;
    /** Google only (HOS-3112): the last sync succeeded but left no reservation from this calendar. */
    readonly noOccupancyFound?: boolean;
    /** Google only (HOS-4604): which events of the calendar block days. */
    readonly eventScope?: CalendarEventScope;
    /** Google only (HOS-4604): access was lost and the host must reconnect. */
    readonly requiresReconnect?: boolean;
    /** Google only (HOS-55): connected, but no calendar was chosen yet, so nothing is read. */
    readonly needsCalendarSelection?: boolean;
}

/** Which events block days (HOS-4604). Mirrors `CalendarEventScopeEnum`. */
export type CalendarEventScope = 'ALL' | 'BUSY_ONLY';

/** One calendar of the connected Google account (HOS-3112). Mirrors `GoogleCalendarOption`. */
export interface GoogleCalendarOption {
    readonly id: string;
    readonly name: string;
    readonly color: string | null;
    readonly primary: boolean;
}

/**
 * Result of an on-demand calendar sync, mirroring the API's `CalendarSyncResult`
 * discriminated union (widened by HOS-162 Phase 3 to cover both the Google
 * Calendar sync service's result shape and the iCal sync service's result
 * shape — see `CalendarSyncResultSchema` in `@repo/schemas`).
 */
export type CalendarSyncResult =
    | {
          readonly status: 'ok';
          readonly eventsProcessed?: number;
          readonly datesUpserted?: number;
          readonly datesRemoved?: number;
          readonly fullSync?: boolean;
          readonly removed?: number;
          readonly inserted?: number;
      }
    | { readonly status: 'skipped'; readonly reason: string }
    | {
          readonly status: 'error';
          readonly kind:
              | 'terminal'
              | 'transient'
              | 'api'
              | 'unknown'
              | 'fetch_error'
              | 'parse_error'
              | 'empty';
          readonly message: string;
      };

/**
 * Owner-facing protected endpoints for the external calendar occupancy sync
 * (`CalendarSyncPanel.client.tsx`) — Google Calendar (OAuth) plus Airbnb/
 * Booking.com/generic iCal feeds (HOS-162 Phase 3).
 *
 * The Google connect flow is a full-page OAuth round-trip: `connectGoogle`
 * returns the Google authorize URL the panel navigates to; after consent the
 * API callback returns the browser to `returnTo` (the editor page) with a
 * `?calendarSync` result flag the panel reads on mount. iCal providers connect
 * inline via `connectIcal` — no redirect, the feed URL is probed synchronously.
 */
export const accommodationCalendarSyncApi = {
    /**
     * Starts the Google Calendar connect flow.
     *
     * @param params - Accommodation ID and an optional same-origin `returnTo`
     *   path to come back to after the OAuth callback (e.g. the editor page).
     * @returns `{ authorizeUrl }` — navigate the browser here to grant consent.
     */
    connectGoogle({
        id,
        returnTo
    }: {
        readonly id: string;
        readonly returnTo?: string;
    }): Promise<ApiResult<{ readonly authorizeUrl: string }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/connect-google`,
            body: returnTo ? { returnTo } : {}
        });
    },

    /**
     * Connects an Airbnb/Booking.com/generic iCal feed. The feed URL is
     * fetched and parsed live before persisting — an unreadable feed returns a
     * 400 `VALIDATION_ERROR` with an actionable `error.message` instead of a
     * silently-dead connection.
     *
     * @param params - Accommodation ID, the iCal provider token, and the
     *   feed's HTTPS `.ics` URL.
     * @returns `{ connected, status }` for the newly-created connection.
     */
    connectIcal({
        id,
        provider,
        feedUrl
    }: {
        readonly id: string;
        readonly provider: IcalProviderToken;
        readonly feedUrl: string;
    }): Promise<
        ApiResult<{
            readonly connected: boolean;
            readonly status: AccommodationCalendarSyncStatus | null;
        }>
    > {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/connect-ical`,
            body: { provider, feedUrl }
        });
    },

    /**
     * Reads every external calendar connection's sync status for an
     * accommodation (safe projection — no tokens). One row per provider the
     * accommodation has EVER connected (active or soft-disconnected); a
     * provider never connected is simply absent from the array (HOS-162
     * Phase 3 — widened from the old single-object Google-only shape).
     *
     * @param params - Accommodation ID and optional SSR cookie header.
     * @returns `{ connections }` — the array of per-provider connection rows.
     */
    status({ id, cookieHeader }: { readonly id: string; readonly cookieHeader?: string }): Promise<
        ApiResult<{
            readonly connections: readonly CalendarProviderConnectionStatus[];
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/status`,
            cookieHeader
        });
    },

    /**
     * Triggers an on-demand sync. Operational failures come back as
     * `{ status: 'error', ... }` (HTTP 200), not a rejected request.
     *
     * @param params - Accommodation ID and provider token (defaults to
     *   `google` server-side when omitted — preserves the pre-Phase-3 contract).
     * @returns The {@link CalendarSyncResult}.
     */
    sync({
        id,
        provider
    }: {
        readonly id: string;
        readonly provider?: CalendarProviderToken;
    }): Promise<ApiResult<CalendarSyncResult>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/sync`,
            body: provider ? { provider } : {}
        });
    },

    /**
     * Lists the calendars of the connected Google account and which one is
     * synced (HOS-3112).
     *
     * @param params - Accommodation ID.
     * @returns The calendars plus `selectedCalendarId`.
     */
    googleCalendars({ id }: { readonly id: string }): Promise<
        ApiResult<{
            readonly calendars: readonly GoogleCalendarOption[];
            readonly selectedCalendarId: string | null;
            readonly storedCalendarMissing?: boolean;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/google/calendars`
        });
    },

    /**
     * Chooses which Google calendar to sync and re-syncs it (HOS-3112).
     *
     * @param params - Accommodation ID, the chosen calendar id and, when the
     *   host changed it, which events block days (HOS-4604).
     * @returns The new selection and the result of the re-sync.
     */
    selectGoogleCalendar({
        id,
        calendarId,
        eventScope
    }: {
        readonly id: string;
        readonly calendarId: string;
        readonly eventScope?: CalendarEventScope;
    }): Promise<
        ApiResult<{
            readonly calendarId: string;
            readonly calendarName: string;
            readonly sync: CalendarSyncResult;
        }>
    > {
        return apiClient.put({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/google/calendar`,
            body: eventScope ? { calendarId, eventScope } : { calendarId }
        });
    },

    /**
     * Soft-disconnects the accommodation's calendar connection for a provider.
     *
     * @param params - Accommodation ID and provider token (defaults to `google`).
     * @returns `{ disconnected }`.
     */
    disconnect({
        id,
        provider = 'google'
    }: {
        readonly id: string;
        readonly provider?: CalendarProviderToken;
    }): Promise<ApiResult<{ readonly disconnected: boolean }>> {
        return apiClient.delete({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/${provider}`
        });
    }
};

/** State of an accommodation's iCal export feed (never carries the URL). HOS-2588. */
export interface CalendarExportStatus {
    /** `true` while a feed URL is live. */
    readonly active: boolean;
    /** When the first URL was issued, or `null`. */
    readonly issuedAt: string | null;
    /** When the live URL was issued or last regenerated, or `null`. */
    readonly rotatedAt: string | null;
}

/** Result of issuing or regenerating the iCal export URL. The URL is a secret shown once. */
export interface CalendarExportIssued {
    /** The complete `.ics` URL to paste into the external calendar. */
    readonly url: string;
    readonly issuedAt: string;
    readonly rotatedAt: string;
}

/**
 * Owner-facing endpoints for the secret iCal export feed of an accommodation
 * (`CalendarExportSection.client.tsx`, HOS-2588). The URL is returned ONLY by
 * `issue`; `status` never carries it.
 */
export const accommodationCalendarExportApi = {
    /**
     * Reads whether a live export URL exists.
     *
     * @param params - Accommodation ID.
     * @returns The {@link CalendarExportStatus}.
     */
    status({ id }: { readonly id: string }): Promise<ApiResult<CalendarExportStatus>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/export`
        });
    },

    /**
     * Issues the export URL, or regenerates it (the previous URL stops working).
     *
     * @param params - Accommodation ID.
     * @returns The new {@link CalendarExportIssued}.
     */
    issue({ id }: { readonly id: string }): Promise<ApiResult<CalendarExportIssued>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/export`,
            body: {}
        });
    },

    /**
     * Revokes the live export URL (idempotent).
     *
     * @param params - Accommodation ID.
     * @returns `{ revoked }`.
     */
    revoke({ id }: { readonly id: string }): Promise<ApiResult<{ readonly revoked: boolean }>> {
        return apiClient.delete({
            path: `${PROTECTED}/accommodations/${id}/calendar-sync/export`
        });
    }
};

// --- Price Alerts (Protected — SPEC-286 T-010/T-011) ---

/** Price-alert subscription endpoints */
export const priceAlertsApi = {
    /**
     * List the authenticated actor's own price-alert subscriptions.
     *
     * `GET /api/v1/protected/price-alerts` always returns the full set (no
     * server-side filtering support) — callers that need a per-accommodation
     * lookup must filter the returned `items` client-side by
     * `item.accommodationId` (see `PriceAlertButton` SSR wiring in
     * `alojamientos/[slug].astro`).
     *
     * @param params - Optional SSR cookie header (see {@link protectedConversationsApi.list})
     * @returns The actor's price-alert subscriptions and the total count.
     *
     * @example
     * ```ts
     * const result = await priceAlertsApi.list();
     * if (result.ok) console.log(result.data.items.length);
     * ```
     */
    list(params?: {
        /**
         * SSR-only: raw `Cookie` header forwarded to the API so the request
         * carries the user's session. Browser callers should omit this.
         */
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{
            readonly items: readonly PriceAlertResponse[];
            readonly total: number;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/price-alerts`,
            cookieHeader: params?.cookieHeader
        });
    }
};

// --- Listing Media (Protected — HOS-372) ---

/**
 * Maps a venue or experience vertical to its URL path segment.
 */
function listingMediaPathSegment(vertical: ListingMediaVertical): 'venues' | 'experiences' {
    return vertical === 'venue' ? 'venues' : 'experiences';
}

/**
 * Row shape returned by the venue_media / experience_media relational
 * endpoints. Field-for-field identical between both verticals (they share
 * `BaseListingMediaSchema`) — one client, parameterized by `vertical`, reads
 * cleanly instead of two near-identical objects.
 *
 * The `id` is the DB UUID needed for removeMedia / setFeaturedMedia /
 * reorderMedia.
 */
export interface ListingMediaRow {
    readonly id: string;
    readonly url: string;
    readonly publicId?: string | null;
    readonly caption?: string | null;
    readonly description?: string | null;
    readonly alt?: string | null;
    /**
     * Photo credit, or `null` when there is none (HOS-1036). Read back into
     * the metadata panel every time it opens, so an existing credit — a stock
     * import's provenance, for instance — is corrected rather than silently
     * overwritten.
     */
    readonly attribution?: MediaAttribution | null;
    readonly isFeatured: boolean;
    readonly isCoverProposal?: boolean;
    readonly sortOrder: number;
    readonly state: 'visible' | 'archived';
    readonly moderationState: string;
    readonly rejectionReason?: string | null;
}

/**
 * Granular per-operation protected endpoints for listing (venue
 * / experience) photo management (HOS-372).
 *
 * Mirrors `accommodationMediaApi` (SPEC-204): each operation persists
 * immediately to the vertical's relational media table — the parent
 * `ListingEditor` PATCH no longer carries photo data. Unlike the
 * accommodation endpoint, `removeMedia` here does NOT delete the Cloudinary
 * asset server-side (see `removeMedia`'s JSDoc) — callers must also call
 * `protectedMediaApi.deleteMedia` for cleanup.
 *
 * @example
 * ```ts
 * const list = await listingMediaApi.listMedia({ vertical: 'venue', id: 'listing-uuid' });
 * const added = await listingMediaApi.addMedia({ vertical: 'venue', id: 'listing-uuid', body: { url, publicId } });
 * await listingMediaApi.setFeaturedMedia({ vertical: 'venue', id: 'listing-uuid', mediaId: added.data.media.id });
 * await listingMediaApi.removeMedia({ vertical: 'venue', id: 'listing-uuid', mediaId: added.data.media.id });
 * ```
 */
export const listingMediaApi = {
    /**
     * List media rows for a listing.
     *
     * @param params - Vertical, listing ID, optional state filter, optional SSR cookie
     * @returns `{ media: ListingMediaRow[] }`
     */
    listMedia({
        vertical,
        id,
        state = 'visible',
        cookieHeader
    }: {
        readonly vertical: ListingMediaVertical;
        readonly id: string;
        readonly state?: 'visible' | 'archived';
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly media: readonly ListingMediaRow[] }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/${listingMediaPathSegment(vertical)}/${id}/media`,
            params: { state },
            cookieHeader
        });
    },

    /**
     * Add a new media row for a listing.
     * `sortOrder` and `isFeatured` are server-controlled.
     *
     * @param params - Vertical, listing ID, and media body
     * @returns `{ media: ListingMediaRow }` — the newly created row (with DB id)
     */
    addMedia({
        vertical,
        id,
        body
    }: {
        readonly vertical: ListingMediaVertical;
        readonly id: string;
        readonly body: {
            readonly url: string;
            readonly publicId?: string;
            readonly caption?: string;
            readonly description?: string;
            readonly alt?: string;
            readonly moderationState?: string;
        };
    }): Promise<ApiResult<{ readonly media: ListingMediaRow }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/${listingMediaPathSegment(vertical)}/${id}/media`,
            body
        });
    },

    /** Register a new cover atomically without consuming a gallery slot. */
    addFeaturedMedia({
        vertical,
        id,
        body
    }: {
        readonly vertical: ListingMediaVertical;
        readonly id: string;
        readonly body: {
            readonly url: string;
            readonly publicId?: string;
            readonly caption?: string;
            readonly description?: string;
            readonly alt?: string;
            readonly moderationState?: string;
        };
    }): Promise<
        ApiResult<{
            readonly media: ListingMediaRow;
            readonly previousFeatured: { readonly id: string } | null;
        }>
    > {
        return apiClient.postProtected({
            path: `${PROTECTED}/${listingMediaPathSegment(vertical)}/${id}/media/featured`,
            body
        });
    },

    /**
     * Delete a media row by its DB UUID (soft-delete + resequence).
     *
     * Unlike `accommodationMediaApi.removeMedia`, this does NOT delete the
     * Cloudinary asset — the venue/experience media routes intentionally
     * leave binary cleanup to the caller. Pair with
     * `protectedMediaApi.deleteMedia({ publicId })` (best-effort) when the
     * row being removed carries a `publicId`.
     *
     * @param params - Vertical, listing ID, and media row ID (DB UUID)
     * @returns Delete result
     */
    removeMedia({
        vertical,
        id,
        mediaId
    }: {
        readonly vertical: ListingMediaVertical;
        readonly id: string;
        readonly mediaId: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.delete({
            path: `${PROTECTED}/${listingMediaPathSegment(vertical)}/${id}/media/${mediaId}`
        });
    },

    /**
     * Mark a media row as the featured (cover) image.
     * Enforces the single-featured invariant: the previous featured row is
     * automatically unmarked by the server and becomes a normal visible row.
     *
     * @param params - Vertical, listing ID, and media row ID (DB UUID) to feature
     * @returns `{ media: ListingMediaRow }` — the updated row
     */
    setFeaturedMedia({
        vertical,
        id,
        mediaId
    }: {
        readonly vertical: ListingMediaVertical;
        readonly id: string;
        readonly mediaId: string;
    }): Promise<ApiResult<{ readonly media: ListingMediaRow }>> {
        return apiClient.put({
            path: `${PROTECTED}/${listingMediaPathSegment(vertical)}/${id}/media/${mediaId}/featured`
        });
    },

    /**
     * Reorder the visible gallery photos of a listing.
     *
     * @param params - Vertical, listing ID, and the full ordered list of
     *   visible media UUIDs (must match the current visible set exactly).
     * @returns `{ media: ListingMediaRow[] }` — the rows in their new order
     */
    reorderMedia({
        vertical,
        id,
        orderedIds
    }: {
        readonly vertical: ListingMediaVertical;
        readonly id: string;
        readonly orderedIds: readonly string[];
    }): Promise<ApiResult<{ readonly media: readonly ListingMediaRow[] }>> {
        return apiClient.patch({
            path: `${PROTECTED}/${listingMediaPathSegment(vertical)}/${id}/media/reorder`,
            body: { orderedIds }
        });
    },

    /**
     * Correct a photo's text metadata — caption, description, alt and the
     * credit (HOS-1036). Lets an owner write the accessible text the upload
     * flow never asked for, or fix a typo, without deleting and re-uploading
     * the photo (which would burn a second Cloudinary asset and lose the row's
     * gallery position).
     *
     * Each field is nullable AND optional: omit it to leave the column
     * untouched, send `null` to CLEAR it, send a value to replace it. At least
     * one field must be present — an empty body is rejected by the API as
     * `VALIDATION_ERROR`, not silently accepted.
     *
     * @param params - Vertical, listing ID, media row ID (DB UUID), and the fields to update
     * @returns `{ media: ListingMediaRow }` — the updated row
     */
    updateMedia({
        vertical,
        id,
        mediaId,
        body
    }: {
        readonly vertical: ListingMediaVertical;
        readonly id: string;
        readonly mediaId: string;
        readonly body: {
            readonly caption?: string | null;
            readonly description?: string | null;
            readonly alt?: string | null;
            /** Whole credit object, or `null` to clear it. */
            readonly attribution?: MediaAttribution | null;
        };
    }): Promise<ApiResult<{ readonly media: ListingMediaRow }>> {
        return apiClient.patch({
            path: `${PROTECTED}/${listingMediaPathSegment(vertical)}/${id}/media/${mediaId}`,
            body
        });
    }
};

// ---------------------------------------------------------------------------
// Listing photo allowance (HOS-2495)
// ---------------------------------------------------------------------------

/** A listing vertical whose photos the shared photo editor manages. */
export type ListingPhotoVertical = 'accommodation' | 'venue' | 'experience';

/** URL path segment of each listing vertical. */
const LISTING_PHOTO_PATH_SEGMENT = {
    accommodation: 'accommodations',
    venue: 'venues',
    experience: 'experiences'
} as const satisfies Record<ListingPhotoVertical, string>;

/**
 * The owner's photo allowance for one listing (HOS-2495): the cap step 7
 * enforces, how many gallery photos count against it, how many approved ones
 * the public does not show, and the breakdown of where the cap comes from.
 *
 * Never browser-cached: it must reflect `used` right after an upload or delete.
 */
export const listingPhotoAllowanceApi = {
    /**
     * Read the allowance of a listing the caller owns.
     *
     * @param params - Vertical and listing ID
     * @returns The `ListingPhotoAllowance` payload
     */
    getAllowance({
        vertical,
        id
    }: {
        readonly vertical: ListingPhotoVertical;
        readonly id: string;
    }): Promise<ApiResult<ListingPhotoAllowance>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/${LISTING_PHOTO_PATH_SEGMENT[vertical]}/${id}/photo-allowance`
        });
    }
};

// ---------------------------------------------------------------------------
// Content media (posts / events) — HOS-390
// ---------------------------------------------------------------------------

/** Editorial content vertical that owns a relational media table. */
export type ContentMediaEntity = 'post' | 'event';

/**
 * Maps a content entity to its URL path segment.
 */
function contentMediaPathSegment(entity: ContentMediaEntity): 'posts' | 'events' {
    return entity === 'post' ? 'posts' : 'events';
}

/**
 * Row shape returned by the `post_media` / `event_media` relational endpoints.
 * Field-for-field identical between both (they share `BaseContentMediaSchema`),
 * so one client parameterized by `entity` reads cleanly instead of two
 * near-identical objects.
 *
 * The `id` is the DB UUID needed for removeMedia / setFeaturedMedia /
 * reorderMedia.
 */
export interface ContentMediaRow {
    readonly id: string;
    readonly url: string;
    readonly publicId?: string | null;
    readonly caption?: string | null;
    readonly description?: string | null;
    readonly alt?: string | null;
    /**
     * Photo credit, or `null` when there is none (HOS-1036). Read back into
     * the metadata panel every time it opens, so an existing credit — a stock
     * import's provenance, for instance — is corrected rather than silently
     * overwritten.
     */
    readonly attribution?: MediaAttribution | null;
    readonly isFeatured: boolean;
    readonly sortOrder: number;
    readonly state: 'visible' | 'archived';
    readonly moderationState: string;
}

/**
 * Granular per-operation protected endpoints for post / event photo management
 * (HOS-390).
 *
 * Mirrors `listingMediaApi` (HOS-372), with ONE behavioral difference worth
 * knowing: `removeMedia` here DOES delete the Cloudinary asset server-side (the
 * route passes the media provider down, so the binary is removed before the
 * row and a storage failure aborts the whole operation). Callers must NOT also
 * call `protectedMediaApi.deleteMedia` — that would be a second delete of an
 * already-deleted asset.
 *
 * Each operation persists immediately: the post/event editor PATCH does not
 * carry photo data. Videos are the exception and still travel in the entity's
 * `media` blob (SPEC-204 D1).
 *
 * @example
 * ```ts
 * const list = await contentMediaApi.listMedia({ entity: 'post', id: 'post-uuid' });
 * const added = await contentMediaApi.addMedia({ entity: 'post', id: 'post-uuid', body: { url, publicId } });
 * await contentMediaApi.setFeaturedMedia({ entity: 'post', id: 'post-uuid', mediaId: added.data.media.id });
 * await contentMediaApi.removeMedia({ entity: 'post', id: 'post-uuid', mediaId: added.data.media.id });
 * ```
 */
export const contentMediaApi = {
    /**
     * List media rows for a post or event.
     *
     * @param params - Entity, entity ID, optional state filter, optional SSR cookie
     * @returns `{ media: ContentMediaRow[] }`
     */
    listMedia({
        entity,
        id,
        state = 'visible',
        cookieHeader
    }: {
        readonly entity: ContentMediaEntity;
        readonly id: string;
        readonly state?: 'visible' | 'archived';
        readonly cookieHeader?: string;
    }): Promise<ApiResult<{ readonly media: readonly ContentMediaRow[] }>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/${contentMediaPathSegment(entity)}/${id}/media`,
            params: { state },
            cookieHeader
        });
    },

    /**
     * Add a new media row for a post or event.
     * `sortOrder` and `isFeatured` are server-controlled.
     *
     * Uses `postProtected`, not `post` — the plain helper does not send
     * credentials, so a protected write through it is always a 401.
     *
     * @param params - Entity, entity ID, and media body
     * @returns `{ media: ContentMediaRow }` — the newly created row (with DB id)
     */
    addMedia({
        entity,
        id,
        body
    }: {
        readonly entity: ContentMediaEntity;
        readonly id: string;
        readonly body: {
            readonly url: string;
            readonly publicId?: string;
            readonly caption?: string;
            readonly description?: string;
            readonly alt?: string;
            readonly moderationState?: string;
        };
    }): Promise<ApiResult<{ readonly media: ContentMediaRow }>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/${contentMediaPathSegment(entity)}/${id}/media`,
            body
        });
    },

    /**
     * Delete a media row by its DB UUID (soft-delete + resequence).
     *
     * The server also deletes the Cloudinary asset — do NOT pair this with
     * `protectedMediaApi.deleteMedia`.
     *
     * @param params - Entity, entity ID, and media row ID (DB UUID)
     * @returns Delete result
     */
    removeMedia({
        entity,
        id,
        mediaId
    }: {
        readonly entity: ContentMediaEntity;
        readonly id: string;
        readonly mediaId: string;
    }): Promise<ApiResult<Record<string, unknown>>> {
        return apiClient.delete({
            path: `${PROTECTED}/${contentMediaPathSegment(entity)}/${id}/media/${mediaId}`
        });
    },

    /**
     * Mark a media row as the featured (cover) image.
     * Enforces the single-featured invariant: the previous featured row is
     * automatically unmarked by the server and becomes a normal visible row.
     *
     * @param params - Entity, entity ID, and media row ID (DB UUID) to feature
     * @returns `{ media: ContentMediaRow }` — the updated row
     */
    setFeaturedMedia({
        entity,
        id,
        mediaId
    }: {
        readonly entity: ContentMediaEntity;
        readonly id: string;
        readonly mediaId: string;
    }): Promise<ApiResult<{ readonly media: ContentMediaRow }>> {
        return apiClient.put({
            path: `${PROTECTED}/${contentMediaPathSegment(entity)}/${id}/media/${mediaId}/featured`
        });
    },

    /**
     * Reorder the visible gallery photos of a post or event.
     *
     * @param params - Entity, entity ID, and the full ordered list of visible
     *   media UUIDs (must match the current visible set exactly).
     * @returns `{ media: ContentMediaRow[] }` — the rows in their new order
     */
    reorderMedia({
        entity,
        id,
        orderedIds
    }: {
        readonly entity: ContentMediaEntity;
        readonly id: string;
        readonly orderedIds: readonly string[];
    }): Promise<ApiResult<{ readonly media: readonly ContentMediaRow[] }>> {
        return apiClient.patch({
            path: `${PROTECTED}/${contentMediaPathSegment(entity)}/${id}/media/reorder`,
            body: { orderedIds }
        });
    },

    /**
     * Correct a photo's text metadata — caption, description, alt and the
     * credit (HOS-1036). Until this endpoint existed the post and event
     * editors offered no way to write a photo's alt text at all, so every
     * uploaded photo shipped with nothing a screen reader could announce.
     *
     * Each field is nullable AND optional: omit it to leave the column
     * untouched, send `null` to CLEAR it, send a value to replace it. At least
     * one field must be present — an empty body is rejected by the API as
     * `VALIDATION_ERROR`, not silently accepted.
     *
     * @param params - Entity, entity ID, media row ID (DB UUID), and the fields to update
     * @returns `{ media: ContentMediaRow }` — the updated row
     */
    updateMedia({
        entity,
        id,
        mediaId,
        body
    }: {
        readonly entity: ContentMediaEntity;
        readonly id: string;
        readonly mediaId: string;
        readonly body: {
            readonly caption?: string | null;
            readonly description?: string | null;
            readonly alt?: string | null;
            /** Whole credit object, or `null` to clear it. */
            readonly attribution?: MediaAttribution | null;
        };
    }): Promise<ApiResult<{ readonly media: ContentMediaRow }>> {
        return apiClient.patch({
            path: `${PROTECTED}/${contentMediaPathSegment(entity)}/${id}/media/${mediaId}`,
            body
        });
    }
};

export const effectiveSetApi = {
    async get({
        vertical,
        cookieHeader
    }: {
        readonly vertical: `${VerticalEnum}`;
        readonly cookieHeader?: string;
    }) {
        const result = await apiClient.getProtected<ProtectedEffectiveSetResponse>({
            path: `${PROTECTED}/users/me/effective-set`,
            params: { vertical },
            cookieHeader
        });
        return result.ok
            ? { ok: true as const, data: transformProtectedEffectiveSet(result.data) }
            : result;
    }
};

export type StartSubscriptionResponse = z.infer<typeof StartSubscriptionResponseSchema>;

/** Protected S1 endpoint for starting a signup checkout. */
/** Protected promo-code redemption endpoint for the current user. */
export const promoCodeApi = {
    /** Redeem a promo code for the selected vertical. */
    redeem({
        code,
        vertical
    }: {
        readonly code: string;
        readonly vertical: PublishVerticalSlug;
    }): Promise<ApiResult<z.infer<typeof RedeemPromoCodeResponseSchema>>> {
        return apiClient.postProtected<z.infer<typeof RedeemPromoCodeResponseSchema>>({
            path: `${PROTECTED}/billing/promo-codes/redeem`,
            body: { code, vertical }
        });
    }
};

export const billingSubscriptionApi = {
    /** Read the owner's pause eligibility and consequences. */
    pausePreview({
        subscriptionId
    }: {
        readonly subscriptionId: string;
    }): Promise<ApiResult<z.infer<typeof SelfSubscriptionPausePreviewResponseSchema>>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing-subscription/${subscriptionId}/pause-preview`
        });
    },
    /** Pause an owned subscription for whole months. */
    pause({
        subscriptionId,
        months,
        courtesyForfeitConfirmed
    }: {
        readonly subscriptionId: string;
        readonly months: number;
        readonly courtesyForfeitConfirmed?: true;
    }): Promise<ApiResult<z.infer<typeof SelfSubscriptionPauseResponseSchema>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/billing-subscription/${subscriptionId}/pause`,
            body: { months, ...(courtesyForfeitConfirmed ? { courtesyForfeitConfirmed } : {}) }
        });
    },
    /** Resume an owned customer-request pause. */
    resume({
        subscriptionId
    }: {
        readonly subscriptionId: string;
    }): Promise<ApiResult<z.infer<typeof SelfSubscriptionResumeResponseSchema>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/billing-subscription/${subscriptionId}/resume`,
            body: {}
        });
    },
    /**
     * Request a change to one owned subscription through the protected route.
     * `payerEmail` is what the payer declares for the provider checkout (HOS-2218);
     * it is not a confirmed identity.
     */
    requestPlanChange({
        subscriptionId,
        billingOptionId,
        payerEmail,
        keepSelection,
        expectQueuedChange
    }: {
        readonly subscriptionId: string;
        readonly billingOptionId: string;
        readonly payerEmail: string;
        /**
         * Units to keep, by limit key. `{}` clears the stored choice. Absent clears it too in a
         * same-cycle downgrade; only a change that needs a new authorization keeps it.
         */
        readonly keepSelection?: Readonly<Record<string, readonly string[]>>;
        /** Only save the choice on the downgrade queued for this date (HOS-55); else 409. */
        readonly expectQueuedChange?: { readonly effectiveAt: string };
    }): Promise<ApiResult<z.infer<typeof SubscriptionPlanChangeResponseSchema>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/billing-subscription/${subscriptionId}/plan-change`,
            body: {
                billingOptionId,
                payerEmail,
                ...(keepSelection ? { keepSelection } : {}),
                ...(expectQueuedChange ? { expectQueuedChange } : {})
            }
        });
    },
    /** Read what a plan change would do (path, amount, date) without applying it. */
    planChangePreview({
        subscriptionId,
        billingOptionId
    }: {
        readonly subscriptionId: string;
        readonly billingOptionId: string;
    }): Promise<ApiResult<z.infer<typeof SubscriptionPlanChangePreviewResponseSchema>>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing-subscription/${subscriptionId}/plan-change-preview`,
            params: { billingOptionId }
        });
    },
    /** Read the backend-resolved pricing situation for one vertical. */
    pricingSituation({
        vertical,
        cookieHeader
    }: {
        readonly vertical: PricingSituationVertical;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<PricingSituationResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing-subscription/pricing-situation/${vertical}`,
            cookieHeader
        });
    },
    /** Read the authenticated user's own principal subscriptions. */
    listMine({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    }): Promise<ApiResult<z.infer<typeof OwnSubscriptionsResponseSchema>>> {
        return apiClient.getProtected({ path: `${PROTECTED}/billing-subscription/`, cookieHeader });
    },
    /** Read the authenticated user's own payment receipts, newest first (HOS-2566). */
    listReceipts({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    }): Promise<ApiResult<z.infer<typeof OwnReceiptsResponseSchema>>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing-subscription/receipts`,
            cookieHeader
        });
    },
    /** Read the authenticated user's currently open manual installments. */
    listManualInstallments({
        cookieHeader
    }: {
        readonly cookieHeader?: string;
    }): Promise<ApiResult<OwnManualInstallmentsResponse>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing-subscription/manual-installments`,
            cookieHeader
        });
    },
    /**
     * Read the payer email remembered from the account's last approved charge (HOS-2616).
     * It only prefills a checkout; it is a declared value, never a confirmed identity.
     */
    readRememberedPayerEmail(): Promise<
        ApiResult<{ readonly rememberedPayerEmail: string | null }>
    > {
        return apiClient.getProtected({ path: `${PROTECTED}/billing-subscription/payer-email` });
    },
    /** Read one owned subscription (status and anchored billing option); a foreign id answers 404. */
    read({
        subscriptionId,
        cookieHeader
    }: {
        readonly subscriptionId: string;
        readonly cookieHeader?: string;
    }): Promise<
        ApiResult<{
            readonly status: string;
            readonly billingOptionId: string | null;
            readonly declaredPayerEmail: string | null;
        }>
    > {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing-subscription/${subscriptionId}`,
            cookieHeader
        });
    },
    /** Read the cancellation consequences for one owned subscription. */
    cancellationPreview({
        subscriptionId
    }: {
        readonly subscriptionId: string;
    }): Promise<ApiResult<z.infer<typeof SubscriptionCancellationPreviewResponseSchema>>> {
        return apiClient.getProtected({
            path: `${PROTECTED}/billing-subscription/${subscriptionId}/cancellation-preview`
        });
    },
    /** Request cancellation; with `expectedStatus` it is refused (409) over any other status. */
    cancel({
        subscriptionId,
        reason,
        expectedStatus
    }: {
        readonly subscriptionId: string;
        readonly reason?: CancellationReasonEnum;
        readonly expectedStatus?: SelfCancellationExpectedStatus;
    }): Promise<ApiResult<z.infer<typeof SubscriptionCancellationResponseSchema>>> {
        const path = `${PROTECTED}/billing-subscription/${subscriptionId}/cancellation`;
        return reason || expectedStatus
            ? apiClient.postProtected({
                  path,
                  body: { ...(reason && { reason }), ...(expectedStatus && { expectedStatus }) }
              })
            : apiClient.postProtected({ path });
    },
    /**
     * Read the selected option's vertical and the current user's trial notice. With `promoCode`
     * (HOS-3143) the plan's `promo` previews that typed code too; a refused code answers with the
     * same reasons the start gives.
     */
    signupNotice({
        billingOptionId,
        promoCode,
        cookieHeader
    }: {
        readonly billingOptionId: string;
        readonly promoCode?: string;
        readonly cookieHeader?: string;
    }): Promise<ApiResult<SignupNoticeResponse>> {
        return apiClient.getProtected<SignupNoticeResponse>({
            path: `${PROTECTED}/billing/subscriptions/signup-notice/${billingOptionId}`,
            ...(promoCode ? { params: { promoCode } } : {}),
            cookieHeader
        });
    },
    /** Start signup for the selected billing option. */
    start({
        billingOptionId,
        payerEmail,
        promoCode
    }: {
        readonly billingOptionId: string;
        readonly payerEmail: string;
        /** HOS-3104: a discount code typed at checkout; the key is omitted when empty. */
        readonly promoCode?: string;
    }): Promise<ApiResult<StartSubscriptionResponse>> {
        return apiClient.postProtected<StartSubscriptionResponse>({
            path: `${PROTECTED}/billing/subscriptions`,
            body: promoCode
                ? { billingOptionId, payerEmail, promoCode }
                : { billingOptionId, payerEmail }
        });
    },
    /** Abandon a pending signup authorization attempt. */
    cancelPendingAttempt({
        subscriptionId
    }: {
        readonly subscriptionId: string;
    }): Promise<ApiResult<z.infer<typeof PendingAttemptCancellationResponseSchema>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/billing/subscriptions/${subscriptionId}/pending-attempt-cancellation`
        });
    },
    /** Ask whether the provider still accepts a pending attempt's checkout (HOS-4525). */
    checkPendingAttempt({
        subscriptionId,
        timeoutMs
    }: {
        readonly subscriptionId: string;
        readonly timeoutMs?: number;
    }): Promise<ApiResult<z.infer<typeof PendingAttemptCheckResponseSchema>>> {
        return apiClient.postProtected({
            path: `${PROTECTED}/billing/subscriptions/${subscriptionId}/pending-attempt-check`,
            timeoutMs
        });
    }
};
