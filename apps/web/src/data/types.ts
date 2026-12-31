/**
 * @file types.ts
 * @description Shared TypeScript interfaces for web mock data and component props.
 *
 * These interfaces mirror the real API transform shapes defined in
 * `apps/web/src/lib/api/transforms.ts` (and the future web equivalent).
 * They are used throughout the homepage and other static sections that
 * consume mock/seed data before the live API is wired up.
 *
 * All fields are `readonly` to prevent accidental mutation of shared data.
 */

import type {
    AccommodationPublicUnitFields,
    ExperiencePromoBadge,
    VenuePromoBadge
} from '@repo/schemas';
import type { ListingPolicyValues } from '../lib/listing/listing-policies';
import type { MediaAttribution } from '../lib/media';
import type { I18nTextLike } from '../lib/resolve-i18n-text';
import type { SeoOverride } from '../lib/seo';
import type { VenueNightInfoData } from '../lib/venue/night-info';
import type { PublicDimensionRatings } from '../lib/venue/review-dimensions-view';
import type { VenueBirthdayBenefitView } from '../lib/venue-reservations/birthday-benefit';

// Re-export UI types from split file for backward compatibility
export type {
    ArticleCardBaseProps,
    ArticleRelatedEntity,
    FeatureItemData,
    HomepageConfig,
    PartnerData,
    ReviewCardData,
    StatItemData
} from './types-ui';

// ---------------------------------------------------------------------------
// Shared sub-types
// ---------------------------------------------------------------------------

/**
 * Amenity or feature item extracted from an accommodation relation join.
 *
 * Used in {@link AccommodationCardData} for the `amenities` and `features`
 * arrays. Matches the `CardAmenityFeature` interface from `transforms.ts`.
 *
 * @example
 * ```ts
 * const amenity: CardAmenityFeature = {
 *   key: 'wifi',
 *   label: 'WiFi gratuito',
 *   icon: 'WifiHigh',
 *   displayWeight: 10,
 * };
 * ```
 */
export interface CardAmenityFeature {
    /** Unique slug/key identifying this amenity or feature. */
    readonly key: string;
    /** Human-readable label shown in the UI. */
    readonly label: string;
    /** Optional Phosphor icon name (e.g. `'WifiHigh'`). */
    readonly icon?: string;
    /** Display priority (higher = more important, range 1-100). Defaults to 50. */
    readonly displayWeight?: number;
}

/**
 * Price display information for accommodation cards.
 *
 * The `amount` field stores the raw value in centavos (integer).
 * Divide by 100 for display, or pass directly to `formatPrice()`.
 *
 * Matches the `CardPrice` interface from `transforms.ts`.
 *
 * @example
 * ```ts
 * const price: CardPrice = {
 *   amount: 1500000, // ARS 15.000,00
 *   currency: 'ARS',
 *   period: 'noche',
 * };
 * ```
 */
export interface CardPrice {
    /** Price in centavos (integer). Divide by 100 for display. */
    readonly amount: number;
    /** ISO 4217 currency code (e.g. `'ARS'`, `'USD'`). */
    readonly currency: string;
    /** Billing period label (e.g. `'noche'`, `'semana'`). */
    readonly period: string;
}

/** One group of identical units on a card (HOS-55). */
export interface CardUnitGroup {
    readonly name: string;
    /** Formatted price. Absent when the group has none. */
    readonly priceLabel?: string;
    /** "por cama", only when the group is sold by the bed. */
    readonly priceUnitLabel?: string;
}

/** What a card says about the units of a complex or hotel, as text ready to draw (HOS-55). */
export interface CardUnits {
    /** "Complejo, 12 cabañas" or "Hotel, 20 habitaciones". */
    readonly badgeLabel: string;
    /** Up to 3 groups, in the owner's order. They replace the summary. */
    readonly groups: readonly CardUnitGroup[];
    /** Formatted "Desde" price. Absent when no group has a price. */
    readonly priceLabel?: string;
    /** "/noche", or "/noche por cama" when the cheapest group is sold by the bed. */
    readonly priceUnitLabel: string;
    /** "por cama", when the cheapest group is sold by the bed. For a price without "/noche". */
    readonly bedLabel?: string;
    /** "Hasta 48 personas combinando cabañas", when no unit fits the people searched for. */
    readonly combinedLabel?: string;
}

/**
 * Simple city/state location for accommodation cards.
 *
 * Matches the `CardLocation` interface from `transforms.ts`.
 */
export interface CardLocation {
    /** City name (e.g. `'Concepción del Uruguay'`). */
    readonly city: string;
    /** State/province name (e.g. `'Entre Ríos'`). */
    readonly state: string;
}

// ---------------------------------------------------------------------------
// Entity card data
// ---------------------------------------------------------------------------

/**
 * Props for the AccommodationCard component.
 *
 * Produced by `toAccommodationCardProps()` in `transforms.ts` and consumed
 * directly by `AccommodationCard.astro`. Used in the homepage featured
 * accommodations section and the full listing page.
 *
 * @example
 * ```ts
 * const card: AccommodationCardData = {
 *   id: 'abc-123',
 *   slug: 'cabana-rio-verde',
 *   name: 'Cabaña Río Verde',
 *   summary: 'Hermosa cabaña frente al río.',
 *   type: 'cabin',
 *   featuredImage: { url: '/images/cabin.jpg', caption: 'Vista del río' },
 *   location: { city: 'Concepción del Uruguay', state: 'Entre Ríos' },
 *   price: { amount: 1500000, currency: 'ARS', period: 'noche' },
 *   averageRating: 4.7,
 *   reviewsCount: 32,
 *   isFeatured: true,
 * };
 * ```
 */
export interface AccommodationCardData {
    /** UUID or opaque identifier for the accommodation. */
    readonly id: string;
    /** URL-safe slug used to build the detail page path. */
    readonly slug: string;
    /** Display name shown in the card header. */
    readonly name: string;
    /** Short description shown below the name. */
    readonly summary: string;
    /** Accommodation type slug (e.g. `'hotel'`, `'cabin'`, `'apartment'`). */
    readonly type: string;
    /**
     * Featured image with Cloudinary-transformed URL and optional caption.
     * Components should use `featuredImage.url` as `src` and prefer
     * `featuredImage.caption ?? name` as `alt` text for accessibility.
     */
    readonly featuredImage: { readonly url: string; readonly caption?: string };
    /** City and state displayed in the location row. */
    readonly location: CardLocation;
    /** Optional nightly/weekly price. Absent when pricing is not published. */
    readonly price?: CardPrice;
    /** Average star rating (0–5). */
    readonly averageRating: number;
    /** Total number of reviews contributing to `averageRating`. */
    readonly reviewsCount: number;
    /** Whether this accommodation appears in featured/promoted slots. */
    readonly isFeatured: boolean;
    /**
     * SPEC-291: Whether this accommodation has been manually verified.
     * Drives the "Verificado" card badge. The owner's HAS_VERIFICATION_BADGE
     * entitlement gate is already applied server-side, so the frontend only
     * needs this flag to decide whether to render the badge.
     */
    readonly isVerified: boolean;
    /** ISO 8601 creation date. Used to derive "new" badge (< 30 days). */
    readonly createdAt?: string;
    /** Optional list of amenity items (wifi, pool, parking, …). */
    readonly amenities?: readonly CardAmenityFeature[];
    /** Optional list of extra feature items (pet-friendly, eco-certified, …). */
    readonly features?: readonly CardAmenityFeature[];
    /**
     * SPEC-095: City name derived from `cityDestination.name`. Empty string if
     * the API response did not carry a `cityDestination` projection.
     */
    readonly cityName?: string;
    /**
     * SPEC-095: Materialized destination path (e.g.
     * `/argentina/litoral/entre-rios/concepcion-del-uruguay`) used for SEO
     * breadcrumbs and `/destinos` deep links.
     */
    readonly cityPath?: string;
    /** SPEC-095: Slug of the city destination, used for `/destinos/{slug}` links. */
    readonly cityDestinationSlug?: string;
    /**
     * SPEC-097: Privacy-aware obfuscated coordinates for listing maps. Present
     * only when the accommodation has stored coordinates and the API returns
     * an obfuscated projection.
     */
    readonly approximateLocation?: {
        readonly lat: number;
        readonly lng: number;
        readonly radiusMeters: number;
    };
    /**
     * SPEC-098: Whether the current user has already favorited this accommodation.
     * Populated by a bulk-check API call on listing pages. Undefined for guests or
     * when the bulk-check was not performed (FavoriteButton single-check fallback
     * handles this case on mount).
     */
    readonly isFavorited?: boolean;
    /**
     * SPEC-098: Bookmark id when the entity is already favorited by the current user.
     * Required for explicit DELETE flows. Null when the entity is not yet favorited.
     * Undefined when no bulk-check was performed.
     */
    readonly favoriteBookmarkId?: string | null;
    /**
     * SPEC-098: Total public count of users who have bookmarked this accommodation.
     * Used by FavoriteButton's `pill` variant to render the count badge.
     * Undefined when not returned by the API endpoint.
     */
    readonly bookmarkCount?: number;
    /**
     * Total number of photos (gallery + featured fallback). Derived from
     * `media.gallery.length`; falls back to 1 when only `featuredImage` is
     * present, and 0 when the accommodation has no media at all so the card
     * can hide the photo-count badge.
     */
    readonly photoCount?: number;
    /**
     * F1: Whether the owning host has the AI chat assistant available on this
     * listing (owner-level AI_CHAT entitlement, resolved server-side on the
     * public list endpoint). Drives the "Chat IA" card badge. Undefined when the
     * API response did not enrich it.
     */
    readonly hasAiChat?: boolean;
    /** HOS-2589 D-6: at least one active «Para todos» promotion («Promo» badge). */
    readonly hasFreePromotion?: boolean;
    /** HOS-2589 D-6: at least one active «Solo VIP» promotion («VIP» badge). */
    readonly hasVipPromotion?: boolean;
    /** HOS-55: only in a complex or hotel. A common listing does not have the key. */
    readonly units?: CardUnits;
}

