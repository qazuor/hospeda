/**
 * The single status → error-code table for `HTTPException`s.
 *
 * Two formatters turn a thrown `HTTPException` into the API's error envelope:
 *
 * - {@link handleRouteError} (`utils/response-helpers.ts`) — the `catch` inside
 *   the route factory, where every factory-built route lands;
 * - `createErrorHandler` (`middlewares/response.ts`) — `app.onError`, where
 *   anything thrown from middleware or a hand-rolled route lands instead.
 *
 * They used to carry SEPARATE copies of this mapping, each covering only
 * 400/401/402/403/404/409 and defaulting everything else to `INTERNAL_ERROR`.
 * That is what made a 422 announce itself as a server fault (H-105) — and it
 * was never one route: `plan-change.ts` alone throws 422 six times, and 502/503
 * /504 were in the same hole.
 *
 * Keeping the table in one module is the point. Two copies "kept in sync by
 * comment" is precisely the arrangement that drifted, so there is nothing here
 * to keep in sync: both formatters read this.
 */

import {
    PROPOSAL_UNPROCESSABLE_REASONS,
    ServiceErrorCode,
    VENUE_EVENT_REMINDER_TOO_LATE_REASON,
    VENUE_RESERVATION_REASONS,
    VenueGuestListErrorReasonEnum
} from '@repo/schemas';

/**
 * Maps an HTTP status to the `error.code` the client receives.
 *
 * A 4xx must never map to `INTERNAL_ERROR`: the code is what consumers branch
 * on, and `INTERNAL_ERROR` tells them the failure is ours and worth a retry,
 * when a 4xx means the request itself needs to change.
 */
const HTTP_STATUS_TO_ERROR_CODE: Readonly<Record<number, ServiceErrorCode>> = {
    400: ServiceErrorCode.VALIDATION_ERROR,
    401: ServiceErrorCode.UNAUTHORIZED,
    402: ServiceErrorCode.ENTITLEMENT_REQUIRED,
    403: ServiceErrorCode.FORBIDDEN,
    404: ServiceErrorCode.NOT_FOUND,
    409: ServiceErrorCode.ALREADY_EXISTS,
    410: ServiceErrorCode.GONE,
    // Unprocessable: the request parsed but the server will not act on it —
    // a caller error, so VALIDATION_ERROR, never INTERNAL_ERROR (H-105).
    422: ServiceErrorCode.VALIDATION_ERROR,
    429: ServiceErrorCode.QUOTA_EXCEEDED,
    500: ServiceErrorCode.INTERNAL_ERROR,
    502: ServiceErrorCode.PROVIDER_ERROR,
    503: ServiceErrorCode.SERVICE_UNAVAILABLE,
    504: ServiceErrorCode.PROVIDER_TIMEOUT
};

/**
 * Resolves the `error.code` for an HTTP status carried by an `HTTPException`.
 *
 * Unlisted statuses fall back by CLASS rather than to `INTERNAL_ERROR`, so an
 * unforeseen 4xx still reaches the client as a caller error. Falling back to
 * `INTERNAL_ERROR` for everything is the behaviour this module exists to end.
 *
 * @param status - HTTP status of the thrown `HTTPException`
 * @returns The error code to place in the response envelope
 *
 * @example
 * resolveErrorCodeForStatus(422); // ServiceErrorCode.VALIDATION_ERROR
 * resolveErrorCodeForStatus(451); // ServiceErrorCode.VALIDATION_ERROR (4xx class)
 * resolveErrorCodeForStatus(507); // ServiceErrorCode.INTERNAL_ERROR (5xx class)
 */
export const resolveErrorCodeForStatus = (status: number): ServiceErrorCode => {
    const mapped = HTTP_STATUS_TO_ERROR_CODE[status];
    if (mapped) {
        return mapped;
    }
    if (status >= 400 && status < 500) {
        return ServiceErrorCode.VALIDATION_ERROR;
    }
    return ServiceErrorCode.INTERNAL_ERROR;
};

/**
 * The statuses this table covers explicitly. Exposed so guards can assert
 * against the real table instead of restating it — a restated list is one that
 * can agree with itself while both halves are wrong.
 */
export const MAPPED_HTTP_STATUSES: readonly number[] =
    Object.keys(HTTP_STATUS_TO_ERROR_CODE).map(Number);

/**
 * Reasons of a 409 business refusal that the wire reports under their own
 * `error.code` instead of the generic `ALREADY_EXISTS` (HOS-3195).
 *
 * `ALREADY_EXISTS` says "this thing is already there". A paused venue, a full
 * guest list or a closed cancel window are not that, so the client would read
 * the wrong cause from the code alone. The service keeps `ALREADY_EXISTS`
 * (its callers and tests branch on it); only the transport renames the code,
 * and `reason` / `details.reason` still carry the same machine identifier.
 *
 * Deliberately NOT here: `DUPLICATE_REQUEST`, `ALREADY_MEMBER` and
 * `ALREADY_REGISTERED`, which really are "already exists".
 */
