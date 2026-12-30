/**
 * Shared types for the web API client.
 * Maps to the standard response shapes from @repo/schemas.
 */

import type { AccommodationFamily, LocationExceptionOwnerView, UnitNoun } from '@repo/schemas';
import type { ListingPolicyValues } from '../listing/listing-policies';
import type { MediaAttribution } from '../media';

/** Pagination metadata returned by list endpoints */
export interface PaginationMeta {
    readonly page: number;
    readonly pageSize: number;
    readonly total: number;
    readonly totalPages: number;
    readonly hasNextPage: boolean;
    readonly hasPreviousPage: boolean;
}

/** Standard paginated response from list endpoints */
export interface PaginatedResponse<T> {
    readonly items: readonly T[];
    readonly pagination: PaginationMeta;
}

/** Standard API success response wrapper */
export interface ApiSuccessResponse<T> {
    readonly success: true;
    readonly data: T;
    readonly metadata?: {
        readonly timestamp: string;
        readonly requestId?: string;
        readonly version?: string;
    };
}

/** Standard API error response */
export interface ApiErrorResponse {
    readonly success: false;
    readonly error: {
        readonly code: string;
        readonly message: string;
        /**
         * Optional machine-readable reason emitted unconditionally by
         * `ServiceError`'s 4th constructor arg. More specific than `code`
         * (e.g. `code: 'ALREADY_EXISTS'` + `reason: 'SUBSCRIPTION_CANCEL_PENDING'`);
         * `translateApiError` prefers it when mapping to a localized message.
         */
        readonly reason?: string;
        readonly details?: unknown;
        /**
         * List of missing/invalid field names, sent as a SIBLING of
         * `code`/`message` (NOT nested under `details`) by
         * `LISTING_INCOMPLETE` 422 responses — e.g.
         * `POST /protected/{venues,experiences}/:id/start-subscription`
         * (HOS-166 §7.1). `resolveListingCompleteness`'s `missing` vocabulary.
         */
        readonly missing?: readonly string[];
    };
    readonly metadata?: {
        readonly timestamp: string;
        readonly requestId?: string;
    };
}

/** API client error with status and structured info */
export interface ApiError {
    readonly status: number;
    readonly message: string;
    readonly code?: string;
    /**
     * Machine-readable reason forwarded from the API error body. Preferred over
     * `code` by `translateApiError` for the most specific localized message.
     */
    readonly reason?: string;
    readonly details?: unknown;
    /**
     * List of missing/invalid field names carried by a `LISTING_INCOMPLETE`
     * 422 error body (sibling of `code`/`message`, see {@link ApiErrorResponse}).
     * Undefined for every other error shape.
     */
    readonly missing?: readonly string[];
}

/** Result type for API calls: either success data or error */
export type ApiResult<T> =
    | {
          readonly ok: true;
          readonly data: T;
          /**
           * Present (and `true`) only when the API answered successfully but
           * marked the answer `Cache-Control: no-store` (HOS-2009). For the
           * public venue and experience reads that is the degraded state: the
           * owner's effective set could not be resolved, so paid sections were
           * withheld. A page that renders such a payload must not let the edge
           * cache it; see `markResponseDegradedFromApi`.
           */
          readonly degraded?: true;
      }
    | { readonly ok: false; readonly error: ApiError };

/** Common query parameters for list endpoints */
export interface ListParams {
    readonly page?: number;
    readonly pageSize?: number;
    readonly q?: string;
    readonly sort?: string;
    readonly order?: 'asc' | 'desc';
    readonly [key: string]: string | number | boolean | undefined;
}

/**
 * Host dashboard data for the HostDashboard React island.
 * Transformed from the API response by `transformHostDashboard`.
 */