/**
 * Attraction item nested inside {@link DestinationCardData}.
 *
 * Represents a named point of interest (e.g. a natural park, historic site)
 * associated with a destination. Used to render icon chips on destination cards.
 */
export interface DestinationAttraction {
    /** Unique identifier for this attraction. */
    readonly id: string;
    /** Human-readable name of the attraction. */
    readonly name: string;
    /** Optional Phosphor icon name. */
    readonly icon?: string;
    /** Display priority (lower = shown first). */
    readonly displayWeight?: number;
}

/**
 * Gallery image item nested inside {@link DestinationCardData}.
 */
export interface DestinationGalleryImage {
    /** Absolute or root-relative URL for the gallery image. */
    readonly url: string;
    /** Optional alt/caption text for the image. */
    readonly caption?: string;
}

/**
 * Geographic coordinates nested inside {@link DestinationCardData}.
 */
export interface DestinationCoordinates {
    /** Latitude as a decimal string (e.g. `'-32.484'`). */
    readonly lat: string;
    /** Longitude as a decimal string (e.g. `'-58.234'`). */
    readonly long: string;
}

/**
 * Props for the DestinationCard component.
 *
 * Produced by `toDestinationCardProps()` in `transforms.ts` and consumed
 * by `DestinationCard.astro`. Used in the homepage destinations section
 * and the full destinations listing page.
 *
 * @example
 * ```ts
 * const card: DestinationCardData = {
 *   id: 'e3b0c442-98fc-4c14-9e32-82b3e4b6b6a2',
 *   slug: 'concepcion-del-uruguay',
 *   name: 'Concepción del Uruguay',
 *   summary: 'Ciudad histórica a orillas del río Uruguay.',
 *   featuredImage: { url: '/images/cdu.jpg', caption: 'Vista aérea del río' },
 *   accommodationsCount: 48,
 *   isFeatured: true,
 *   path: 'concepcion-del-uruguay',
 *   averageRating: 4.5,
 *   reviewsCount: 120,
 *   eventsCount: 15,
 * };
 * ```
 */
export interface DestinationCardData {
    /**
     * UUID identifier for the destination.
     * Required by FavoriteButton as `entityId` — must be a UUID, not a slug.
     * If the API response does not include `id`, the FavoriteButton will not
     * function correctly (a console warning is logged by the transform).
     */
    readonly id: string;
    /** URL-safe slug used to build the destination detail page path. */
    readonly slug: string;
    /** Display name of the destination. */
    readonly name: string;
    /** Short description shown on the card. */
    readonly summary: string;
    /**
     * Featured image with Cloudinary-transformed URL and optional caption.
     * Components should use `featuredImage.url` as `src` and prefer
     * `featuredImage.caption ?? name` as `alt` text for accessibility.
     */
    readonly featuredImage: { readonly url: string; readonly caption?: string };
    /** Total number of published accommodations in this destination. */
    readonly accommodationsCount: number;
    /** Whether this destination appears in featured/promoted slots. */
    readonly isFeatured: boolean;
    /**
     * Route path segment used when building destination URLs.
     * Usually equals `slug`, but may differ if the API uses a separate `path` field.
     */
    readonly path: string;
    /** Average star rating across all reviews for this destination (0–5). */
    readonly averageRating: number;
    /** Total number of reviews contributing to `averageRating`. */
    readonly reviewsCount: number;
    /** Number of published events associated with this destination. */
    readonly eventsCount: number;
    /** Optional list of named attractions / points of interest. */
    readonly attractions?: readonly DestinationAttraction[];
    /** Optional gallery images shown in a lightbox or carousel. */
    readonly gallery?: readonly DestinationGalleryImage[];
    /** Optional GPS coordinates for map rendering. */
    readonly coordinates?: DestinationCoordinates;
    /**
     * Optional rating breakdown by dimension.
     * Keys are dimension slugs (e.g. `'cleanliness'`), values are 0–5 scores.
     */
    readonly ratingDimensions?: Record<string, number>;
}

/**
 * Precision of an event's date fields (HOS-280).
 *
 * Mirrors `EventDatePrecisionEnum` from `@repo/schemas` as a plain string
 * union so web display types stay decoupled from backend schemas (per the
 * "no raw @repo/schemas in components" rule) while remaining structurally
 * compatible.
 *
 * - `'EXACT'` — day, month, and year are all known and meaningful.
 * - `'MONTH'` — only month and year are known; `start`/`end` still carry a
 *   full date for storage/sorting (day is a placeholder, always the 1st),
 *   but the day-of-month MUST be ignored by any UI rendering the date.
 */
export type EventDatePrecision = 'EXACT' | 'MONTH';

/**
 * Event date range nested inside {@link EventCardData}.
 */
export interface EventDateRange {
    /** Whether the source specifies a date without a start time. */
    readonly isAllDay?: boolean;
    /** ISO 8601 start date-time string. */
    readonly start: string;
    /** Optional ISO 8601 end date-time string. */
    readonly end?: string;
    /**
     * Date precision (HOS-280). Defaults to `'EXACT'` when absent — older
     * fixtures/tests that construct this object without `precision` keep
     * working unchanged.
     */
    readonly precision?: EventDatePrecision;
}

/**
 * Event venue location nested inside {@link EventCardData}.
 *
 * Matches the `EventLocation` interface from `transforms.ts`.
 */
export interface EventLocation {
    /** Name of the venue or place (e.g. `'Teatro 1º de Mayo'`). */
    readonly name: string;
    /** City where the event takes place. */
    readonly city: string;
}

/**
 * Props for the event card components.
 *
 * Produced by `toEventCardProps()` in `transforms.ts` and consumed
 * by `EventCardHorizontal.astro` and `EventCardFeatured.astro`.
 * Used in the homepage events section, the full events listing
 * page, and related-events sections on destination/accommodation
 * detail pages.
 *
 * @example
 * ```ts
 * const card: EventCardData = {
 *   id: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
 *   slug: 'festival-cosquin-rock-2026',
 *   name: 'Cosquín Rock 2026',
 *   summary: 'El festival de rock más importante de Argentina.',
 *   featuredImage: { url: '/images/cosquin-rock.jpg', caption: 'Escenario principal' },
 *   category: 'music',
 *   date: { start: '2026-02-14T18:00:00Z', end: '2026-02-15T02:00:00Z' },
 *   isFeatured: true,
 *   location: { name: 'Estadio Municipal', city: 'Cosquín' },
 * };
 * ```
 */
