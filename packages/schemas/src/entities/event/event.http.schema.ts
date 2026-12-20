/**
 * Event HTTP Schemas
 *
 * HTTP-compatible schemas for event operations with automatic query string coercion.
 * These schemas handle the conversion from HTTP query parameters (strings) to properly
 * typed objects for the domain layer.
 */
import { z } from 'zod';
import {
    BaseHttpSearchSchema,
    createArrayQueryParam,
    createBooleanQueryParam,
    createEnumArrayQueryParam
} from '../../api/http/base-http.schema.js';
import {
    EventCategoryEnumSchema,
    EventDatePrecisionEnum,
    PriceCurrencyEnumSchema
} from '../../enums/index.js';
import { stripShapeDefaults } from '../../utils/utils.js';

/**
 * HTTP-compatible event search schema with automatic coercion
 * Uses FLAT filter pattern for HTTP compatibility
 */
export const EventSearchHttpSchema = BaseHttpSearchSchema.extend({
    // Basic filters with HTTP coercion
    category: EventCategoryEnumSchema.optional(),
    /**
     * Multi-value sibling of `category` (HOS-96 US-9). Accepts CSV
     * (`?categories=MUSIC,CULTURE`) or repeated query params. Kept alongside
     * the singular `category` enum for backward compatibility (US-10); when
     * both are present the array takes precedence in the model layer,
     * mirroring `AccommodationModel`'s `types`/`type` blueprint.
     */
    categories: createEnumArrayQueryParam(
        'Filter by multiple event categories',
        EventCategoryEnumSchema
    ),
    isFeatured: createBooleanQueryParam('Filter featured events'),
    isVirtual: createBooleanQueryParam('Filter virtual events'),

    // Price filters with HTTP coercion
    minPrice: z.coerce.number().min(0).optional(),
    maxPrice: z.coerce.number().min(0).optional(),
    price: z.coerce.number().min(0).optional(),
    currency: PriceCurrencyEnumSchema.optional(),
    isFree: createBooleanQueryParam('Filter free events'),
    includeUnpriced: createBooleanQueryParam(
        'When a price filter is active, also include events whose pricing JSONB column is NULL (events without an established price)'
    ),

    // Date filters with HTTP coercion
    startDateAfter: z.coerce.date().optional(),
    startDateBefore: z.coerce.date().optional(),
    endDateAfter: z.coerce.date().optional(),
    endDateBefore: z.coerce.date().optional(),

    // Location filters
    locationId: z.string().uuid().optional(),
    organizerId: z.string().uuid().optional(),
    /** Filter events by destination UUID (resolved via event_locations.destination_id). */
    destinationId: z.string().uuid().optional(),
    /**
     * HOS-3154: every destination in the subtree of this one, the ancestor
     * included. A department lists its cities' rows this way. Combined with
     * `destinationId` the two narrow together (intersection).
     */
    ancestorId: z.string().uuid().optional(),
    city: z.string().optional(),
    state: z.string().optional(),
    country: z.string().optional(),

    // Capacity filters with HTTP coercion
    minCapacity: z.coerce.number().int().min(0).optional(),
    maxCapacity: z.coerce.number().int().min(0).optional(),
    hasCapacityLimit: createBooleanQueryParam('Filter events with capacity limits'),

    // Status filters with HTTP coercion
    isPublished: createBooleanQueryParam('Filter published events'),
    isActive: createBooleanQueryParam('Filter active events'),
    isCancelled: createBooleanQueryParam('Filter cancelled events'),
    isPrivate: createBooleanQueryParam('Filter private events'),

    // Registration filters with HTTP coercion
    requiresRegistration: createBooleanQueryParam('Filter events requiring registration'),
    hasRegistrationFee: createBooleanQueryParam('Filter events with registration fees'),
    registrationOpen: createBooleanQueryParam('Filter events with open registration'),

    // Content filters with HTTP coercion
    hasDescription: createBooleanQueryParam('Filter events with descriptions'),
    hasImages: createBooleanQueryParam('Filter events with images'),
    hasVideo: createBooleanQueryParam('Filter events with video'),

    // Author filters
    authorId: z.string().uuid().optional(),

    // Tag filters with HTTP coercion
    tag: z.string().optional(),
    tags: createArrayQueryParam('Filter by tag names')
});