export interface HostDashboardData {
    readonly propertySummary: {
        readonly total: number;
        readonly published: number;
        readonly draft: number;
    };
    readonly planInfo: {
        readonly name: string;
        readonly status: string;
        /** Exact subscription status (`ACTIVE`, `GRACE_PERIOD`, ...), `null` from an older API. */
        readonly subscriptionStatus: string | null;
        /** ISO end of service for a scheduled cancellation. */
        readonly serviceEndsAt: string | null;
        readonly isTrial: boolean;
    } | null;
    /** `true` when the API could not read the plan, so `planInfo: null` is "unknown" (HOS-2543). */
    readonly planUnavailable: boolean;
    readonly unreadCount: number;
    readonly quickActions: ReadonlyArray<{
        readonly label: string;
        readonly href: string;
        readonly icon: string;
    }>;
}

// ---------------------------------------------------------------------------
// Host Analytics Types (SPEC-207)
// ---------------------------------------------------------------------------

/** A single accommodation's view counts over the selected window */
export interface AccommodationViewsItem {
    readonly accommodationId: string;
    readonly name: string;
    readonly total: number;
    readonly unique: number;
}

/** Accommodation views data (per-property, ranked) for the ViewsWidget */
export interface AccommodationViewsData {
    readonly window: '7d' | '30d';
    readonly items: readonly AccommodationViewsItem[];
}

/** A single data point in the daily view-count series (SPEC-207) */
export interface HostViewDailySeriesPoint {
    /** Calendar date in 'YYYY-MM-DD' format */
    readonly date: string;
    /** Deduplicated total visits across all owned accommodations for this day */
    readonly total: number;
}

/** Daily view-count series for the host (gap-filled, oldest → newest) */
export interface HostViewDailySeriesData {
    /** Rolling window echoed from the request: '7d' or '30d' */
    readonly window: '7d' | '30d';
    /** One entry per calendar day — exactly 7 or 30 items */
    readonly items: readonly HostViewDailySeriesPoint[];
}

/** A single accommodation's bookmark count for the FavoritesWidget */
export interface FavoritesBreakdownItem {
    readonly accommodationId: string;
    /** Display name (resolved from id→name map); falls back to slug when name is unknown */
    readonly name: string;
    readonly bookmarkCount: number;
}

/** Favorites breakdown per accommodation (ranked, desc by bookmarkCount) */
export interface FavoritesBreakdownData {
    readonly items: readonly FavoritesBreakdownItem[];
}

/** Response rate KPI data */
export interface ResponseRateData {
    readonly responseRatePct: number;
    readonly avgResponseTimeMinutes: number | null;
}

/** Single month's inquiry count */
export interface InquiryTrendMonth {
    readonly month: string;
    readonly count: number;
}

/** Monthly inquiry trend data for the InquiryTrendWidget */
export interface InquiryTrendData {
    readonly months: readonly InquiryTrendMonth[];
}

/** Market comparison item per accommodation */
export interface MarketComparisonItem {
    readonly accommodationId: string;
    readonly accommodationName: string;
    readonly accommodationType: string;
    readonly destinationName: string | null;
    readonly yourRating: number | null;
    readonly yourReviews: number;
    readonly destinationAvgRating: number | null;
    readonly yourPrice: number | null;
    readonly destinationAvgPrice: number | null;
}

/** Market comparison data for the MarketComparisonWidget */
export interface MarketComparisonData {
    readonly items: readonly MarketComparisonItem[];
}

// ---------------------------------------------------------------------------
// Accommodation Editor Types (SPEC-208)
// ---------------------------------------------------------------------------

/**
 * Editable accommodation data for the web editor form.
 *
 * Includes all fields the host can edit via the protected PATCH endpoint.
 * The PATCH schema (`AccommodationUpdateHttpSchema`) is a `.partial()` of the
 * create schema, so every field is optional in the payload.
 *
 * NOTE: `summary` is in the domain schema but NOT in the HTTP PATCH schema.
 * The SSR page reads it from the GET response (full domain object); the form
 * displays it but the PATCH cannot persist it yet. This will be resolved when
 * the HTTP schema is extended (Phase B). For now, the field is editable in
 * the UI but excluded from the PATCH payload.
 */
