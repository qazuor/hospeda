/**
 * Registry backing `write-input-server-written.guard.test.ts` (HOS-1113).
 *
 * Lives in its own module so the guard file stays readable: this half is data —
 * which write schemas exist, who can reach them, what each accepts today, and
 * which fields are server-written and why. Read the guard's module docstring
 * first; it explains what the data is FOR and how a failure here is resolved.
 */

import {
    AccommodationCreateInputSchema,
    AccommodationUpdateInputSchema
} from '../../src/entities/accommodation/accommodation.crud.schema.js';
import { AccommodationSchema } from '../../src/entities/accommodation/accommodation.schema.js';
import {
    DestinationCreateInputSchema,
    DestinationUpdateInputSchema
} from '../../src/entities/destination/destination.crud.schema.js';
import { DestinationSchema } from '../../src/entities/destination/destination.schema.js';
import {
    EventCreateInputSchema,
    EventUpdateInputSchema
} from '../../src/entities/event/event.crud.schema.js';
import { EventSchema } from '../../src/entities/event/event.schema.js';
import {
    ExperienceAdminCreateInputSchema,
    ExperienceOwnerCreateInputSchema,
    ExperienceOwnerUpdateInputSchema,
    ExperienceUpdateInputSchema
} from '../../src/entities/experience/experience.crud.schema.js';
import { ExperienceSchema } from '../../src/entities/experience/experience.schema.js';
import {
    VenueAdminCreateInputSchema,
    VenueOwnerCreateInputSchema,
    VenueOwnerUpdateInputSchema,
    VenueUpdateInputSchema
} from '../../src/entities/venue/venue.crud.schema.js';
import { VenueSchema } from '../../src/entities/venue/venue.schema.js';

/** The parse surface the guard needs. Avoids depending on Zod's exported types. */
export interface Parseable {
    readonly safeParse: (value: unknown) =>
        | { readonly success: true; readonly data: unknown }
        | {
              readonly success: false;
              readonly error: { readonly issues: ReadonlyArray<{ readonly path: unknown[] }> };
          };
}

/** An object schema whose declared shape can be read for the probe cross-check. */
export interface Shaped {
    readonly shape: Record<string, unknown>;
}

/**
 * Parses a whitespace-separated block of field names into a sorted list.
 *
 * The frozen inventories are written as text blocks rather than array literals
 * so that a forty-field set stays five readable lines instead of forty, while a
 * diff still shows exactly which line moved.
 *
 * @param block - Whitespace-separated field names.
 * @returns The names, sorted.
 */
const fields = (block: string): readonly string[] => block.trim().split(/\s+/).sort();

// ============================================================================
// Registry
// ============================================================================

/** One registered write-input schema and the tier that can reach it. */
export interface WriteSchemaEntry {
    /** Export name, used verbatim in failure messages. */
    readonly name: string;
    readonly schema: Parseable;
    /**
     * `owner` when a signed-in merchant can reach the route declaring this
     * schema as its `requestBody`; `admin` when only staff can.
     */
    readonly tier: 'admin' | 'owner';
    /** Base fields this schema accepts today. Frozen — see the module docstring. */
    readonly accepts: readonly string[];
}

/** One entity base schema plus every write schema derived from it. */
export interface EntityEntry {
    readonly entity: string;
    readonly base: Shaped;
    /** Field the mirror assertion expects EVERY write schema to accept. */
    readonly writableProbe: string;
    /** Never accepted by ANY write schema of this entity, at any tier. */
    readonly neverFromBody: Readonly<Record<string, string>>;
    /** Never accepted by an OWNER-tier write schema. Admin may still seed it. */
    readonly neverFromOwnerBody: Readonly<Record<string, string>>;
    readonly writeSchemas: readonly WriteSchemaEntry[];
}