const BUSINESS_REFUSAL_CODE_REASONS: ReadonlySet<string> = new Set([
    VENUE_RESERVATION_REASONS.NO_AVAILABILITY,
    VENUE_RESERVATION_REASONS.INVALID_TRANSITION,
    VENUE_RESERVATION_REASONS.TOO_LATE_TO_CANCEL,
    VENUE_RESERVATION_REASONS.TOO_EARLY_TO_MARK,
    VENUE_RESERVATION_REASONS.RESERVATIONS_DISABLED,
    VENUE_RESERVATION_REASONS.PENDING_LIMIT_REACHED,
    VENUE_RESERVATION_REASONS.HAS_CONFIRMED_RESERVATIONS,
    VENUE_RESERVATION_REASONS.GROUP_FULL,
    VENUE_RESERVATION_REASONS.BIRTHDAY_NOT_AVAILABLE,
    VENUE_RESERVATION_REASONS.BIRTHDAY_MIN_PARTY,
    VENUE_RESERVATION_REASONS.BIRTHDAY_DAY_NOT_VALID,
    VenueGuestListErrorReasonEnum.LIST_FULL,
    VenueGuestListErrorReasonEnum.LIST_CLOSED,
    VenueGuestListErrorReasonEnum.EVENT_HAS_ACTIVE_ENTRIES,
    'CANCEL_WINDOW_CLOSED',
    // HOS-1040: departure reservations share the venue reasons above and add three.
    'CAPACITY_BELOW_CONFIRMED',
    'HAS_ACTIVE_RESERVATIONS',
    'DEPARTURE_STARTED',
    VENUE_EVENT_REMINDER_TOO_LATE_REASON
]);

/**
 * Commercial proposal reasons the wire answers with 422 instead of 400
 * (HOS-3273). Kept out of {@link BUSINESS_REFUSAL_CODE_REASONS}: that set
 * renames the code, and these keep `VALIDATION_ERROR`.
 */
const UNPROCESSABLE_PROPOSAL_REASONS: ReadonlySet<string> = new Set(PROPOSAL_UNPROCESSABLE_REASONS);

/** `VALIDATION_ERROR` reasons that are business refusals: 422, not a malformed request. */
const UNPROCESSABLE_VALIDATION_REASONS: ReadonlySet<string> = new Set([
    'PRIVATE_PLAN_VERSION_NOT_ALLOWED',
    // HOS-2211, administrative action 28.
    'PRIVATE_PLAN_BASE_VERTICAL_MISMATCH',
    'PRIVATE_PLAN_BASE_HAS_ROLE',
    'PRIVATE_PLAN_COMPLEMENT_NOT_APPLICABLE',
    'PRIVATE_PLAN_INVALID_VALUES',
    'AGREEMENT_TOURIST_VIP_REDUNDANT',
    // The other two refusals of an agreement authorization that are not a malformed request.
    'AGREEMENT_AMOUNT_OUT_OF_RANGE',
    'AGREEMENT_GRACE_NOT_BELOW_CYCLE',
    'AGREEMENT_LINE_NOT_PRIVATE',
    'AGREEMENT_LINE_NOT_CURRENT',
    'AGREEMENT_NO_LINES',
    'AGREEMENT_CUSTOMER_UNAVAILABLE',
    'AGREEMENT_VERSION_NO_CHANGE',
    'AGREEMENT_PROVIDER_REJECTED_AMOUNT',
    'PAYER_EMAIL_REQUIRED'
]);

/**
 * Reasons of a well-formed request the server cannot act on: 422, keeping `VALIDATION_ERROR`
 * (HOS-3829). The service has a single code for these and for a bad shape, which is a 400.
 */
const UNPROCESSABLE_REASONS: ReadonlySet<string> = new Set([
    'DIRECT_EMAIL_GROUP_EMPTY',
    'DIRECT_EMAIL_GROUP_TOO_LARGE'
]);

/** Resolve transport overrides for specific typed service refusals in either error handler. */
export function resolveServiceErrorOverride(error: {
    readonly code: ServiceErrorCode;
    readonly reason?: string;
}):
    | { readonly statusCode: 422; readonly code: string }
    | { readonly statusCode: 409; readonly code: string }
    | undefined {
    if (
        error.code === ServiceErrorCode.VALIDATION_ERROR &&
        error.reason !== undefined &&
        UNPROCESSABLE_VALIDATION_REASONS.has(error.reason)
    ) {
        return { statusCode: 422, code: ServiceErrorCode.VALIDATION_ERROR };
    }
    if (
        error.code === ServiceErrorCode.VALIDATION_ERROR &&
        error.reason === 'SEND_MODE_NOT_AVAILABLE'
    ) {
        return { statusCode: 422, code: error.reason };
    }
    if (
        error.code === ServiceErrorCode.VALIDATION_ERROR &&
        error.reason !== undefined &&
        (UNPROCESSABLE_PROPOSAL_REASONS.has(error.reason) ||
            UNPROCESSABLE_REASONS.has(error.reason))
    ) {
        return { statusCode: 422, code: error.code };
    }
    if (
        error.code === ServiceErrorCode.ALREADY_EXISTS &&
        error.reason !== undefined &&
        BUSINESS_REFUSAL_CODE_REASONS.has(error.reason)
    ) {
        return { statusCode: 409, code: error.reason };
    }
    return undefined;
}