export interface AccommodationEditData {
    /**
     * HOS-55 (read-only): set only for a complex or hotel. A common listing carries
     * none of these three, so its editor payload is the one it always had.
     */
    readonly family?: AccommodationFamily;
    /** HOS-55 (read-only): the owner's word for the units. */
    readonly unitNoun?: UnitNoun | null;
    /** HOS-55 (read-only): the publish gate's answer to «is some unit ready». */
    readonly hasReadyUnit?: boolean;
    readonly id: string;
    readonly slug: string;
    /** The listing's publication state (`PublicationStatusEnum`, HOS-1641). */
    readonly publicationStatus: string;
    /** Owner's user id; lets the editor tell the owner from staff. Empty when absent. */
    readonly ownerId: string;
    readonly name: string;
    readonly summary: string;
    readonly description: string;
    readonly type: string;
    readonly destinationId: string;
    readonly latitude: number | null;
    readonly longitude: number | null;
    /** Exact street address (G7 smoke, H-117). Maps to `location.street`. */
    readonly street: string;
    /** Exact street number (G7 smoke, H-117). Maps to `location.number`. */
    readonly number: string;
    /** Floor (G7 smoke, H-117). Maps to `location.floor`. */
    readonly floor: string;
    /** Apartment / unit (G7 smoke, H-117). Maps to `location.apartment`. */
    readonly apartment: string;
    /**
     * HOS-1810 (read-only): another PUBLISHED listing of the same owner holds this
     * address, so this draft cannot be published. Never part of the PATCH diff.
     */
    readonly locationDuplicate?: boolean;
    /**
     * HOS-2192 (read-only): the owner's side of the location exception, the
     * latest request for the address the listing has now. Never part of the PATCH diff.
     */
    readonly locationException?: LocationExceptionOwnerView;
    readonly maxGuests: number | null;
    readonly bedrooms: number | null;
    readonly bathrooms: number | null;
    readonly beds: number | null;
    /**
     * House rules (HOS-2060), as stored. The minimum stay is
     * `policies.minNights` (a publish requirement, edited on the
     * capacity/pricing page); the rest are edited by the Policies panel of the
     * services page. Each page PATCHes only the policy keys it owns.
     */
    readonly policies: ListingPolicyValues;
    readonly basePrice: number | null;
    readonly currency: string | null;
    readonly isAvailable: boolean;
    readonly isFeatured: boolean;
    /**
     * HOS-929: billing-derived sibling of `isFeatured` (SPEC-292, renamed
     * SPEC-309 OQ-3). Holding EITHER flag means the listing is currently
     * featured — the editor's addon upsell reads both to decide whether to
     * show at all, since featuring is now automatic (no owner toggle).
     */
    readonly featuredByEntitlement: boolean;
    readonly amenityIds: readonly string[];
    /**
     * HOS-2058: declared relation attributes per linked amenity, keyed by
     * amenity id. An amenity with nothing declared has no entry (NULL on the
     * relation row). Entries for amenities that get unchecked stay here so
     * re-checking restores them; only checked amenities are ever sent.
     */
    readonly amenityAttributes: Readonly<Record<string, AmenityAttributeValue>>;
    readonly featureIds: readonly string[];
    // Phase B: contact info (flat HTTP fields mapped to ContactInfoSchema)
    readonly phone: string;
    readonly whatsapp: string;
    /** Optional landline (HOS-2042). Maps to `contactInfo.workPhone`. */
    readonly landlinePhone: string;
    readonly email: string;
    readonly website: string;
    // Phase B: social networks (flat HTTP fields mapped to SocialNetworkSchema)
    readonly facebookUrl: string;
    readonly instagramUrl: string;
    readonly twitterUrl: string;
    readonly linkedinUrl: string;
    readonly tiktokUrl: string;
    readonly youtubeUrl: string;
    /**
     * SEO title override (G7 smoke, H-121). Maps to `seo.title`. Empty string
     * when unset. Only ever applied on the `es` locale by the public detail
     * page (`pickLocalizedSeo`) — the editor's SEO section surfaces this.
     */
    readonly seoTitle: string;
    /** SEO description override (G7 smoke, H-121). Maps to `seo.description`. */
    readonly seoDescription: string;
    /**
     * What the public detail page publishes as the search-result TITLE while
     * `seoTitle` is empty (HOS-792). Read-only — the editor shows it, never
     * sends it.
     *
     * It is NOT `name`, and that distinction is the whole reason this field
     * exists. `name` here is the raw column; the public page resolves
     * `nameI18n ?? name` for the `es` locale, and `resolveI18nText` cross-falls
     * `es → en → pt`, so an accommodation whose `nameI18n` carries only English
     * publishes the English title. The editor showing `name` would then be
     * naming a value that never reaches Google.
     *
     * Empty when the accommodation has no usable name yet (a fresh draft), in
     * which case the editor announces no default rather than an empty one.
     */
    readonly seoTitleDefault: string;
    /**
     * What the public detail page publishes as the search-result DESCRIPTION
     * while `seoDescription` is empty (HOS-792). Resolved from
     * `summaryI18n ?? summary` — the SUMMARY, not the name. See
     * {@link AccommodationEditData.seoTitleDefault} for why it is stored
     * separately from `summary`.
     */
    readonly seoDescriptionDefault: string;
    /**
     * Embedded videos (G7 smoke, H-121). Maps to the read-composed
     * `media.videos` field (HOS-372: the domain column is `videos`, `media` is
     * assembled on the way out). Written via the SAME field on PATCH
     * (`media: { videos }`) — see `VideoSection.client.tsx`.
     */
    readonly videos: readonly AccommodationVideoEntry[];
}

