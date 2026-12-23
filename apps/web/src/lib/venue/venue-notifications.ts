/**
 * @file venue-notifications.ts
 * @description HTTP client and failure classifier of the venue notification web
 * surfaces (HOS-2266): the «Seguir» button, the per-event «Avisame» button, the
 * «Mi cuenta» list and the owner followers card.
 *
 * Every route here is a `/api/v1/protected/*` one (spec 6.5). The public venue
 * page never calls them during SSR: the islands resolve everything after mount,
 * so the cacheable page stays session-blind.
 */

import type {
    VenueEventSubscriptionResult,
    VenueFollowerSummary,
    VenueFollowResult,
    VenueNotificationMine,
    VenueNotificationState
} from '@repo/schemas';
import { apiClient } from '@/lib/api/client';
import type { ApiError, ApiResult } from '@/lib/api/types';

/** What a refused follow / subscribe / state call means for an island. */
export type VenueNotificationFailure =
    | 'unavailable'
    | 'too-late'
    | 'limit-reached'
    | 'email-not-verified'
    | 'sign-in'
    | 'not-found'
    | 'rate-limited'
    | 'error';

/** The 422 reason the API answers when the venue plan has no notifications. */
export const NOTIFICATIONS_NOT_AVAILABLE_REASON = 'NOTIFICATIONS_NOT_AVAILABLE';

/** The 409 reason the API answers when the reminder can no longer be sent (HOS-3207). */
export const REMINDER_TOO_LATE_REASON = 'REMINDER_TOO_LATE';

/** Reads `reason` from `error.reason`, falling back to `error.details.reason`. */
function reasonOf({ error }: { readonly error: ApiError }): string | undefined {
    if (typeof error.reason === 'string') return error.reason;
    const details = error.details;
    if (details && typeof details === 'object' && 'reason' in details) {
        const nested = (details as { readonly reason?: unknown }).reason;
        return typeof nested === 'string' ? nested : undefined;
    }
    return undefined;
}

/**
 * Maps an API refusal to the state an island renders. The machine `reason` (or
 * `code`) is the contract; the HTTP status is the fallback.
 *
 * @param input.error - The refusal returned by the API client.
 * @returns The failure kind.
 */
export function classifyVenueNotificationFailure({
    error
}: {
    readonly error: ApiError;
}): VenueNotificationFailure {
    const reason = reasonOf({ error });
    if (reason === NOTIFICATIONS_NOT_AVAILABLE_REASON) return 'unavailable';
    if (reason === REMINDER_TOO_LATE_REASON || error.code === REMINDER_TOO_LATE_REASON) {
        return 'too-late';
    }
    if (error.code === 'EMAIL_NOT_VERIFIED' || reason === 'EMAIL_NOT_VERIFIED') {
        return 'email-not-verified';
    }
    if (error.code === 'LIMIT_REACHED' || reason?.endsWith('_CAP_REACHED')) return 'limit-reached';
    if (error.status === 401) return 'sign-in';
    if (error.status === 404) return 'not-found';
    if (error.status === 429) return 'rate-limited';
    return 'error';
}

const venuePath = (venueId: string): string => `/api/v1/protected/venues/${venueId}`;

/** The venue notification routes, one function per route of spec 6.5. */
export const venueNotificationsApi = {
    /** `GET /protected/venues/:id/notification-state`: ONE call per venue page. */
    getState({
        venueId
    }: {
        readonly venueId: string;
    }): Promise<ApiResult<VenueNotificationState>> {
        return apiClient.getProtected<VenueNotificationState>({
            path: `/api/v1/protected/venues/${venueId}/notification-state`
        });
    },

    /** `PUT /protected/venues/:id/follow`: idempotent. */
    follow({ venueId }: { readonly venueId: string }): Promise<ApiResult<VenueFollowResult>> {
        return apiClient.put<VenueFollowResult>({
            path: `/api/v1/protected/venues/${venueId}/follow`
        });
    },

    /** `DELETE /protected/venues/:id/follow`: idempotent, never gated. */
    unfollow({ venueId }: { readonly venueId: string }): Promise<ApiResult<VenueFollowResult>> {
        return apiClient.delete<VenueFollowResult>({
            path: `/api/v1/protected/venues/${venueId}/follow`
        });
    },

    /** `PUT /protected/venues/:id/events/:eventId/subscription`: «Avisame», idempotent. */
    subscribe({
        venueId,
        eventId
    }: {
        readonly venueId: string;
        readonly eventId: string;
    }): Promise<ApiResult<VenueEventSubscriptionResult>> {
        return apiClient.put<VenueEventSubscriptionResult>({
            path: `/api/v1/protected/venues/${venueId}/events/${eventId}/subscription`
        });
    },

    /** `DELETE /protected/venues/:id/events/:eventId/subscription`: idempotent, never gated. */
    unsubscribe({
        venueId,
        eventId
    }: {
        readonly venueId: string;
        readonly eventId: string;
    }): Promise<ApiResult<VenueEventSubscriptionResult>> {
        return apiClient.delete<VenueEventSubscriptionResult>({
            path: `/api/v1/protected/venues/${venueId}/events/${eventId}/subscription`
        });
    },

    /** `GET /protected/me/venue-notifications`: the session user's follows and subscriptions. */
    listMine(): Promise<ApiResult<VenueNotificationMine>> {
        return apiClient.getProtected<VenueNotificationMine>({
            path: '/api/v1/protected/me/venue-notifications'
        });
    },

    /** `GET /protected/venues/:id/followers/summary`: owner only, exact counts, no personal data. */
    getFollowerSummary({
        venueId
    }: {
        readonly venueId: string;
    }): Promise<ApiResult<VenueFollowerSummary>> {
        return apiClient.getProtected<VenueFollowerSummary>({
            path: `${venuePath(venueId)}/followers/summary`
        });
    }
};