/** Audit columns. Written by the model or the database, never by a caller. */
const AUDIT_COLUMNS: Readonly<Record<string, string>> = {
    id: 'primary key, generated on insert',
    createdAt: 'set by the model on insert',
    updatedAt: 'set by the model on every write',
    createdById: 'set from the acting actor on insert',
    updatedById: 'set from the acting actor on every write',
    deletedAt: 'set by the soft-delete path only',
    deletedById: 'set by the soft-delete path only'
};

/**
 * Ownership, control and aggregate fields no merchant-reachable schema may take
 * from a body. Shared by the two verticals, which run the same
 * owner-create / owner-patch pair.
 */
const LISTING_OWNER_DENIED: Readonly<Record<string, string>> = {
    ownerId: 'the owner-create route forces actor.id (HOS-166 D-3)',
    slug: 'derived server-side from name; a free rename enables slug-squatting',
    reviewsCount: 'aggregate, written by the review subsystem',
    averageRating: 'aggregate, written by the review subsystem',
    rating: 'aggregate, written by the review subsystem',
    adminInfo:
        'staff-only internal notes, with their own permission-gated write path (setAdminInfo), stripped from public projections',
    media: 'the media jsonb column was dropped (HOS-372); photos live in the relational media table'
};

const TRANSLATION_META_WRITE_OWNER = 'written only by writeTranslationPairs (HOS-2658)';