/**
 * One embedded video, as the editor's video section reads/writes it.
 *
 * Mirrors `HttpVideoSchema` (`@repo/schemas`): only `url` is required.
 */
export interface AccommodationVideoEntry {
    readonly url: string;
    readonly caption?: string;
    readonly description?: string;
}

/**
 * Image stored in an accommodation's media field.
 *
 * Shared between the photo section component and the API transform layer.
 * Only `url` is required — publicId/width/height come from Cloudinary upload
 * responses and are preserved for display/dedup purposes.
 */
export interface MediaImage {
    readonly url: string;
    readonly publicId: string;
    readonly width: number;
    readonly height: number;
}

/**
 * A media row returned by the relational accommodation_media endpoints.
 *
 * Extends `MediaImage` with the DB `id` (UUID) required to call the
 * per-operation granular endpoints (remove, set-featured). The `isFeatured`
 * flag indicates whether this row is the designated featured (portada) image.
 *
 * SPEC-204: this replaces the old JSONB-embedded `MediaImage` shape for all
 * photo-editor operations that need to persist to the DB.
 */
export interface AccommodationMediaItem {
    /** Database UUID — required for removeMedia / setFeaturedMedia calls. */
    readonly id: string;
    readonly url: string;
    readonly publicId: string;
    readonly caption: string | undefined;
    /** Longer photo description (HOS-125 — correctable via updateMedia). */
    readonly description: string | undefined;
    readonly alt: string | undefined;
    /**
     * Photo credit written by the host, or carried in from a stock import
     * (H-125). Read back into the metadata panel every time it opens, so an
     * existing credit is corrected rather than silently overwritten.
     */
    readonly attribution: MediaAttribution | undefined;
    readonly width?: number;
    readonly height?: number;
    readonly isFeatured: boolean;
    /**
     * Moderation state of the row (`APPROVED`, `PENDING`, `REJECTED`). Absent on
     * an SSR placeholder. Only an approved photo takes a public gallery slot, so
     * the over-cap marking reads it (HOS-2495).
     */
    readonly moderationState?: string;
}