export type EventSearchHttp = z.infer<typeof EventSearchHttpSchema>;

/**
 * HTTP-compatible schema for events by author
 * Specific schema for events by author endpoint
 */
export const EventByAuthorHttpSchema = BaseHttpSearchSchema.extend({
    // Standard pagination
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),

    // Sorting
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),

    // Search query
    q: z.string().optional(),

    // Event-specific filters
    category: EventCategoryEnumSchema.optional(),
    isFeatured: createBooleanQueryParam('Filter featured events'),
    isVirtual: createBooleanQueryParam('Filter virtual events')
});

export type EventByAuthorHttp = z.infer<typeof EventByAuthorHttpSchema>;

/**
 * HTTP-compatible schema for events by location
 * Specific schema for events by location endpoint
 */
export const EventByLocationHttpSchema = BaseHttpSearchSchema.extend({
    // Standard pagination
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),

    // Sorting
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).default('desc'),

    // Search query
    q: z.string().optional(),

    // Event-specific filters
    category: EventCategoryEnumSchema.optional(),
    isFeatured: createBooleanQueryParam('Filter featured events'),
    isVirtual: createBooleanQueryParam('Filter virtual events')
});

export type EventByLocationHttp = z.infer<typeof EventByLocationHttpSchema>;

/**
 * HTTP-compatible schema for upcoming events
 * Specific schema for upcoming events endpoint
 */
export const EventUpcomingHttpSchema = BaseHttpSearchSchema.extend({
    // Standard pagination
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20),

    // Sorting
    sortBy: z.string().optional(),
    sortOrder: z.enum(['asc', 'desc']).default('asc'),

    // Search query
    q: z.string().optional(),

    // Upcoming-specific filters
    daysAhead: z.coerce.number().int().min(1).max(365).default(30),
    category: EventCategoryEnumSchema.optional(),
    maxPrice: z.coerce.number().min(0).optional(),
    isFree: createBooleanQueryParam('Filter free events'),
    isVirtual: createBooleanQueryParam('Filter virtual events')
});

export type EventUpcomingHttp = z.infer<typeof EventUpcomingHttpSchema>;

/**
 * HTTP-compatible event creation schema
 * Handles form data and JSON input for creating events via HTTP
 *
 * `.strict()` (H-134): this schema used to declare five fields that have no
 * counterpart anywhere in `EventSchema` — `capacity`, `isVirtual`, `isPrivate`,
 * `requiresRegistration` and `registrationUrl`. A client sent them, the mapper
 * had nowhere to put them, and the response was still `201`. They are gone, and
 * strictness is what makes their absence audible: an unknown key is now a `400`
 * instead of a silent strip. That covers `authorId` too (HOS-374 D-2) — a
 * caller trying to set the author is told so, rather than quietly getting a
 * different one.
 */
export const EventCreateHttpSchema = z
    .object({
        name: z.string().min(5).max(200), // Changed from 'title' to 'name' for consistency with domain
        slug: z
            .string()
            .min(5)
            .max(200)
            .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
            .optional(),
        description: z.string().min(50).max(2000),
        category: EventCategoryEnumSchema,
        startDate: z.coerce.date(),
        endDate: z.coerce.date(),
        locationId: z.string().uuid().optional(),
        organizerId: z.string().uuid(),
        // `authorId` is deliberately absent (HOS-374 D-2). Authorship on this HTTP
        // surface is the authenticated actor's, resolved server-side by
        // `httpToDomainEventCreate`. Accepting it from the body let any caller
        // holding EVENT_CREATE attribute content to an arbitrary user.
        //
        // The ADMIN tier reaches the same conclusion by a different road: it
        // validates with `EventAdminCreateBodySchema`, which omits `authorId`
        // for the same reason, and stamps the actor in
        // `adminBodyToDomainEventCreate`. Neither tier takes an author from the
        // body any more (HOS-998).
        isFeatured: httpBodyBoolean().default(false),
        // `price` and `currency` are create-only. `httpToDomainEventCreate` folds
        // them into the domain's nested `pricing` object; the UPDATE surface drops
        // them (see `EventUpdateHttpSchema`).
        price: z.coerce.number().min(0).optional(),
        currency: PriceCurrencyEnumSchema.optional()
    })
    .strict();