export interface EventCardData {
    /**
     * UUID identifier for the event.
     * Required by FavoriteButton as `entityId` — must be a UUID, not a slug.
     * If the API response does not include `id`, the FavoriteButton will not
     * function correctly (a console warning is logged by the transform).
     */
    readonly id: string;
    /** URL-safe slug used to build the event detail page path. */
    readonly slug: string;
    /** Display name of the event. */
    readonly name: string;
    /** Short description shown on the card. */
    readonly summary: string;
    /**
     * Featured image with Cloudinary-transformed URL and optional caption.
     * Components should use `featuredImage.url` as `src` and prefer
     * `featuredImage.caption ?? name` as `alt` text for accessibility.
     */
    readonly featuredImage: { readonly url: string; readonly caption?: string };
    /** Event category slug (e.g. `'music'`, `'cultural'`, `'food'`). */
    readonly category: string;
    /** Start and optional end date-time for the event. */
    readonly date: EventDateRange;
    /** Whether this event appears in featured/promoted slots. */
    readonly isFeatured: boolean;
    /** Optional venue location. Absent for online/virtual events. */
    readonly location?: EventLocation;
    /**
     * Optional event organizer. Absent when the API list endpoint does not
     * expand the organizer relation. Cards may surface `organizer.name`
     * as secondary meta.
     */
    readonly organizer?: { readonly name: string; readonly slug?: string };
    /**
     * SPEC-095: City name derived from `eventLocation.cityDestination.name`.
     * Empty string when the API response did not carry a `cityDestination`
     * projection or when the event has no eventLocation.
     */
    readonly cityName?: string;
    /** SPEC-095: Materialized destination path for SEO breadcrumbs. */
    readonly cityPath?: string;
    /** SPEC-095: Slug of the city destination, used for `/destinos/{slug}` links. */
    readonly cityDestinationSlug?: string;
    /**
     * SPEC-098: Whether the current user has already favorited this event.
     * Populated by a bulk-check API call on listing pages. Undefined for guests or
     * when the bulk-check was not performed (FavoriteButton single-check fallback
     * handles this case on mount).
     */
    readonly isFavorited?: boolean;
    /**
     * SPEC-098: Bookmark id when the entity is already favorited by the current user.
     * Required for explicit DELETE flows. Null when the entity is not yet favorited.
     * Undefined when no bulk-check was performed.
     */
    readonly favoriteBookmarkId?: string | null;
    /**
     * SPEC-098: Total public count of users who have bookmarked this event.
     * Used by FavoriteButton's `pill` variant to render the count badge.
     * Undefined when not returned by the API endpoint.
     */
    readonly bookmarkCount?: number;
}

/**
 * Props for the ArticleCard component.
 *
 * Produced by `toArticleCardProps()` in `transforms.ts` and consumed
 * by `ArticleCard.astro`. Used in the homepage blog section and
 * the full posts listing page.
 *
 * @example
 * ```ts
 * const card: ArticleCardData = {
 *   id: 'f47ac10b-58cc-4372-a567-0e02b2c3d479',
 *   slug: 'mejores-cabanas-entre-rios',
 *   title: 'Las 10 mejores cabañas de Entre Ríos',
 *   summary: 'Descubrí los rincones más hermosos del litoral.',
 *   featuredImage: { url: '/images/cabanas-er.jpg', caption: 'Cabaña a orillas del río' },
 *   category: 'travel',
 *   publishedAt: '2026-03-01T10:00:00Z',
 *   readingTimeMinutes: 7,
 *   authorName: 'Laura Méndez',
 *   isFeatured: true,
 * };
 * ```
 */
export interface ArticleCardData {
    /**
     * UUID identifier for the article/post.
     * Required by FavoriteButton as `entityId` — must be a UUID, not a slug.
     * If the API response does not include `id`, the FavoriteButton will not
     * function correctly (a console warning is logged by the transform).
     */
    readonly id: string;
    /** URL-safe slug used to build the post detail page path. */
    readonly slug: string;
    /** Display title of the blog post. */
    readonly title: string;
    /** Short excerpt or summary shown on the card. */
    readonly summary: string;
    /**
     * Featured image with Cloudinary-transformed URL and optional caption.
     * Components should use `featuredImage.url` as `src` and prefer
     * `featuredImage.caption ?? title` as `alt` text for accessibility.
     */
    readonly featuredImage: {
        readonly url: string;
        readonly caption?: string;
        /** Photo credit, normalised and scheme-checked by `extractFeaturedImage`. */
        readonly attribution?: MediaAttribution;
    };
    /** Post category slug (e.g. `'travel'`, `'food'`, `'tips'`). */
    readonly category: string;
    /** ISO 8601 publish date-time string. */
    readonly publishedAt: string;
    /** Estimated reading time in minutes. */
    readonly readingTimeMinutes: number;
    /** Display name of the post author. */
    readonly authorName: string;
    /** Optional URL for the author's avatar image. */
    readonly authorAvatar?: string;
    /** Whether this post appears in featured/promoted slots. */
    readonly isFeatured: boolean;
    /** Whether this post is classified as a news item. */
    readonly isNews?: boolean;
    /** Optional ISO 8601 expiration date. Present only on posts with a set expiry. */
    readonly expiresAt?: string;
    /** Optional list of tag slugs associated with the post. */
    readonly tags?: readonly string[];
    /**
     * SPEC-098: Whether the current user has already favorited this article/post.
     * Populated by a bulk-check API call on listing pages. Undefined for guests or
     * when the bulk-check was not performed (FavoriteButton single-check fallback
     * handles this case on mount).
     */
    readonly isFavorited?: boolean;
    /**
     * SPEC-098: Bookmark id when the entity is already favorited by the current user.
     * Required for explicit DELETE flows. Null when the entity is not yet favorited.
     * Undefined when no bulk-check was performed.
     */
    readonly favoriteBookmarkId?: string | null;
    /**
     * SPEC-098: Total public count of users who have bookmarked this article/post.
     * Used by FavoriteButton's `pill` variant to render the count badge.
     * Undefined when not returned by the API endpoint.
     */
    readonly bookmarkCount?: number;
}

// ---------------------------------------------------------------------------
// Accommodation detail page data
// ---------------------------------------------------------------------------

/** Amenity relation from accommodation join. */
export interface DetailAmenity {
    readonly amenityId: string;
    readonly name: string;
    readonly icon: string | null;
    readonly isOptional: boolean;
    readonly additionalCost: number | null;
    /** Display priority (higher = more important, range 1-100). Defaults to 50. */
    readonly displayWeight: number;
    /**
     * HOS-2058: declared scope of the relation. `null`/absent = not declared,
     * which renders no badge. Only the accommodation detail fills it.
     */
    readonly scope?: 'private' | 'shared' | null;
    /** HOS-2058: declared availability of the relation; `null`/absent = not declared. */
    readonly availability?: 'year_round' | 'seasonal' | null;
}

/** Feature relation from accommodation join. */
export interface DetailFeature {
    readonly featureId: string;
    readonly name: string;
    readonly icon: string | null;
    readonly hostReWriteName: string | null;
    readonly comments: string | null;
    /** Display priority (higher = more important, range 1-100). Defaults to 50. */
    readonly displayWeight: number;
    /**
     * HOS-2058: `FeatureCategoryEnum` value the grid groups by. `null`/absent =
     * not classified; a list with no classified feature renders flat.
     */
    readonly category?: string | null;
}

/** FAQ item from accommodation join. */
export interface DetailFaq {
    readonly id: string;
    readonly question: string;
    readonly answer: string;
    readonly category: string | null;
    /**
     * Locale the resolved `question`/`answer` text is actually in (HOS-117).
     * Set by the transforms from the FAQ's i18n fields with legacy-text fallback,
     * so consumers can declare an honest `inLanguage` on FAQPage JSON-LD instead
     * of blindly echoing the page locale. Absent on FAQs not routed through i18n.
     */
    readonly resolvedLocale?: 'es' | 'en' | 'pt';
}

/**
 * Type alias used by HostSection.astro.
 * Mirrors the `owner` field of {@link AccommodationDetailData}.
 */
export interface AccommodationOwnerData {
    readonly id: string;
    readonly name: string;
    readonly image: string | null;
    /** `null` when the API sent no join date: the UI then omits «Anfitrión desde». */
    readonly createdAt: string | null;
}

/**
 * Type alias used by AmenitiesGrid.astro.
 * Mirrors {@link DetailAmenity} — name has been pre-resolved to a plain string
 * by the transform layer (SPEC-172 PR4: amenity.name is an i18n object in the API).
 */
export type AccommodationAmenityItem = DetailAmenity;

/**
 * Type alias used by FeaturesGrid.astro.
 * Mirrors {@link DetailFeature} — name has been pre-resolved to a plain string
 * by the transform layer (SPEC-172 PR4: feature.name is an i18n object in the API).
 */
export type AccommodationFeatureItem = DetailFeature;

/**
 * Contact channels exposed on the accommodation public detail page (H-118).
 *
 * Deliberately NARROWER than the API's domain `contactInfo` shape — only the
 * fields the owner approved for public display (16/08; the optional landline was added by HOS-2042). `whatsapp` is
 * NOT here: it already renders through its own dedicated, entitlement-gated
 * flow (`hasWhatsapp` + the `WhatsAppContact` island, HOS-19), and duplicating
 * it in this narrow public projection would bypass that gate.
 */