/**
 * Amenity item for the editor's multi-checkbox group.
 * Fetched from the public amenities/features endpoint.
 *
 * SPEC-266: the `name` column was removed from the catalog API. Display
 * labels are now resolved via `@repo/i18n` using the `slug` as the key:
 *   - Amenities: `accommodations.amenityNames.<slug>`
 *   - Features:  `accommodations.featureNames.<slug>`
 *
 * `slug` is the canonical identifier for i18n label resolution.
 */
/** Whether a linked amenity is for the guest only or shared (HOS-2058). */
export type AmenityScopeValue = 'private' | 'shared';

/** Whether a linked amenity is available all year or only in season (HOS-2058). */
export type AmenityAvailabilityValue = 'year_round' | 'seasonal';

/**
 * Relation attributes the owner declared for one linked amenity (HOS-2058).
 * `null` = not declared; the public page shows no badge for it.
 */
export interface AmenityAttributeValue {
    readonly scope: AmenityScopeValue | null;
    readonly availability: AmenityAvailabilityValue | null;
    /**
     * HOS-2084: "Con cargo extra" (`is_optional` on the relation row, sent as
     * `extraCharge`). `undefined` = never touched, which the API reads as "keep
     * the stored value"; an explicit `false` clears it.
     */
    readonly extraCharge?: boolean;
}

export interface AmenityData {
    readonly id: string;
    /** Catalog slug — used as the i18n key for label resolution (SPEC-266). */
    readonly slug: string;
    readonly category: string | null;
    /**
     * Catalog `is_featured` flag (HOS-2061): the picker lists featured items
     * first. Optional so fixtures that predate it keep compiling; absent reads
     * as not featured.
     */
    readonly isFeatured?: boolean;
    /** Catalog `display_weight` (1-100, default 50): featured ordering (HOS-2061). */
    readonly displayWeight?: number;
}

/**
 * Destination item for the editor's destination select.
 * Fetched from the public destinations endpoint.
 */
export interface DestinationData {
    readonly id: string;
    readonly name: string;
    readonly path: string;
}

// ---------------------------------------------------------------------------
// Accommodation Translation Types (SPEC-212)
// ---------------------------------------------------------------------------

/**
 * Per-field i18n values for the accommodation translatable fields.
 * Each field holds the three supported locale values.
 * `null` means the locale has no content stored for that field.
 */
export interface I18nFieldValues {
    readonly es: string | null;
    readonly en: string | null;
    readonly pt: string | null;
}

/**
 * Translation data of an accommodation editor page.
 *
 * HOS-2658: the read-only TranslationPanel that used to render it is gone (the
 * shared ListingTranslationsSection reads the translations endpoint instead);
 * the translations page still uses this to decide whether it redirects to the hub.
 *
 * Carries the raw i18n content for each translatable field so the panel can
 * determine which locales already have content and which are missing without
 * touching or polluting `AccommodationEditData` (which drives the PATCH diff).
 *
 * @see transformAccommodationTranslations
 */
export interface AccommodationTranslationData {
    readonly name: TranslatableFieldStatus;
    readonly summary: TranslatableFieldStatus;
    readonly description: TranslatableFieldStatus;
    /**
     * `null` when the owning host's plan does not include rich description.
     *
     * The API omits the whole premium pair in that case, so the panel hides the
     * row entirely instead of showing one that can never fill in. This is why the
     * field is nullable rather than just carrying empty values: "the plan does not
     * include it" and "the plan includes it but nothing is written yet" need
     * different UI, and only the presence of the KEY tells them apart.
     */
    readonly richDescription: TranslatableFieldStatus | null;
}

/**
 * One translatable field's state, as the accommodation editor reasons about it
 * (BETA-199).
 *
 * The i18n values alone are not enough to decide whether a field is missing a
 * translation. An accommodation that was never translated has NO `*I18n` content
 * at all — its source text lives in the plain column until `persistTranslations`
 * runs for the first time. Deriving "nothing to translate here" from an empty
 * `locales.es` would therefore write off every field of every never-translated
 * accommodation, which is precisely the heuristic BETA-199 rules out.
 *
 * So the plain column travels alongside: it is the canonical Spanish source, and
 * the API's `loadTranslatableFields` reads exactly this pair to decide what it
 * can translate.
 */