export type EventCreateHttp = z.infer<typeof EventCreateHttpSchema>;

/**
 * HTTP-compatible event update schema
 * Handles partial updates via HTTP PATCH requests
 *
 * `price` and `currency` are deliberately NOT updatable here (H-134). They do
 * have a domain home — `pricing`, a nested object — but writing one of them in
 * isolation means merging into the stored `pricing`, which needs the current
 * row. Neither this mapper nor `EventService` does that today, so accepting
 * them would answer `200` and store nothing, which is the exact bug this
 * removal closes. Implementing a real partial pricing update is a follow-up on
 * HOS-444; until then a caller that tries gets a `400` and knows.
 */
// Zod 4 .partial() keeps .default(); strip them so absent keys = no change (SPEC-217).
export const EventUpdateHttpSchema = z
    .object(stripShapeDefaults(EventCreateHttpSchema.omit({ price: true, currency: true }).shape))
    .partial()
    .strict();

export type EventUpdateHttp = z.infer<typeof EventUpdateHttpSchema>;

// ============================================================================
// HTTP TO DOMAIN CONVERSION FUNCTIONS
// ============================================================================

import { httpBodyBoolean } from '../../common/boolean-params.js';
import { LifecycleStatusEnum } from '../../enums/lifecycle-state.enum.js';
import { ModerationStatusEnum } from '../../enums/moderation-status.enum.js';
import { VisibilityEnum } from '../../enums/visibility.enum.js';
import type { EventCreateInput, EventUpdateInput } from './event.crud.schema.js';
import type { EventSearchInput } from './event.query.schema.js';

/**
 * Convert HTTP search parameters to domain search object
 * Maps HTTP query parameters to properly typed domain search fields
 */
export const httpToDomainEventSearch = (httpParams: EventSearchHttp): EventSearchInput => ({
    // Base pagination and sorting
    page: httpParams.page,
    pageSize: httpParams.pageSize,
    sortBy: httpParams.sortBy,
    sortOrder: httpParams.sortOrder,
    q: httpParams.q,

    // Event-specific filters that exist in both HTTP and domain schemas
    category: httpParams.category,
    categories: httpParams.categories,
    isFeatured: httpParams.isFeatured,
    isVirtual: httpParams.isVirtual,
    minPrice: httpParams.minPrice,
    maxPrice: httpParams.maxPrice,
    price: httpParams.price,
    currency: httpParams.currency,
    isFree: httpParams.isFree,
    includeUnpriced: httpParams.includeUnpriced,
    startDateAfter: httpParams.startDateAfter,
    startDateBefore: httpParams.startDateBefore,
    endDateAfter: httpParams.endDateAfter,
    endDateBefore: httpParams.endDateBefore,
    locationId: httpParams.locationId,
    organizerId: httpParams.organizerId,
    destinationId: httpParams.destinationId,
    ancestorId: httpParams.ancestorId,
    city: httpParams.city,
    state: httpParams.state,
    country: httpParams.country,
    minCapacity: httpParams.minCapacity,
    maxCapacity: httpParams.maxCapacity,
    hasCapacityLimit: httpParams.hasCapacityLimit,
    isPublished: httpParams.isPublished,
    isActive: httpParams.isActive,
    isCancelled: httpParams.isCancelled,
    isPrivate: httpParams.isPrivate,
    requiresRegistration: httpParams.requiresRegistration,
    hasRegistrationFee: httpParams.hasRegistrationFee,
    registrationOpen: httpParams.registrationOpen,
    hasDescription: httpParams.hasDescription,
    hasImages: httpParams.hasImages,
    hasVideo: httpParams.hasVideo,
    authorId: httpParams.authorId,
    tag: httpParams.tag,
    tags: httpParams.tags
});