export interface AccommodationContactInfo {
    readonly phone?: string;
    /** Optional landline (HOS-2042), from `contactInfo.workPhone`. */
    readonly landlinePhone?: string;
    readonly email?: string;
    readonly website?: string;
}

/**
 * Social network links exposed on the accommodation public detail page
 * (H-118). The API's `socialNetworks` carries more platforms (Twitter,
 * LinkedIn, TikTok, YouTube), but per owner decision (16/08) the detail page
 * surfaces only Facebook and Instagram.
 */
export interface AccommodationSocialNetworks {
    readonly facebook?: string;
    readonly instagram?: string;
}

/**
 * Typed data shape for the accommodation detail page.
 * Produced by `toAccommodationDetailPageProps()` in transforms.ts.
 */
export interface AccommodationDetailData {
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly summary: string;
    readonly description: string;
    readonly richDescription?: string | null;
    readonly type: string;
    readonly isFeatured: boolean;
    /**
     * SPEC-291: Whether this accommodation has been manually verified.
     * Drives the "Verificado" detail-header badge, gated server-side on the
     * owner's HAS_VERIFICATION_BADGE entitlement.
     */
    readonly isVerified: boolean;
    /**
     * HOS-19: Whether this accommodation carries a WhatsApp contact number
     * (`contactInfo.whatsapp`). Owner-derived and cache-safe — the number
     * itself is fetched per-viewer from the protected endpoint and gated by the
     * viewer's plan. This flag only decides whether the WhatsApp contact block
     * (or the upsell) renders at all on the detail page.
     */
    readonly hasWhatsapp: boolean;
    readonly createdAt: string;
    readonly averageRating: number;
    readonly reviewsCount: number;
    readonly featuredImage: string;
    /**
     * Author-written alternative text for the cover photo (H-125).
     * Absent when the owner never wrote one; consumers fall back to the
     * accommodation name.
     */
    readonly featuredImageAlt?: string;
    /** Caption of the cover photo (HOS-2132). Shown in the lightbox figcaption. */
    readonly featuredImageCaption?: string;
    /** Description of the cover photo (HOS-2132). Shown in the lightbox figcaption. */
    readonly featuredImageDescription?: string;
    /**
     * Photo credit for the cover image (H-125). Absent when the photo needs
     * none — most hosts photograph their own place.
     */
    readonly featuredImageAttribution?: MediaAttribution;
    readonly media: {
        readonly images: readonly string[];
        /**
         * Gallery items carrying the image URL plus optional caption,
         * description and alt metadata preserved from the API response.
         * Consumed by the full photo page and lightbox integrations; kept
         * alongside `images` for backward compatibility.
         *
         * `alt` and `caption` are NOT interchangeable (H-125): the caption is
         * display copy, the alt is what a screen reader announces.
         */
        readonly galleryItems: readonly {
            readonly url: string;
            readonly caption?: string;
            readonly description?: string;
            readonly alt?: string;
            /** Photo credit, when the photo is somebody else's work (H-125). */
            readonly attribution?: MediaAttribution;
        }[];
        /**
         * Video entries carrying the URL plus optional caption and description.
         * Aligned with `@repo/schemas` `VideoSchema` minus `moderationState`
         * (HOS-1022: read to filter — only `APPROVED` entries survive — then
         * dropped from the output, since it is irrelevant to the public read
         * once filtering is done). The transform also accepts a legacy
         * `string[]` payload (a bare URL, predating `moderationState`); those
         * entries are excluded rather than assumed approved (fail closed).
         */
        readonly videos: readonly {
            readonly url: string;
            readonly caption?: string;
            readonly description?: string;
        }[];
        /**
         * HOS-2033: the owner's own MP4. Present only when approved, ready and the owner
         * still holds the upload entitlement (decided by the API, never by the viewer).
         */
        readonly hostedVideo?: {
            readonly durationSeconds: number;
            readonly width: number;
            readonly height: number;
            readonly playbackUrl: string;
            readonly posterUrl: string;
        };
    };
    /**
     * SPEC-097 — Privacy-aware obfuscated coordinates for accommodation maps.
     * Present only when the API returns it (anonymous/public visitors).
     *
     * HOS-554: this is the ONLY coordinate a public page has. The exact
     * `location.coordinates` is stripped server-side for anyone who is not the
     * owner or an `ACCOMMODATION_LOCATION_EXACT_VIEW` holder, so a
     * `location: { lat, lng }` field used to sit here reading a path the public
     * payload never carries — permanently `null`, and mistakable for a live
     * value. It was removed rather than fixed: publishing the exact pin is the
     * thing SPEC-097 exists to prevent.
     */
    readonly approximateLocation?: {
        readonly lat: number;
        readonly lng: number;
        readonly radiusMeters: number;
    };
    readonly destination: {
        readonly id: string;
        readonly slug: string;
        readonly name: string;
    };
    readonly price: {
        readonly price: number | null;
        readonly currency: string | null;
        readonly priceFrom?: number;
        readonly priceTo?: number;
        readonly additionalFees: unknown;
        readonly discounts: unknown;
    } | null;
    readonly extraInfo: {
        readonly capacity: number | null;
        readonly bedrooms: number | null;
        readonly beds: number | null;
        readonly bathrooms: number | null;
    } | null;
    /**
     * House rules (HOS-2060): payment methods, pets, smoking, events,
     * check-in/out and stay length. `{}` when nothing is declared; an absent
     * key means "not informed", never "no".
     */
    readonly policies: ListingPolicyValues;
    readonly seo: {
        readonly title: string | null;
        readonly description: string | null;
    } | null;
    /**
     * H-118: phone/email/website the owner filled in via the contact editor.
     * Absent when the accommodation has none of the three set — the block
     * renders nothing rather than an empty card.
     */
    readonly contactInfo?: AccommodationContactInfo;
    /**
     * H-118: Facebook/Instagram links (subset of the API's full
     * `socialNetworks`, per owner decision). Absent when neither is set.
     */
    readonly socialNetworks?: AccommodationSocialNetworks;
    readonly owner: AccommodationOwnerData;
    readonly amenities: readonly DetailAmenity[];
    readonly features: readonly DetailFeature[];
    readonly faqs: readonly DetailFaq[];
    /**
     * HOS-55: the units and common areas of a complex or hotel, as the API answers them. Absent
     * for a common listing.
     */
    readonly units?: AccommodationPublicUnitFields;
}

// ---------------------------------------------------------------------------
// Event detail page data
// ---------------------------------------------------------------------------

/**
 * Gallery image for the event detail page.
 * Mirrors `GalleryImage` from ImageGallery.client.tsx but defined here
 * as the canonical type so components import from `@/data/types`, not from
 * the island file directly.
 */
export interface EventGalleryImage {
    /** Absolute or relative URL of the full-size image. */
    readonly url: string;
    /** Alt text for accessibility. */
    readonly alt: string;
    /** Optional caption shown in lightbox. */
    readonly caption?: string;
}

/**
 * Organizer contact info nested in {@link EventDetailData}.
 */
export interface EventOrganizerContact {
    readonly email?: string;
    readonly phone?: string;
    readonly website?: string;
}

/**
 * Organizer social networks nested in {@link EventDetailData}.
 */
export interface EventOrganizerSocial {
    readonly facebook?: string;
    readonly instagram?: string;
    readonly twitter?: string;
    readonly youtube?: string;
    readonly linkedin?: string;
}

/**
 * Organizer data nested in {@link EventDetailData}.
 */
export interface EventDetailOrganizer {
    readonly name: string;
    readonly slug?: string;
    readonly description?: string;
    readonly logo?: string;
    readonly contactInfo?: EventOrganizerContact;
    readonly socialNetworks?: EventOrganizerSocial;
}

/**
 * The event's author, as the byline on the detail page needs them (HOS-375 G-7).
 *
 * Distinct from {@link EventDetailOrganizer}: the organizer is who RUNS the
 * event, the author is the Hospeda contributor who wrote it up. Only the author
 * has a public author page at `/autores/<slug>/`.
 */
export interface EventDetailAuthor {
    readonly id: string;
    /**
     * Already resolved for display — the author's chosen `displayName` and
     * NOTHING else. There is deliberately no first+last-name fallback: an
     * author who never set a display name gets no byline rather than having
     * their legal name published on a page they never opted into. See
     * `EventAuthorPublicSchema`, which does not expose those fields at all.
     */
    readonly name: string;
    /**
     * `null` when the author row has no slug, which leaves the byline as plain
     * text: there is no author page to link to.
     */
    readonly slug: string | null;
}

/**
 * Rich pricing data for the event detail page.
 */