export interface TranslatableFieldStatus {
    /** Per-locale i18n content. `null` for a locale with nothing stored. */
    readonly locales: I18nFieldValues;
    /** The plain column — the canonical Spanish source. */
    readonly plain: string | null;
}

// ---------------------------------------------------------------------------
// Owner Promotions Types (SPEC-205)
// ---------------------------------------------------------------------------

/** Discount type for an owner promotion */
export type OwnerPromotionDiscountType = 'percentage' | 'fixed' | 'free_night';

/** Tourist-audience tier an owner promotion is scoped to (HOS-21). */
export type OwnerPromotionTouristAudience = 'plus' | 'vip';

/** Lifecycle state for an owner promotion */
export type OwnerPromotionLifecycleState = 'ACTIVE' | 'DRAFT' | 'ARCHIVED' | string;

/**
 * Owner promotion item returned by the protected owner-promotions endpoint.
 * Dates are kept as ISO strings (consistent with how transforms.ts handles
 * date coercion — the raw API returns ISO strings, and web components work
 * with string representations).
 */
export interface OwnerPromotionData {
    readonly id: string;
    readonly slug: string;
    readonly ownerId: string;
    readonly entityType: 'accommodation' | 'venue' | 'experience';
    readonly entityId: string | null;
    readonly title: string;
    readonly description: string | null;
    readonly discountType: OwnerPromotionDiscountType;
    readonly discountValue: number;
    readonly minNights: number | null;
    readonly validFrom: string;
    readonly validUntil: string | null;
    readonly maxRedemptions: number | null;
    readonly currentRedemptions: number;
    readonly lifecycleState: OwnerPromotionLifecycleState;
    readonly touristAudience: OwnerPromotionTouristAudience;
    /** HOS-2589 D-8: when the «Solo VIP» pause stopped it (the plan lost the key); else null. */
    readonly vipPausedAt?: string | null;
    readonly createdAt: string;
    readonly updatedAt: string;
}

/**
 * Input for creating an owner promotion.
 * Omits server-managed fields (id, currentRedemptions, audit, lifecycleState).
 * slug is optional — the server generates one if not provided.
 */
export interface OwnerPromotionCreateInput {
    readonly slug?: string;
    readonly accommodationId?: string | null;
    readonly title: string;
    readonly description?: string | null;
    readonly discountType: OwnerPromotionDiscountType;
    readonly discountValue: number;
    readonly minNights?: number | null;
    readonly validFrom: string;
    readonly validUntil?: string | null;
    readonly maxRedemptions?: number | null;
    readonly touristAudience?: OwnerPromotionTouristAudience;
}

/**
 * Input for updating an owner promotion.
 * All fields are optional (partial update via PUT replaces provided fields).
 */
export interface OwnerPromotionUpdateInput {
    readonly slug?: string;
    readonly accommodationId?: string | null;
    readonly title?: string;
    readonly description?: string | null;
    readonly discountType?: OwnerPromotionDiscountType;
    readonly discountValue?: number;
    readonly minNights?: number | null;
    readonly validFrom?: string;
    readonly validUntil?: string | null;
    readonly maxRedemptions?: number | null;
    readonly touristAudience?: OwnerPromotionTouristAudience;
}

// ---------------------------------------------------------------------------
// Editor own-content list types (HOS-374 Phase 2 2C-1)
// ---------------------------------------------------------------------------

/**
 * The platform's moderation verdict on the author's own content.
 * Mirrors `ModerationStatusEnum` (`@repo/schemas`) as a string union so
 * `lib/api/` stays free of a runtime dependency on the schemas package.
 */
export type EditorContentModerationState = 'PENDING' | 'APPROVED' | 'REJECTED';

/**
 * The author's own publish switch. Independent of `moderationState`: the two
 * must never be collapsed into one "draft/published" boolean (HOS-374 §7.6.1;
 * `PublicationSection` renders them as separate statuses).
 */
