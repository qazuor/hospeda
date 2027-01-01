export enum ServiceErrorCode {
    /** Input validation failed */
    VALIDATION_ERROR = 'VALIDATION_ERROR',
    /** Entity not found */
    NOT_FOUND = 'NOT_FOUND',
    /** User is not authenticated */
    UNAUTHORIZED = 'UNAUTHORIZED',
    /** User is not authorized to perform the action */
    FORBIDDEN = 'FORBIDDEN',
    /** Authorization step 2: email verification required (HTTP 403). */
    EMAIL_NOT_VERIFIED = 'EMAIL_NOT_VERIFIED',
    /** Unexpected internal error */
    INTERNAL_ERROR = 'INTERNAL_ERROR',
    /** Entity or assignment already exists */
    ALREADY_EXISTS = 'ALREADY_EXISTS',
    /** Invalid pagination parameters provided */
    INVALID_PAGINATION_PARAMS = 'INVALID_PAGINATION_PARAMS',
    /**
     * Method is not implemented.
     * Use this code for public service methods that are stubs or not yet implemented.
     * Always return this error via the homogeneous pipeline (runWithLoggingAndValidation).
     */
    NOT_IMPLEMENTED = 'NOT_IMPLEMENTED',
    /** External service or dependency is not available or not configured */
    SERVICE_UNAVAILABLE = 'SERVICE_UNAVAILABLE',
    /** Service method called without required configuration */
    CONFIGURATION_ERROR = 'CONFIGURATION_ERROR',
    /** Per-user quota limit exceeded (e.g. USER tag quota) */
    QUOTA_EXCEEDED = 'QUOTA_EXCEEDED',
    /**
     * Plan-based usage limit reached (e.g. MAX_ACCOMMODATIONS, MAX_PHOTOS_PER_ACCOMMODATION).
     * Used by the API-layer limit enforcement middlewares (`enforce*Limit`) when the
     * user has hit the cap defined by their current plan. Distinct from QUOTA_EXCEEDED
     * which models a per-user soft cap unrelated to a billing plan.
     */
    LIMIT_REACHED = 'LIMIT_REACHED',
    /**
     * Plan-based entitlement not granted (e.g. CAN_USE_RICH_DESCRIPTION).
     * Used by the API-layer entitlement enforcement middlewares (`gate*`) when the
     * user's current plan does not include the entitlement required by the action.
     */
    ENTITLEMENT_REQUIRED = 'ENTITLEMENT_REQUIRED',
    /**
     * Upstream payment-provider returned an unexpected error response.
     * Maps to HTTP 502 Bad Gateway. The `details` field may carry a `retryAfter`
     * hint (seconds) when the provider includes one in its error response.
     */
    PROVIDER_ERROR = 'PROVIDER_ERROR',
    /**
     * Upstream payment-provider is throttling requests (rate-limit hit on our
     * side against the provider). Maps to HTTP 503 Service Unavailable. The
     * `details` field may carry a `retryAfter` hint (seconds).
     */
    PROVIDER_RATE_LIMITED = 'PROVIDER_RATE_LIMITED',
    /**
     * Upstream payment-provider did not respond within the configured timeout.
     * Maps to HTTP 504 Gateway Timeout. The `details` field may carry a
     * `retryAfter` hint (seconds) for client-side back-off.
     */
    PROVIDER_TIMEOUT = 'PROVIDER_TIMEOUT',
    /**
     * The billing plan targeted by the operation has been disabled (retired).
     * Maps to HTTP 410 Gone — the resource existed but is no longer available.
     * Clients should treat this as a permanent condition and not retry without
     * selecting a different plan.
     */
    PLAN_DISABLED = 'PLAN_DISABLED',
    /**
     * The requested entity existed but has been (soft-)deleted and is permanently
     * gone. Maps to HTTP 410 Gone — distinct from NOT_FOUND (404, never existed).
     * Emitted on public reads of a soft-deleted accommodation/post/venue/
     * experience so crawlers and LLM fetchers deindex the URL fast instead of
     * treating it as a transient 404. Clients should not retry.
     */
    GONE = 'GONE',

    /**
     * The current-password field on a change-password request does not match
     * the account's stored credential. Maps to HTTP 400.
     *
     * A domain code rather than a reuse of VALIDATION_ERROR because the client
     * (`ChangePasswordForm.client.tsx`) branches on this exact code to attach
     * the error to the `currentPassword` field with a localized message,
     * instead of painting the server's raw English text (HOS-612).
     */
    PASSWORD_INCORRECT = 'PASSWORD_INCORRECT',

    // -----------------------------------------------------------------------
    // Host-trade benefit usage + reviews (HOS-376 §7.5)
    //
    // These are domain codes rather than reuses of NOT_FOUND / FORBIDDEN /
    // ALREADY_EXISTS because the spec's acceptance criteria name the CODE in the
    // response ("responde 403 DECLARATION_BLOCKED"), so it has to reach the
    // client intact. A generic FORBIDDEN plus a detail field would leave the UI
    // unable to tell "you already reviewed this provider" from "you never used
    // their benefit" — two refusals with completely different next steps.
    // -----------------------------------------------------------------------

    /**
     * The email a provider typed does not resolve to a host. Maps to HTTP 404.
     *
     * Deliberately explicit rather than opaque: a typo is the most common way
     * this path fails, and hiding it behind a generic answer makes the provider
     * wait out a thirty-day pending row that was never going to resolve.
     */
    HOST_NOT_FOUND = 'HOST_NOT_FOUND',

    /** A PENDING usage already exists for this (provider, host) pair. HTTP 409. */
    USAGE_PENDING_EXISTS = 'USAGE_PENDING_EXISTS',

    /** A standing rejection blocks this provider from declaring on this host. HTTP 403. */
    DECLARATION_BLOCKED = 'DECLARATION_BLOCKED',

    /** The provider crossed the rejection threshold and may not declare. HTTP 403. */
    DECLARATION_SUSPENDED = 'DECLARATION_SUSPENDED',

    /** Reviewing requires a confirmed usage with that provider first. HTTP 403. */
    NO_CONFIRMED_USAGE = 'NO_CONFIRMED_USAGE',

    /** The actor owns the listing they are trying to review. HTTP 403. */
    SELF_REVIEW_FORBIDDEN = 'SELF_REVIEW_FORBIDDEN',

    /**
     * The actor owns the listing they are declaring a usage on. HTTP 403.
     *
     * The sibling of {@link SELF_REVIEW_FORBIDDEN}, one step earlier in the
     * flow. Reviewing already required not owning the listing, but declaring did
     * not — so an owner could open a usage on himself. It could never be
     * confirmed (neither side is offered the button), leaving an unresolvable
     * PENDING row, and declaring is the step that feeds `confirmedUsesCount` and
     * `distinctHostsCount`: the two numbers the directory ranks providers by.
     */
    SELF_USAGE_FORBIDDEN = 'SELF_USAGE_FORBIDDEN',

    /** This host already reviewed this provider; one client, one voice. HTTP 409. */
    REVIEW_ALREADY_EXISTS = 'REVIEW_ALREADY_EXISTS',

    /**
     * The provider listing is revoked, so it accepts no new usages or reviews.
     * Maps to HTTP 422 — the request was well-formed and the listing still
     * exists (a revoked row is kept, unlike a deleted one), but its state makes
     * the action meaningless.
     */
    PROVIDER_REVOKED = 'PROVIDER_REVOKED',

    /**
     * A price alert was requested for an accommodation that has no price
     * («Precio a consultar»), so there is nothing to drop (HOS-2671). Maps to
     * HTTP 422: the request is well-formed and the listing exists, but its state
     * makes the action meaningless. Not `VALIDATION_ERROR` (400), which is
     * reserved for malformed input.
     */
    PRICE_ALERT_NO_PRICE = 'PRICE_ALERT_NO_PRICE',

    /**
     * New self-service paid signups are paused platform-wide by an admin
     * (`platform_settings['billing.paidSignupsFreeze']`, HOS-1749). Maps to HTTP 409 — the request
     * is well-formed and the caller is allowed to make it; it conflicts with
     * the platform's current state, and the same request succeeds once the
     * freeze is lifted. A domain code rather than a reuse of ALREADY_EXISTS so
     * the client can tell "signups are paused" from "you already subscribed",
     * which have opposite next steps.
     */
    NEW_PAID_SIGNUPS_FROZEN = 'NEW_PAID_SIGNUPS_FROZEN',
    ADDON_PURCHASES_FROZEN = 'ADDON_PURCHASES_FROZEN',
    /** FAQ draft generation is only available for unanswered or unclassified questions. */
    FAQ_DRAFT_NOT_ELIGIBLE = 'FAQ_DRAFT_NOT_ELIGIBLE',
    /**
     * A provider-trade catalog row (group or category) cannot be deleted
     * because it is still in use (HOS-919): a group with non-deleted
     * categories, or a category linked to a non-deleted provider. Maps to HTTP
     * 409. A domain code rather than ALREADY_EXISTS so the admin UI can show
     * the "deactivate it instead" hint on this exact code.
     */
    CATEGORY_IN_USE = 'CATEGORY_IN_USE',

    /**
     * A partner type cannot be deactivated or soft-deleted because at least
     * one non-deleted partner still uses it (HOS-2336). Maps to HTTP 409. The
     * error details carry the partner `count`.
     */
    PARTNER_TYPE_IN_USE = 'PARTNER_TYPE_IN_USE',

    /**
     * A WhatsApp link review request is no longer `PENDING` (HOS-2939 AC-15):
     * another admin resolved it, or the owner unlinked meanwhile and it became
     * `SUPERSEDED`. Maps to HTTP 409; the spec names the code.
     */
    LINK_REVIEW_NOT_PENDING = 'LINK_REVIEW_NOT_PENDING',

    /**
     * The caller is a sandbox (demo) account (`users.is_sandbox_account`,
     * HOS-2184): it may read what its session allows but may not change
     * anything outside a minimal allowlist, and nothing it does may become
     * public or reach a third party. Maps to HTTP 403. An account-state refusal
     * (step 2 of the error contract), not a permission one: the response is the
     * same whatever permissions the account holds.
     */
    SANDBOX_ACCOUNT_READ_ONLY = 'SANDBOX_ACCOUNT_READ_ONLY',

    // -----------------------------------------------------------------------
    // Multi-unit accommodations — complexes & hotels (HOS-55)
    //
    // Registered in one pass so later work-units only throw, never re-edit the
    // error table. None of these are thrown yet: the feature flag stays off and
    // common listings keep their current behaviour.
    // -----------------------------------------------------------------------

    /** The listing `version` is stale; the caller must re-read. HTTP 409. `details: { currentVersion }`. */
    STALE_VERSION = 'STALE_VERSION',
    /** A unit of the same listing already uses this name. HTTP 409. `details: { name }`. */
    UNIT_NAME_TAKEN = 'UNIT_NAME_TAKEN',
    /** Moving to SINGLE would discard units without an explicit confirmation. HTTP 409. `details: { unitCount }`. */
    UNITS_WOULD_BE_DISCARDED = 'UNITS_WOULD_BE_DISCARDED',
    /** The listing category forbids the groups it already has. HTTP 409. `details: { groupNames }`. */
    FAMILY_INCOMPATIBLE_GROUPS = 'FAMILY_INCOMPATIBLE_GROUPS',
    /** Removing a required field from a published group. HTTP 409. `details: { missing }`. */
    PUBLISHED_UNIT_REQUIREMENT = 'PUBLISHED_UNIT_REQUIREMENT',
    /** Publishing a unit of a listing that is not published. HTTP 409. `details: { status }`. */
    LISTING_NOT_PUBLISHED = 'LISTING_NOT_PUBLISHED',
    /** The unit/group still has future occupancy. HTTP 409. `details: { ranges, total, occupancyToken }`. */
    UNIT_HAS_FUTURE_OCCUPANCY = 'UNIT_HAS_FUTURE_OCCUPANCY',
    /** Manually blocking dates that are already taken. HTTP 409. `details: { units: [{ unitId, dates }] }`. */
    UNIT_DATES_TAKEN = 'UNIT_DATES_TAKEN',
    /** The same calendar is already connected to another unit. HTTP 409. `details: { unitName, listingName }`. */
    CALENDAR_ALREADY_CONNECTED = 'CALENDAR_ALREADY_CONNECTED',

    /** Changing the category of a listing that is already published. HTTP 409. */
    FAMILY_LOCKED = 'FAMILY_LOCKED',
    /** Removing the last operative unit would leave a published listing with none visible. HTTP 409. */
    LAST_OPERATIVE_UNIT = 'LAST_OPERATIVE_UNIT',
    /** The conversion is not ACCEPTED yet. HTTP 409. */
    CONVERSION_NOT_ACCEPTED = 'CONVERSION_NOT_ACCEPTED',
    /** The conversion changed since it was read and went back to PREPARED. HTTP 409. */
    CONVERSION_STALE = 'CONVERSION_STALE',
    /** The conversion was already applied. HTTP 409. */
    CONVERSION_ALREADY_APPLIED = 'CONVERSION_ALREADY_APPLIED',
    /** Applying the conversion requires a plan that covers units. HTTP 409. */
    CONVERSION_PLAN_REQUIRED = 'CONVERSION_PLAN_REQUIRED',

    /** Publishing a unit that is missing required data. HTTP 422. `details: { units: [{ missing }] }`. */
    UNIT_INCOMPLETE = 'UNIT_INCOMPLETE',
    /** Writing a derived field to a value different from its units. HTTP 422. `details: { fields, editPath }`. */
    DERIVED_FROM_UNITS = 'DERIVED_FROM_UNITS',
    /** The listing exceeded the unit/group cap. HTTP 422. `details: { max }`. */
    UNIT_COUNT_EXCEEDED = 'UNIT_COUNT_EXCEEDED',
    /** A unit class that does not fit the listing category. HTTP 422. `details: { allowed }`. */
    TYPE_NOT_ALLOWED_FOR_FAMILY = 'TYPE_NOT_ALLOWED_FOR_FAMILY',
    /** A group whose currency differs from the listing's. HTTP 422. `details: { currency }`. */
    UNIT_CURRENCY_MISMATCH = 'UNIT_CURRENCY_MISMATCH',
    /** The keep_selection map is invalid. HTTP 422. `details: { limitKey, reason }`. */
    KEEP_SELECTION_INVALID = 'KEEP_SELECTION_INVALID',
    /** One or more source listings cannot be converted. HTTP 422. `details: { reason }`. */
    CONVERSION_SOURCES_INVALID = 'CONVERSION_SOURCES_INVALID',

    /** A multiple-unit listing calendar needs a unit. HTTP 422. */
    UNIT_REQUIRED = 'UNIT_REQUIRED',
    /** Creating groups on a listing that has no units. HTTP 422. */
    FAMILY_HAS_NO_UNITS = 'FAMILY_HAS_NO_UNITS',
    /** The multi-unit feature is off for this account. HTTP 422. */
    FAMILY_NOT_AVAILABLE = 'FAMILY_NOT_AVAILABLE',
    /** Selling beds outside a hotel. HTTP 422. */
    BED_SALE_REQUIRES_HOTEL = 'BED_SALE_REQUIRES_HOTEL',
    /** A photo of a unit group or of a common area cannot be the listing cover. HTTP 422. */
    UNIT_PHOTO_CANNOT_BE_COVER = 'UNIT_PHOTO_CANNOT_BE_COVER',
    /** Importing our own calendar export. HTTP 422. */
    CALENDAR_SELF_IMPORT = 'CALENDAR_SELF_IMPORT',
    /** Querying with a group that does not belong to the listing. HTTP 422. */
    UNIT_GROUP_NOT_IN_LISTING = 'UNIT_GROUP_NOT_IN_LISTING',
    /** The conversion sources do not share the destination address. HTTP 422. */
    CONVERSION_ADDRESS_MISMATCH = 'CONVERSION_ADDRESS_MISMATCH',
    /** The conversion sources do not share one currency. HTTP 422. */
    CONVERSION_CURRENCY_MISMATCH = 'CONVERSION_CURRENCY_MISMATCH',

    /**
     * The calendar connection exists but is inactive (soft-disconnected): the
     * admin panel retry refuses to run it (HOS-3819). Maps to HTTP 409 — the
     * row is there, the action makes no sense on it as it stands.
     */
    CALENDAR_CONNECTION_INACTIVE = 'CALENDAR_CONNECTION_INACTIVE'
}