export interface EventDetailPricing {
    /** Flat price in the smallest currency unit (centavos for ARS). */
    readonly price?: number;
    /** Lower bound of a price range. */
    readonly priceFrom?: number;
    /** Upper bound of a price range. */
    readonly priceTo?: number;
    /** ISO 4217 currency code. Defaults to `'ARS'`. */
    readonly currency: string;
    /** Whether the event is free. When true, ignore all price fields. */
    readonly isFree: boolean;
    /** Early-bird price in centavos. Only show if deadline is in the future. */
    readonly earlyBirdPrice?: number;
    /** ISO 8601 deadline for early-bird pricing. */
    readonly earlyBirdDeadline?: string;
    /** Minimum group size to qualify for the group discount. */
    readonly groupDiscountThreshold?: number;
    /** Group discount percentage (e.g. 10 = 10%). */
    readonly groupDiscountPercent?: number;
    /** Price per group in centavos. */
    readonly pricePerGroup?: number;
}

/**
 * Location data for the event detail page.
 */
export interface EventDetailLocation {
    /** Venue or place name. */
    readonly name?: string;
    /** City where the event takes place. */
    readonly city?: string;
    /**
     * Full street address built from the individual components returned by
     * the API (`street`, `number`, `floor`, `apartment`).
     */
    readonly fullAddress?: string;
    /** GPS coordinates — `null` when not provided. */
    readonly coordinates: { readonly lat: number; readonly lng: number } | null;
}

/**
 * SEO metadata nested in {@link EventDetailData}.
 */
export interface EventSeoData {
    readonly title?: string;
    readonly description?: string;
    readonly keywords?: readonly string[];
}

/** Translated event SEO overrides (HOS-3170), keyed by en/pt. */
export interface EventSeoI18nData {
    readonly en?: SeoOverride;
    readonly pt?: SeoOverride;
}

/**
 * Typed data shape for the event detail page.
 * Produced by `toEventDetailProps()` in `transforms.ts`.
 */
export interface EventDetailData {
    // --- Identity ---
    readonly id: string;
    readonly slug: string;
    readonly name: string;
    readonly summary: string;
    readonly description: string;
    /** Raw HTML content from TipTap / markdown renderer. */
    readonly contentHtml?: string;
    readonly category: string;
    readonly isFeatured: boolean;
    /** Tag slugs associated with the event. */
    readonly tags: readonly string[];

    // --- Date ---
    readonly startDate: string;
    readonly endDate?: string;
    readonly isAllDay: boolean;
    /** Date precision (HOS-280). Defaults to `'EXACT'`. */
    readonly precision: EventDatePrecision;

    // --- Pricing ---
    readonly pricing: EventDetailPricing;

    // --- Media ---
    readonly featuredImage: {
        readonly url: string;
        readonly caption?: string;
        /** Photo credit, normalised and scheme-checked by `extractFeaturedImage`. */
        readonly attribution?: MediaAttribution;
    };
    readonly gallery: readonly EventGalleryImage[];

    // --- Location ---
    readonly location: EventDetailLocation;

    // --- Organizer ---
    readonly organizer?: EventDetailOrganizer;

    // --- Author (HOS-375 G-7) ---
    /** Absent when the API payload carries no author relation for the event. */
    readonly author?: EventDetailAuthor;

    // --- Event contact ---
    readonly contactEmail?: string;
    readonly contactPhone?: string;
    readonly contactWebsite?: string;

    // --- SEO ---
    readonly seo: EventSeoData;
    /**
     * Translated SEO overrides per locale (`seoI18n`, HOS-3170). Only en/pt;
     * the Spanish override is {@link EventDetailData.seo}.
     */
    readonly seoI18n: EventSeoI18nData;

    // --- Status flags ---
    readonly isCancelled: boolean;
    readonly isRescheduled: boolean;
    /** Whether the event start date is in the past. Computed by the transform. */
    readonly isPast: boolean;
    /** Schema.org EventStatus value. */
    readonly eventStatus: 'EventScheduled' | 'EventCancelled' | 'EventRescheduled';
}

// ---------------------------------------------------------------------------
// Venue card and detail data (SPEC-239)
// ---------------------------------------------------------------------------

/**
 * A single operating shift within a day: an open time and a close time, both
 * in `"HH:mm"` 24-hour format. Mirrors `ShiftSchema` from the venue/experience
 * opening-hours schema (`@repo/schemas`).
 */
export interface VenueOpeningHoursShift {
    /** Opening time string in `"HH:mm"` format. */
    readonly open: string;
    /** Closing time string in `"HH:mm"` format. */
    readonly close: string;
}

/**
 * Opening hours entry for a single day of the week.
 * Produced by the venue transform when `openingHours` is present on the API response.
 *
 * A day can carry MULTIPLE shifts (e.g. a restaurant open midday and again at
 * night), so `shifts` is an ordered array rather than a single open/close pair.
 */
export interface VenueOpeningHoursEntry {
    /** Whether the establishment is open on this day (has at least one shift). */
    readonly isOpen: boolean;
    /** Operating shifts for the day, in order. Empty when the day is closed. */
    readonly shifts: ReadonlyArray<VenueOpeningHoursShift>;
}

/**
 * Social networks map for a venue listing.
 * Mirrors the `socialNetworks` field from the `VenuePublicSchema`.
 *
 * NOTE (HOS-1076): `whatsapp` was removed from this shape. It was never part
 * of `SocialNetworkSchema` (the WRITE/READ shape backing the `socialNetworks`
 * JSONB column — see `packages/schemas/src/common/social.schema.ts`), so the
 * key can never be legitimately populated. Keeping it here was dead weight
 * that would have rendered an ungated WhatsApp number the instant anything
 * ever wrote that key into the JSONB column — venue's public schema
 * exposes no phone/WhatsApp channel by design. Do not re-add it; a gated
 * WhatsApp channel for venue belongs on its own dedicated path, mirroring
 * accommodation's `CAN_CONTACT_WHATSAPP_DISPLAY` entitlement.
 */
export interface VenueSocialNetworks {
    readonly facebook?: string | null;
    readonly instagram?: string | null;
    readonly twitter?: string | null;
    readonly youtube?: string | null;
    readonly tiktok?: string | null;
    readonly website?: string | null;
}

/**
 * Props for the VenueCard component (SPEC-239).
 *
 * Produced by `toVenueCardProps()` in `transforms.ts` and consumed by
 * the venue card component. Used on the listing page and any featured
 * venue sections.
 *
 * @example
 * ```ts
 * const card: VenueCardData = {
 *   id: 'abc-123',
 *   slug: 'la-parrilla-de-juan',
 *   name: 'La Parrilla de Juan',
 *   type: 'PARRILLA',
 *   summary: 'Las mejores carnes a la parrilla de la ciudad.',
 *   featuredImage: { url: '/images/parrilla.jpg', caption: 'Vista del salón' },
 *   destinationId: 'dest-uuid',
 *   destinationName: 'Concepción del Uruguay',
 *   priceRange: 'MID',
 *   averageRating: 4.5,
 *   reviewsCount: 28,
 *   isFeatured: true,
 *   openingHours: null,
 * };
 * ```
 */
export interface VenueCardData {
    /** UUID identifier for the venue listing. */
    readonly id: string;
    /** URL-safe slug used to build the detail page path. */
    readonly slug: string;
    /** Display name of the establishment. */
    readonly name: string;
    /** Venue type enum value (e.g. `'RESTAURANT'`, `'PARRILLA'`). */
    readonly type: string;
    /** Short description shown on the card. */
    readonly summary: string;
    /**
     * Featured image with URL and optional caption.
     * Components should use `featuredImage.url` as `src` and prefer
     * `featuredImage.caption ?? name` as `alt` text for accessibility.
     */
    readonly featuredImage: { readonly url: string; readonly caption?: string };
    /** UUID of the destination where the establishment is located. */
    readonly destinationId: string;
    /** Human-readable name of the destination (derived from API join). */
    readonly destinationName: string;
    /**
     * Slug of the destination (API join), used to link the header location line
     * to `/{lang}/destinos/{slug}/` (HOS-2579). Absent when the join carried none.
     */
    readonly destinationSlug?: string | null;
    /** Price tier enum value (`'BUDGET'` | `'MID'` | `'HIGH'` | `'PREMIUM'`). Null when not set. */
    readonly priceRange: string | null;
    /** Average star rating (0–5). */
    readonly averageRating: number;
    /** Total number of reviews contributing to `averageRating`. */
    readonly reviewsCount: number;
    /** Whether this listing appears in featured/promoted slots. */
    readonly isFeatured: boolean;
    /**
     * HOS-3048: Whether this listing has been manually verified. Drives the
     * "Verificado" badge. The owner's HAS_VERIFICATION_BADGE entitlement gate is
     * already applied server-side, so the frontend only reads this flag.
     */
    readonly isVerified: boolean;
    /** Presence-only promotion marker (HOS-2271). */
    readonly promoBadge?: VenuePromoBadge;
    /** Structured opening hours by day. Null when not configured by the owner. */
    readonly openingHours: Record<string, VenueOpeningHoursEntry> | null;
    /** ISO 8601 creation date. Used to derive "new" badge (< 30 days). */
    readonly createdAt?: string | null;
    /**
     * SPEC-098: Whether the current user has already favorited this venue listing.
     * Populated by a bulk-check API call on listing pages. Undefined for guests or
     * when the bulk-check was not performed (FavoriteButton single-check fallback
     * handles this case on mount).
     */
    readonly isFavorited?: boolean;
    /**
     * SPEC-098: Bookmark id when the entity is already favorited by the current user.
     * Required for explicit DELETE flows. Null when the entity is not yet favorited.
     * Undefined when no bulk-check was performed.
     */
    readonly favoriteBookmarkId?: string | null;
    /**
     * SPEC-098: Total public count of users who have bookmarked this venue listing.
     * Used by FavoriteButton's `pill` variant to render the count badge.
     * Undefined when not returned by the API endpoint.
     */
    readonly bookmarkCount?: number;
}