/** Every entity base and the write-input schemas derived from it. */
export const ENTITIES: readonly EntityEntry[] = [
    {
        entity: 'accommodation',
        base: AccommodationSchema as unknown as Shaped,
        writableProbe: 'name',
        neverFromBody: {
            ...AUDIT_COLUMNS,
            isVerified: 'set by the admin verify endpoint',
            verifiedAt: 'set by the admin verify endpoint',
            verifiedById: 'set by the admin verify endpoint',
            translationMeta: TRANSLATION_META_WRITE_OWNER,
            publicationStatus:
                'written only by the PB publication transitions; a listing is born DRAFT (HOS-1641)',
            showExternalReputation: 'driven by the external-reputation subsystem'
        },
        neverFromOwnerBody: {},
        writeSchemas: [
            {
                name: 'AccommodationCreateInputSchema',
                schema: AccommodationCreateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    adminInfo averageRating contactInfo description descriptionI18n destinationId
                    extraInfo faqs iaData lastWarnedAt location media name nameI18n ownerId price rating
                    reviewsCount richDescription richDescriptionI18n seo slug socialNetworks summary
                    summaryI18n tags type videos
                    policies
                `)
            },
            {
                name: 'AccommodationUpdateInputSchema',
                schema: AccommodationUpdateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    adminInfo averageRating contactInfo description descriptionI18n destinationId
                    extraInfo faqs iaData lastWarnedAt location name nameI18n ownerId price rating
                    reviewsCount richDescription richDescriptionI18n seo slug socialNetworks summary
                    summaryI18n tags type videos
                    policies
                `)
            }
        ]
    },
    {
        entity: 'destination',
        base: DestinationSchema as unknown as Shaped,
        writableProbe: 'name',
        neverFromBody: {
            ...AUDIT_COLUMNS,
            level: 'derived from the parent chain',
            path: 'materialised path, recomputed on every hierarchy move',
            pathIds: 'materialised path, recomputed on every hierarchy move'
        },
        neverFromOwnerBody: {},
        writeSchemas: [
            {
                name: 'DestinationCreateInputSchema',
                schema: DestinationCreateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    accommodationsCount adminInfo attractions averageRating climate description
                    descriptionI18n destinationType faqs isFeatured lifecycleState location media
                    moderationState name nameI18n parentDestinationId pointsOfInterest rating
                    reviews reviewsCount seo seoI18n slug summary summaryI18n tags translationMeta
                    visibility weatherCurrent
                `)
            },
            {
                name: 'DestinationUpdateInputSchema',
                schema: DestinationUpdateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    accommodationsCount adminInfo attractions averageRating climate description
                    descriptionI18n destinationType faqs isFeatured lifecycleState location media
                    moderationState name nameI18n parentDestinationId pointsOfInterest rating
                    reviews reviewsCount seo seoI18n slug summary summaryI18n tags translationMeta
                    visibility weatherCurrent
                `)
            }
        ]
    },
    {
        entity: 'event',
        base: EventSchema as unknown as Shaped,
        writableProbe: 'name',
        neverFromBody: { ...AUDIT_COLUMNS },
        neverFromOwnerBody: {},
        writeSchemas: [
            {
                name: 'EventCreateInputSchema',
                schema: EventCreateInputSchema as unknown as Parseable,
                tier: 'admin',
                // HOS-3086: `succeededByEventId` is set by staff on purpose (the next edition
                // of a recurring event); the service validates it under row locks.
                accepts: fields(`
                    adminInfo authorId category contactInfo date description descriptionI18n
                    isFeatured lifecycleState locationId media moderationState name nameI18n
                    organizerId pricing seo seoI18n slug succeededByEventId summary summaryI18n tags
                    translationMeta visibility
                `)
            },
            {
                name: 'EventUpdateInputSchema',
                schema: EventUpdateInputSchema as unknown as Parseable,
                tier: 'admin',
                // HOS-3086: see the create entry; `null` clears the link.
                accepts: fields(`
                    adminInfo authorId category contactInfo date description descriptionI18n
                    isFeatured locationId media name nameI18n organizerId pricing seo seoI18n slug
                    succeededByEventId summary summaryI18n translationMeta
                `)
            }
        ]
    },
    {
        entity: 'experience',
        base: ExperienceSchema as unknown as Shaped,
        writableProbe: 'name',
        neverFromBody: {
            ...AUDIT_COLUMNS,
            isVerified: 'set by the admin verify endpoint (HOS-3048)',
            verifiedAt: 'set by the admin verify endpoint (HOS-3048)',
            verifiedById: 'set by the admin verify endpoint (HOS-3048)',
            translationMeta: TRANSLATION_META_WRITE_OWNER,
            publicationStatus:
                'written only by the PB publication transitions; a listing is born DRAFT (HOS-1641)'
        },
        neverFromOwnerBody: { ...LISTING_OWNER_DENIED },
        writeSchemas: [
            {
                name: 'ExperienceAdminCreateInputSchema',
                schema: ExperienceAdminCreateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    location
                    adminInfo averageRating contactInfo
                    description descriptionI18n destinationId durationMinutes faqs isPriceOnRequest
                    media meetingPoint meetingPointDirections meetingPointLat meetingPointLong name
                    nameI18n openingHours ownerId priceFrom priceUnit rating requirements reviewsCount
                    richDescription richDescriptionI18n seo slug socialNetworks summary summaryI18n tags
                    type videos whatToBring
                    policies seasonEnd seasonStart
                `)
            },
            {
                name: 'ExperienceUpdateInputSchema',
                schema: ExperienceUpdateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    location
                    adminInfo contactInfo description
                    descriptionI18n destinationId durationMinutes faqs isPriceOnRequest meetingPoint
                    meetingPointDirections meetingPointLat meetingPointLong name nameI18n openingHours
                    priceFrom priceUnit rating requirements richDescription richDescriptionI18n seo slug
                    socialNetworks summary summaryI18n tags type videos whatToBring
                    policies seasonEnd seasonStart acceptsReservations
                `)
            },
            {
                name: 'ExperienceOwnerCreateInputSchema',
                schema: ExperienceOwnerCreateInputSchema as unknown as Parseable,
                tier: 'owner',
                // HOS-1049 — `meetingPointDirections` is ABSENT here on purpose
                // and present on the owner-UPDATE list below. It is the only
                // entitlement-gated field on this entity, and create is the one
                // write path that cannot check the entitlement honestly: the
                // listing is created before the provider has any subscription
                // at all. The schema omits it; the gated PATCH writes it.
                accepts: fields(`
                    location
                    contactInfo description descriptionI18n
                    destinationId durationMinutes faqs isPriceOnRequest meetingPoint
                    meetingPointLat meetingPointLong name nameI18n openingHours priceFrom priceUnit
                    requirements richDescription richDescriptionI18n seo socialNetworks summary
                    summaryI18n tags type videos whatToBring
                    policies
                `)
            },
            {
                name: 'ExperienceOwnerUpdateInputSchema',
                schema: ExperienceOwnerUpdateInputSchema as unknown as Parseable,
                tier: 'owner',
                // HOS-2658: the four listing *I18n columns left the owner PATCH;
                // their en/pt values are written only by PUT /{id}/translations.
                accepts: fields(`
                    location
                    contactInfo description
                    destinationId durationMinutes isPriceOnRequest meetingPoint
                    meetingPointDirections meetingPointLat meetingPointLong name
                    openingHours priceFrom priceUnit requirements richDescription
                    socialNetworks summary type videos whatToBring seo
                    policies seasonEnd seasonStart acceptsReservations
                `)
            }
        ]
    },
    {
        entity: 'venue',
        base: VenueSchema as unknown as Shaped,
        writableProbe: 'name',
        neverFromBody: {
            ...AUDIT_COLUMNS,
            translationMeta: TRANSLATION_META_WRITE_OWNER,
            menuFileUrl:
                'written only by POST/DELETE /venues/{id}/menu-file, in the same request that stores or destroys the asset (HOS-895)',
            menuFilePublicId:
                'the provider-side asset handle the delete route destroys — a body-writable value deletes another venue’s file (HOS-895)',
            menuFileKind: 'derived from the uploaded file, alongside menuFileUrl (HOS-895)',
            isVerified: 'set by the admin verify endpoint (HOS-3048)',
            verifiedAt: 'set by the admin verify endpoint (HOS-3048)',
            verifiedById: 'set by the admin verify endpoint (HOS-3048)',
            publicationStatus:
                'written only by the PB publication transitions; a listing is born DRAFT (HOS-1641)'
        },
        neverFromOwnerBody: { ...LISTING_OWNER_DENIED },
        writeSchemas: [
            {
                name: 'VenueAdminCreateInputSchema',
                schema: VenueAdminCreateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    location adminInfo averageRating contactInfo description descriptionI18n destinationId faqs
                    media menuUrl name nameI18n openingHours ownerId priceRange rating reviewsCount
                    richDescription richDescriptionI18n seo slug socialNetworks summary summaryI18n tags
                    type videos
                    entryKind entryNoteI18n entryPriceFrom
                    whatsappVisibility
                    policies
                `)
            },
            {
                name: 'VenueUpdateInputSchema',
                schema: VenueUpdateInputSchema as unknown as Parseable,
                tier: 'admin',
                accepts: fields(`
                    location adminInfo contactInfo description descriptionI18n destinationId faqs menuUrl name
                    nameI18n openingHours priceRange rating richDescription richDescriptionI18n seo slug
                    socialNetworks summary summaryI18n tags type videos
                    entryKind entryNoteI18n entryPriceFrom
                    whatsappVisibility
                    policies
                `)
            },
            {
                name: 'VenueOwnerCreateInputSchema',
                schema: VenueOwnerCreateInputSchema as unknown as Parseable,
                tier: 'owner',
                accepts: fields(`
                    location contactInfo description descriptionI18n destinationId faqs menuUrl name
                    nameI18n openingHours priceRange richDescription richDescriptionI18n seo
                    socialNetworks summary summaryI18n tags type videos
                    entryKind entryNoteI18n entryPriceFrom
                    whatsappVisibility
                    policies
                `)
            },
            {
                name: 'VenueOwnerUpdateInputSchema',
                schema: VenueOwnerUpdateInputSchema as unknown as Parseable,
                tier: 'owner',
                // HOS-2658: the four listing *I18n columns left the owner PATCH;
                // their en/pt values are written only by PUT /{id}/translations.
                accepts: fields(`
                    location contactInfo description destinationId menuUrl name
                    openingHours priceRange richDescription socialNetworks
                    summary type videos seo
                    entryKind entryNoteI18n entryPriceFrom
                    whatsappVisibility
                    policies
                `)
            }
        ]
    }
];