export type EditorContentVisibility = 'PUBLIC' | 'PRIVATE' | 'RESTRICTED';

/** The content's workflow stage, independent of moderation and visibility. */
export type EditorContentLifecycleState = 'DRAFT' | 'ACTIVE' | 'ARCHIVED';

/**
 * Card data for one of the authenticated user's own posts
 * (`/mi-cuenta/publicaciones`). Transformed from the raw
 * `GET /protected/posts` item by `transformPostEditCard`.
 */
export interface PostEditListItem {
    readonly id: string;
    readonly slug: string;
    readonly title: string;
    readonly moderationState: EditorContentModerationState;
    readonly visibility: EditorContentVisibility;
    readonly lifecycleState: EditorContentLifecycleState;
    readonly updatedAt: string;
}

/**
 * Card data for one of the authenticated user's own events
 * (`/mi-cuenta/eventos`). Transformed from the raw
 * `GET /protected/events` item by `transformEventEditCard`.
 */
export interface EventEditListItem {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly moderationState: EditorContentModerationState;
    readonly visibility: EditorContentVisibility;
    readonly lifecycleState: EditorContentLifecycleState;
    readonly updatedAt: string;
    /** ISO start / end of the event; empty string when the payload has none. */
    readonly startDate: string;
    readonly endDate: string;
    readonly datePrecision: 'EXACT' | 'MONTH';
    /** City of the event location's destination; empty string when unknown. */
    readonly cityName: string;
}

/**
 * One of the author's own posts, loaded for the editor at
 * `/mi-cuenta/publicaciones/[id]/editar` (HOS-374 Phase 2 2C-2). Transformed
 * from the raw `GET /protected/posts/:id` payload by `transformPostEditDetail`.
 *
 * A superset of {@link PostEditListItem}: the same three state columns plus the
 * editable body. `media` is absent — post media stays in a JSONB blob and is
 * out of scope until slice 2D.
 */
/**
 * One of the author's own events, loaded for the editor at
 * `/mi-cuenta/eventos/[id]/editar` (HOS-374 Phase 2 2C-3). Transformed from the
 * raw `GET /protected/events/:id` payload by `transformEventEditDetail`.
 *
 * Only the fields the PATCH can actually persist are carried, plus the read-only
 * context the page renders (organizer/location names, date precision). See
 * `event-edit-data.ts` for why the rest of `EventUpdateHttpSchema` is absent.
 */
export interface EventEditDetail {
    readonly id: string;
    /** Server-derived at create time and immutable here; shown read-only. */
    readonly slug: string;
    readonly name: string;
    readonly description: string;
    readonly category: string;
    /** ISO timestamp, or `null` when the API sent none. */
    readonly startDate: string | null;
    /** ISO timestamp, or `null` when the event has no end. */
    readonly endDate: string | null;
    /**
     * `'EXACT'` (a known day) or `'MONTH'` (only the month is known — the day
     * component of `startDate` is a placeholder). HOS-280.
     */
    readonly datePrecision: 'EXACT' | 'MONTH';
    /** Display name of the organizer, when the relation was loaded. */
    readonly organizerName: string | null;
    /** Display name of the location, when the relation was loaded. */
    readonly locationName: string | null;
    readonly moderationState: EditorContentModerationState;
    readonly visibility: EditorContentVisibility;
    readonly lifecycleState: EditorContentLifecycleState;
}

export interface PostEditDetail {
    readonly id: string;
    /** Server-derived at create time and immutable here; shown read-only. */
    readonly slug: string;
    readonly title: string;
    readonly summary: string;
    readonly content: string;
    readonly category: string;
    /** `null` when the API sent no value — never defaulted to a number here. */
    readonly readingTimeMinutes: number | null;
    /** `null` when the post relates to no destination. */
    readonly relatedDestinationId: string | null;
    readonly moderationState: EditorContentModerationState;
    readonly visibility: EditorContentVisibility;
    readonly lifecycleState: EditorContentLifecycleState;
}