/**
 * One dish or drink on a food listing's structured carta (HOS-895 PR2).
 * Mirrors `VenueMenuItemPublic` (`@repo/schemas`) with only the fields
 * the public detail page renders.
 */
export interface VenueMenuItem {
    readonly id: string;
    readonly name: string;
    readonly description: string | null;
    /**
     * Localized name (HOS-1043), or `null`.
     *
     * `null` covers both "never translated" and "withheld server-side for a
     * plan that does not grant `multilingual_venue_menu`" — the API
     * decides, the renderer draws what it is given, the same collapse
     * {@link photoUrl} documents for its own gate.
     */
    readonly nameI18n: I18nTextLike | null;
    /** Localized description (HOS-1043), or `null`. Same collapse as {@link nameI18n}. */
    readonly descriptionI18n: I18nTextLike | null;
    /** Price in centavos, or `null` for "a consultar". */
    readonly priceCents: number | null;
    readonly isAvailable: boolean;
    /**
     * Delivery URL of the dish's photo (HOS-1045), or `null`.
     *
     * `null` covers THREE situations the page cannot and need not tell apart:
     * the venue attached no photo to this dish, the owner's current plan does
     * not grant `menu_item_photos`, or their plan no longer grants
     * `manage_venue_menu` (in which case the whole carta is withheld and
     * this field never arrives at all). The API decides; the renderer draws
     * what it is given.
     */
    readonly photoUrl: string | null;
    /** Alt text for {@link photoUrl}. `null` falls back to the dish's name. */
    readonly photoAlt: string | null;
}

/**
 * One course heading with its dishes (HOS-895 PR2). Mirrors
 * `VenueMenuSectionPublic` (`@repo/schemas`).
 */
export interface VenueMenuSection {
    readonly id: string;
    readonly name: string;
    readonly description: string | null;
    /** Localized heading (HOS-1043), or `null`. Same collapse as {@link VenueMenuItem.nameI18n}. */
    readonly nameI18n: I18nTextLike | null;
    /** Localized blurb (HOS-1043), or `null`. */
    readonly descriptionI18n: I18nTextLike | null;
    readonly items: readonly VenueMenuItem[];
}

/**
 * One dish on a food listing's menú del día (HOS-1041). Mirrors
 * `VenueDailySpecialPublic` (`@repo/schemas`) with only the fields the
 * public detail page renders.
 *
 * Deliberately carries NO `validFrom`/`validUntil`. Everything that reaches
 * this type has already been filtered by the API to the specials valid TODAY,
 * so the window is not a fact the page has any use for — and shipping it would
 * invite a component to re-derive the filter in the browser's timezone, which
 * is how the same day gets two different answers.
 */
export interface VenueDailySpecial {
    readonly id: string;
    readonly title: string;
    readonly description: string | null;
    /** Price in centavos, or `null` for "a consultar". */
    readonly priceCents: number | null;
}

/**
 * One entry on a venue's own agenda (HOS-1042) — live music night, happy
 * hour, the Tuesday deal. Mirrors `VenueEventPublic` (`@repo/schemas`)
 * with only the fields the public detail page renders.
 *
 * `date` and `weekday` are mutually exclusive per `recurrence`, exactly as the
 * schema enforces server-side: a `once` entry carries `date` and a `null`
 * `weekday`; a `weekly` entry carries `weekday` and a `null` `date`.
 */
export interface VenueEvent {
    readonly id: string;
    readonly title: string;
    readonly description: string | null;
    readonly recurrence: 'once' | 'weekly';
    /** `YYYY-MM-DD`, for a `once` entry; `null` for a `weekly` one. */
    readonly date: string | null;
    /** `0` (Sunday) … `6` (Saturday), for a `weekly` entry; `null` for a `once` one. */
    readonly weekday: number | null;
    /** `HH:MM`, local venue time. */
    readonly startTime: string;
    /** `HH:MM`, or `null` when the venue does not say. */
    readonly endTime: string | null;
    /** External «Comprar entrada» link (`https`), or `null` (HOS-2255). */
    readonly ticketUrl: string | null;
    /**
     * True when the venue is featured (HOS-2279). Computed by the API from the
     * venue, identical on every event of a venue. Never names a plan.
     */
    readonly isFeatured: boolean;
    /**
     * Day (`YYYY-MM-DD`, market zone) the owner suspended this event for, or
     * `null` (HOS-2269). Only the day: the public page decides whether it is
     * still the event's next occurrence, so nothing has to clear it.
     */
    readonly suspendedForDate: string | null;
}

/**
 * The public postal address of a venue (HOS-2189), as the detail page reads it.
 * Every member is a string; `''` means "not informed". Coordinates stay strings
 * because that is how the API stores them. The city is NOT part of it: it is
 * the destination's name.
 */
export interface VenueDetailLocation {
    readonly street: string;
    readonly number: string;
    readonly floor: string;
    readonly apartment: string;
    readonly lat: string;
    readonly long: string;
}

/**
 * Typed data shape for the venue detail page (SPEC-239).
 * Produced by `toVenueDetailPageProps()` in `transforms.ts`.
 *
 * Extends `VenueCardData` with fields only needed for the full detail view.
 */
/**
 * Business contact channels a venue publishes (HOS-2042). Mirrors
 * {@link ExperienceContactInfo}: never `homePhone`, personal fields or
 * `whatsapp`.
 */
export interface VenueContactInfo {
    /** Business email. */
    readonly workEmail?: string | null;
    /** Business landline. */
    readonly workPhone?: string | null;
    /** Main (mobile) phone. */
    readonly mobilePhone?: string | null;
    /** The business's own site. */
    readonly website?: string | null;
}

/**
 * WhatsApp button state of a venue's or an experience's public payload
 * (HOS-2256, HOS-2709). A number-free marker: the number is never in the public
 * payload, a signed-in visitor reads it from a protected endpoint.
 */
export type VenueWhatsappState = { readonly mode: 'LOGGED_IN_ONLY' };