/**
 * Convert HTTP create data to domain create input
 * Maps HTTP form/JSON data to domain object with required fields
 */
export const httpToDomainEventCreate = (
    httpData: EventCreateHttp,
    authorId: string
): EventCreateInput => ({
    // Direct field mapping - no conversion needed now that HTTP uses 'name'
    name: httpData.name,
    slug:
        httpData.slug ||
        httpData.name
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^a-z0-9-]/g, ''),
    summary: httpData.description.substring(0, 300), // Generate summary from description
    description: httpData.description,
    category: httpData.category,

    // Map HTTP dates to domain date object
    // HTTP-originated events are always day-precise (HOS-280 MONTH precision is
    // only assigned via data migration / import tooling, not this HTTP mapping).
    date: {
        start: httpData.startDate,
        end: httpData.endDate,
        precision: EventDatePrecisionEnum.EXACT
    },

    // Map HTTP pricing to domain pricing object
    ...(httpData.price !== undefined && {
        pricing: {
            price: httpData.price,
            currency: httpData.currency,
            isFree: httpData.price === 0
        }
    }),

    locationId: httpData.locationId,
    organizerId: httpData.organizerId,
    authorId,
    isFeatured: httpData.isFeatured,

    // Required fields with defaults for domain schema
    lifecycleState: LifecycleStatusEnum.ACTIVE,
    visibility: VisibilityEnum.PUBLIC,
    moderationState: ModerationStatusEnum.PENDING
});

/**
 * Convert HTTP update data to domain update input
 * Maps HTTP PATCH data to domain object (all fields optional for updates)
 */
export const httpToDomainEventUpdate = (httpData: EventUpdateHttp): EventUpdateInput => ({
    // Direct field mapping - no conversion needed now that HTTP uses 'name'
    name: httpData.name,
    slug: httpData.slug,
    summary: httpData.description?.substring(0, 300),
    description: httpData.description,
    category: httpData.category,

    // Map HTTP dates to domain date object (if provided)
    // HTTP-originated events are always day-precise (HOS-280 MONTH precision is
    // only assigned via data migration / import tooling, not this HTTP mapping).
    //
    // Keyed on `startDate` because the domain `date` object requires `start`: a
    // mapper cannot emit a half-built one without lying about its return type.
    // That means an `endDate`-only body maps to no `date` at all, so the value
    // would vanish with a 200 — the silent discard H-134 is about. Rejecting
    // that pairing is therefore the CALLER's boundary, not this pure function's:
    // see `assertEventDatePairing` in
    // `apps/api/src/routes/event/protected/to-domain-update.ts`, which both
    // write routes go through.
    ...(httpData.startDate && {
        date: {
            start: httpData.startDate,
            precision: EventDatePrecisionEnum.EXACT,
            ...(httpData.endDate && { end: httpData.endDate })
        }
    }),

    locationId: httpData.locationId,
    organizerId: httpData.organizerId,
    // `authorId` is intentionally NOT mapped (HOS-374 D-2): authorship is
    // assigned once, at creation, from the authenticated actor. Passing it
    // through here let a caller reassign an existing event to another user.
    isFeatured: httpData.isFeatured

    // No pricing branch here on purpose. `EventUpdateHttpSchema` no longer
    // accepts `price`/`currency`, so there is nothing to map (H-134). The
    // comment this replaces claimed "the service layer should handle merging
    // pricing data properly" — it never did, and the mapper dropping the fields
    // meant the service was never even given the chance.
});