export interface VenueDetailData extends VenueCardData {
    /** Structured postal address (HOS-2189). Null when the owner has not set one. */
    readonly location: VenueDetailLocation | null;
    /** Full plain-text description of the establishment. */
    readonly description: string;
    /** Optional rich-text (markdown) description (entitlement-gated). */
    readonly richDescription?: string | null;
    /**
     * Business contact channels the venue publishes (HOS-2042), narrowed by the
     * API to `workEmail`/`workPhone` (landline)/`mobilePhone`/`website`. `null`
     * when no usable channel is present.
     */
    readonly contactInfo?: VenueContactInfo | null;
    /**
     * State of the WhatsApp button (HOS-2256, HOS-2709), derived by the API
     * from the stored number. It never carries the number (an island asks a
     * protected endpoint). `null` when the venue shows no button.
     */
    readonly whatsapp?: VenueWhatsappState | null;
    /** External URL for the establishment's menu. Null when not provided. */
    readonly menuUrl?: string | null;
    /**
     * Delivery URL of an uploaded photo or PDF of the menu (HOS-895 PR2).
     * `null` both when nothing was uploaded AND when the owner's current plan
     * does not grant `manage_venue_menu` — the API withholds it live, so
     * the page cannot tell the two apart and does not need to.
     */
    readonly menuFileUrl?: string | null;
    /** Whether {@link menuFileUrl} is an image or a PDF. */
    readonly menuFileKind?: 'image' | 'pdf' | null;
    /**
     * The structured carta's sections, in order (HOS-895 PR2). Empty when the
     * venue typed none, OR when the owner's current plan does not grant the
     * entitlement — same withholding as {@link menuFileUrl}.
     */
    readonly menuSections?: readonly VenueMenuSection[];
    /**
     * The menú del día as it stands TODAY (HOS-1041). Empty when the venue is
     * offering nothing today, when every special's window has passed, OR when
     * the owner's current plan does not grant
     * `manage_venue_daily_special` — the API applies both the window
     * filter and the entitlement gate, so the page cannot tell the three apart
     * and does not need to.
     */
    readonly dailySpecials?: readonly VenueDailySpecial[];
    /**
     * The venue's own agenda, in order (HOS-1042). Empty/absent when the venue
     * has none, OR when the owner's current plan does not grant
     * `manage_venue_events` — same withholding as {@link menuSections}.
     */
    readonly venueEvents?: readonly VenueEvent[];
    /**
     * Approved linked videos (HOS-2258). Empty when the venue has none OR the
     * owner's plan does not grant `can_embed_video`: the API's trait projection
     * empties `media.videos`, and the page cannot tell the two apart.
     */
    readonly videos?: readonly {
        readonly url: string;
        readonly caption?: string;
        readonly description?: string;
    }[];
    /**
     * The `nightInfo` section (HOS-1849 / 4.5). Every field is `null` when the
     * section is not `available` — the API's projector removes them — so the
     * component renders nothing without asking about business lines.
     */
    readonly nightInfo?: VenueNightInfoData;
    /**
     * House rules (HOS-2060). The night-only keys (`minAge`, `dressCode`,
     * `dressCodeNote`) are also mapped into {@link nightInfo}; the API strips
     * them when that section is unavailable.
     */
    readonly policies?: ListingPolicyValues;
    /**
     * Public per-dimension review aggregates (HOS-1866 / 6.6). A missing key
     * means zero votes.
     */
    readonly rating?: PublicDimensionRatings;
    /**
     * Ids of the review dimensions that apply to this venue (HOS-3255). Absent on
     * an older cached payload, in which case the page offers no review form.
     */
    readonly reviewDimensions?: readonly string[];
    /**
     * HOS-2275: whether the page shows the "Reservar" button. The API publishes only this
     * boolean (never the plan or the capacity). `false` when absent: a payload cached
     * before the field existed shows no button.
     */
    readonly reservationsEnabled?: boolean;
    /**
     * HOS-2266: whether the page shows the «Seguir» and «Avisame» buttons. A bare boolean
     * published by the API (the owner's plan carries `venue_event_notifications` and the
     * venue is published), never the plan. `false` when absent: a payload cached before
     * the field existed shows no button.
     */
    readonly notificationsEnabled?: boolean;
    /** HOS-2275: the kinds the booking form offers (`TABLE` food, `VIP` nightlife). */
    readonly reservationKinds?: readonly ('TABLE' | 'VIP')[];
    /**
     * HOS-2277: whether the booking form offers "Es un grupo". A bare boolean published by
     * the API (reservations on, the venue accepts groups and its plan allows them); `false`
     * when absent so a payload cached before the field existed offers nothing.
     */
    readonly groupReservationsEnabled?: boolean;
    /**
     * HOS-2278: the birthday benefit "sign", resolved to the page locale; `null` when the venue
     * has none or the API withheld it. It renders the "Festejá tu cumple acá" block.
     */
    readonly birthdayBenefit?: VenueBirthdayBenefitView | null;
    /** Social network links provided by the owner. */
    readonly socialNetworks: VenueSocialNetworks | null;
    /** SEO metadata fields. */
    readonly seo: { readonly title: string | null; readonly description: string | null } | null;
    /** Tag slugs associated with the listing. */
    readonly tags?: readonly string[];
    /**
     * Amenities the owner ticked, catalog-joined (HOS-1072).
     *
     * Reuses {@link DetailAmenity} on purpose rather than declaring a venue/experience
     * twin: both verticals read the SAME `amenities` catalog as accommodations
     * and render through the same `AmenitiesGrid`, so `name` carries the slug
     * here too (SPEC-266). Empty when the payload carried none.
     */
    readonly amenities: readonly DetailAmenity[];
    /** Features the owner ticked, catalog-joined (HOS-1072). Empty when none. */
    readonly features: readonly DetailFeature[];
    /** FAQ items configured by the owner. */
    readonly faqs: readonly DetailFaq[];
    /** Public owner data from the users table JOIN. */
    readonly owner: {
        readonly id: string;
        readonly name: string | null;
        readonly image: string | null;
        readonly createdAt: string | null;
    } | null;
}

// ---------------------------------------------------------------------------
// Experience card and detail data (SPEC-240)
// ---------------------------------------------------------------------------

/**
 * Opening hours entry for a single day of the week.
 *
 * Experience listings reuse the venue structured-hours sub-system verbatim
 * (same `OpeningHoursSchema` source, same `OpeningHoursSection` renderer), so
 * this is an alias of {@link VenueOpeningHoursEntry} — multi-shift aware —
 * rather than a divergent copy.
 */
export type ExperienceOpeningHoursEntry = VenueOpeningHoursEntry;

/**
 * Social networks map for an experience listing.
 * Mirrors VenueSocialNetworks — same fields from the shared listing core.
 */
export interface ExperienceSocialNetworks {
    readonly facebook?: string | null;
    readonly instagram?: string | null;
    readonly twitter?: string | null;
    readonly youtube?: string | null;
    readonly whatsapp?: string | null;
    readonly tiktok?: string | null;
    readonly website?: string | null;
}

/**
 * The contact channels an experience listing publishes (HOS-815).
 *
 * Exactly the keys of `ExperiencePublicContactInfoSchema`
 * (`packages/schemas/src/entities/experience/experience.access.schema.ts`), and
 * no more — Zod strips everything else before the payload leaves the API.
 *
 * `whatsapp` is deliberately NOT here (HOS-363). The public payload never
 * carried it (the number is gated by the VIEWER's plan on a separate protected
 * endpoint — HOS-19 — and this response is shared-cached with no auth in the
 * cache key), so the CTA that read it never rendered and was deleted along with
 * this field. HOS-924 is the other half: since a channel that is never shown
 * cannot make a listing reachable, one of the keys BELOW is now what an
 * experience needs to publish at all.
 */
export interface ExperienceContactInfo {
    /** Business email — published (HOS-815). */
    readonly workEmail?: string | null;
    /** Business landline — published (HOS-815). */
    readonly workPhone?: string | null;
    /** Mobile line — published (HOS-815). */
    readonly mobilePhone?: string | null;
    /** Provider's own site — published (HOS-815). */
    readonly website?: string | null;
}

/**
 * Props for the ExperienceCard component (SPEC-240).
 *
 * Produced by `toExperienceCardProps()` in `transforms.ts` and consumed by
 * the experience card component. Used on the listing page and any featured
 * experience sections.
 *
 * @example
 * ```ts
 * const card: ExperienceCardData = {
 *   id: 'abc-123',
 *   slug: 'kayak-rio-uruguay',
 *   name: 'Kayak en el Río Uruguay',
 *   type: 'KAYAK_RENTAL',
 *   summary: 'Alquiler de kayaks para recorrer el río.',
 *   featuredImage: { url: '/images/kayak.jpg', caption: 'Vista del río' },
 *   destinationId: 'dest-uuid',
 *   destinationName: 'Concepción del Uruguay',
 *   priceFrom: 150000,
 *   priceUnit: 'per_hour',
 *   isPriceOnRequest: false,
 *   averageRating: 4.8,
 *   reviewsCount: 12,
 *   isFeatured: true,
 *   openingHours: null,
 * };
 * ```
 */
export interface ExperienceCardData {
    /** UUID identifier for the experience listing. */
    readonly id: string;
    /** URL-safe slug used to build the detail page path. */
    readonly slug: string;
    /** Display name of the experience. */
    readonly name: string;
    /** Experience type enum value (e.g. `'KAYAK_RENTAL'`, `'EXCURSION'`). */
    readonly type: string;
    /** Short description shown on the card. */
    readonly summary: string;
    /**
     * Featured image with URL and optional caption.
     * Components should use `featuredImage.url` as `src` and prefer
     * `featuredImage.caption ?? name` as `alt` text for accessibility.
     */
    readonly featuredImage: { readonly url: string; readonly caption?: string };
    /** UUID of the destination where the experience is based. */
    readonly destinationId: string;
    /** Human-readable name of the destination (derived from API join). */
    readonly destinationName: string;
    /**
     * Slug of the destination (API join), used to link the header location line
     * to `/{lang}/destinos/{slug}/` (HOS-2579). Absent when the join carried none.
     */
    readonly destinationSlug?: string | null;
    /**
     * Base price in centavos (integer). Divide by 100 for display.
     * `null` when `isPriceOnRequest` is true (HOS-1943: no price is stored).
     */
    readonly priceFrom: number | null;
    /**
     * Billing unit for the price (per_day | per_hour | per_person | per_group).
     * `null` when the experience has no price to bill (H-156) — the card shows
     * "Consultar precio" and never reads the unit.
     */
    readonly priceUnit: string | null;
    /**
     * When true the UI shows "Consultar precio" instead of the numeric price.
     * The stored `priceFrom` value is ignored on display.
     */
    readonly isPriceOnRequest: boolean;
    /** Average star rating (0-5). */
    readonly averageRating: number;
    /** Total number of reviews contributing to `averageRating`. */
    readonly reviewsCount: number;
    /** Whether this listing appears in featured/promoted slots. */
    readonly isFeatured: boolean;
    /** Presence-only promotion marker (HOS-2705). */
    readonly promoBadge?: ExperiencePromoBadge;
    /**
     * HOS-3048: Whether this listing has been manually verified. Drives the
     * "Verificado" badge. The owner's HAS_VERIFICATION_BADGE entitlement gate is
     * already applied server-side, so the frontend only reads this flag.
     */
    readonly isVerified: boolean;
    /** Structured opening hours by day. Null when not configured by the owner. */
    readonly openingHours: Record<string, ExperienceOpeningHoursEntry> | null;
    /** ISO 8601 creation date. Used to derive "new" badge (< 30 days). */
    readonly createdAt?: string | null;
    /**
     * SPEC-098: Whether the current user has already favorited this experience listing.
     * Populated by a bulk-check API call on listing pages. Undefined for guests or
     * when the bulk-check was not performed (FavoriteButton single-check fallback
     * handles this case on mount).
     */
    readonly isFavorited?: boolean;
    /**
     * SPEC-098: Bookmark id when the entity is already favorited by the current user.
     * Required for explicit DELETE flows. Null when the entity is not yet favorited.
     * Undefined when no bulk-check was performed.
     */
    readonly favoriteBookmarkId?: string | null;
    /**
     * SPEC-098: Total public count of users who have bookmarked this experience listing.
     * Used by FavoriteButton's `pill` variant to render the count badge.
     * Undefined when not returned by the API endpoint.
     */
    readonly bookmarkCount?: number;
}

/**
 * Typed data shape for the experience detail page (SPEC-240).
 * Produced by `toExperienceDetailPageProps()` in `transforms.ts`.
 *
 * Extends `ExperienceCardData` with fields only needed for the full detail view.
 */
export interface ExperienceDetailData extends ExperienceCardData {
    /** Public per-dimension review aggregates (HOS-3255). */
    readonly rating?: PublicDimensionRatings;
    /** Ids of the applicable review dimensions (HOS-3255). */
    readonly reviewDimensions?: readonly string[];
    /** Full plain-text description of the experience. */
    readonly description: string;
    /** Optional rich-text (markdown) description (entitlement-gated). */
    readonly richDescription?: string | null;
    /**
     * Contact info the public tier does NOT expose — always `null` in
     * practice. See {@link ExperienceContactInfo} and HOS-363.
     */
    readonly contactInfo: ExperienceContactInfo | null;
    /**
     * Number-free WhatsApp marker (HOS-2709): present when the owner configured a
     * number. Signed-in visitors read the number from a protected endpoint.
     */
    readonly whatsapp?: VenueWhatsappState | null;
    /** Social network links provided by the owner. */
    readonly socialNetworks: ExperienceSocialNetworks | null;
    /**
     * Where the experience starts — the address or the landmark the traveller
     * has to show up at (HOS-1048). `null` when the owner has not declared one.
     *
     * NOT entitlement-gated: it ships from the basic tier, because a listing
     * that never says where to be does not do its job. The paid half is the MAP
     * that draws {@link meetingPointLat}/{@link meetingPointLong} plus the
     * how-to-get-there instructions (HOS-1049).
     */
    readonly meetingPoint: string | null;
    /**
     * Optional postal address (HOS-806), `null` when the owner set none or it has
     * no street. Its `lat`/`long` are always empty: the only pin is
     * `meetingPointLat`/`meetingPointLong`.
     */
    readonly location: VenueDetailLocation | null;
    /**
     * Latitude of the meeting point in decimal degrees, or `null` when the
     * owner described the spot without pinning it.
     *
     * Drawn on a map since HOS-1049 — but only when
     * {@link meetingPointDirectionsEnabled} is true. The coordinate itself
     * still ships on every tier, so it is NOT what decides whether the map
     * appears.
     */
    readonly meetingPointLat: number | null;
    /** Longitude of the meeting point. See {@link meetingPointLat}. */
    readonly meetingPointLong: number | null;
    /**
     * How to GET to the meeting point (HOS-1049) — one instruction per line:
     * where to park, which bus, how far the walk is.
     *
     * `[]` both when the provider wrote none AND when the API withheld them
     * because their plan does not grant `manage_experience_directions`. The
     * view does not need to tell those apart: it renders the list when it is
     * non-empty and nothing when it is not.
     */
    readonly meetingPointDirections: readonly string[];
    /**
     * Whether the provider's plan grants the how-to-get-there presentation
     * (HOS-1049) — the instructions above AND the map.
     *
     * The map needs its own signal because the coordinates ride the public
     * payload on every tier (HOS-1048, deliberately not moved to the paid
     * side), so their presence says nothing about entitlement. An entitled
     * provider who pinned the spot without typing a word still gets the map.
     */
    readonly meetingPointDirectionsEnabled: boolean;
    /**
     * How long the experience lasts, in whole minutes (HOS-898), or `null` when
     * the owner has not declared it.
     *
     * A NUMBER all the way to the view, formatted per locale at render time by
     * `formatDurationMinutes`. The alternative — a pre-formatted string from the
     * API — would be written once in one language and shown untranslated on the
     * English and Portuguese fichas.
     */
    readonly durationMinutes: number | null;
    /** Yearly season the experience operates in, `MM-DD` bounds (HOS-1040). */
    readonly season: { readonly start: string; readonly end: string } | null;
    /**
     * What the traveller has to bring (HOS-1046). `[]` when nothing was
     * declared — never `null`, so the view has ONE empty value to test.
     */
    readonly whatToBring: readonly string[];
    /** Requirements to take part (HOS-1046). See {@link whatToBring}. */
    readonly requirements: readonly string[];
    /**
     * House rules (HOS-2060), including the cancellation text (HOS-1047,
     * `policies.cancellation`) and private groups (HOS-1056,
     * `policies.privateGroups`). `{}` when nothing is declared.
     */
    readonly policies: ListingPolicyValues;
    /** SEO metadata fields. */
    readonly seo: { readonly title: string | null; readonly description: string | null } | null;
    /** Tag slugs associated with the listing. */
    readonly tags?: readonly string[];
    /**
     * Amenities the owner ticked, catalog-joined (HOS-1072).
     *
     * Reuses {@link DetailAmenity} on purpose rather than declaring a venue/experience
     * twin: both verticals read the SAME `amenities` catalog as accommodations
     * and render through the same `AmenitiesGrid`, so `name` carries the slug
     * here too (SPEC-266). Empty when the payload carried none.
     */
    readonly amenities: readonly DetailAmenity[];
    /** Features the owner ticked, catalog-joined (HOS-1072). Empty when none. */
    readonly features: readonly DetailFeature[];
    /** FAQ items configured by the owner. */
    readonly faqs: readonly DetailFaq[];
    /** Public owner data from the users table JOIN. */
    readonly owner: {
        readonly id: string;
        readonly name: string | null;
        readonly image: string | null;
        readonly createdAt: string | null;
    } | null;
}

/** Detail data for a partner page, which V7 restores on the public key. */
export interface PartnerDetailData {
    readonly slug: string;
    readonly name: string;
    /**
     * The catalog type's name in the page locale, falling back to Spanish
     * (HOS-2336 AC-5.1). `null` for a partner the release-N backfill has not
     * reached yet.
     */
    readonly typeLabel: string | null;
    /**
     * The bare legacy enum value (`business` / `ngo` / `institution`) when the
     * API still answers `type` as a string, i.e. an API older than HOS-2336
     * during a web-first rollout. The page labels it through `partners.types.*`.
     * `null` whenever {@link typeLabel} came from the catalog.
     */
    readonly legacyType: string | null;
    readonly description: string | null;
    readonly logoUrl: string | null;
    readonly websiteUrl: string | null;
    readonly contactInfo: Readonly<Record<string, unknown>> | null;
    readonly socialNetworks: Readonly<Record<string, unknown>> | null;
}
