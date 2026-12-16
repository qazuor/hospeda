import { z } from 'zod';
import type { ReviewDimensionId } from '../../catalog/review-dimensions.js';
import { REVIEW_RULES } from '../../catalog/review-dimensions.js';
import { BaseAdminFields } from '../../common/admin.schema.js';
import { BaseAuditFields } from '../../common/audit.schema.js';
import { BaseContactFields } from '../../common/contact.schema.js';
import { I18nTextSchema } from '../../common/i18n.schema.js';
import { DestinationIdSchema, UserIdSchema } from '../../common/id.schema.js';
import { ListingIdentityFields } from '../../common/listing-identity.schema.js';
import { BaseMediaFields, BaseVideosFields } from '../../common/media.schema.js';
import { OpeningHoursFields } from '../../common/opening-hours.schema.js';
import { PostalAddressSchema } from '../../common/postal-address.schema.js';
import { BaseReviewFields } from '../../common/review.schema.js';
import { BaseSeoFields } from '../../common/seo.schema.js';
import { SocialNetworkFields } from '../../common/social.schema.js';
import { TagsFields } from '../../common/tags.schema.js';
import {
    PriceRangeEnumSchema,
    VenueEntryKindEnumSchema,
    VenueTypeEnumSchema,
    VenueWhatsappVisibilityEnumSchema
} from '../../enums/index.js';
import { PublicationStatusEnumSchema } from '../../enums/publication-status.schema.js';
import { VenueFaqSchema } from './subtypes/venue.faq.schema.js';
import { VenueMenuFileKindSchema } from './subtypes/venue.menu.schema.js';
import { VenuePoliciesSchema } from './subtypes/venue.policies.schema.js';

const VenueRatingDimensionSchema = z.object({
    average: z.number(),
    count: z.number().int().nonnegative()
});
const VenueRatingSchema = z
    .object(
        Object.fromEntries(
            REVIEW_RULES.venue.dimensions.map(({ id }: { readonly id: string }) => [
                id,
                VenueRatingDimensionSchema
            ])
        )
    )
    .partial() as z.ZodType<
    Partial<Record<ReviewDimensionId<'venue'>, { average: number; count: number }>>
>;

/**
 * Short localized note for one `nightInfo` sub-field (DEC-FAC-036).
 *
 * Deliberately capped per locale: this text sits next to a badge on the public
 * page, not in the description. The 200-character ceiling is a product call
 * (HOS-1846 orchestration note), not a database constraint — the column is
 * plain JSONB.
 *
 * Exported (HOS-2658) so the single translation writer gates every
 * `entryNoteI18n` write with the same per-locale ceiling.
 */
export const VenueEntryNoteI18nSchema = I18nTextSchema.extend({
    es: z.string().max(200, { message: 'zodError.venue.entryNote.tooLong' }),
    en: z.string().max(200, { message: 'zodError.venue.entryNote.tooLong' }),
    pt: z.string().max(200, { message: 'zodError.venue.entryNote.tooLong' })
});

/**
 * venue Entity Schema — listing for food and beverage venues.
 *
 * Composed by spreading shared base-field const objects (same composition pattern
 * as `AccommodationSchema`) plus venue-specific fields:
 * - Identity: name/slug/summary/description/richDescription + i18n via `ListingIdentityFields`
 * - Schedule: weekly opening hours via `OpeningHoursFields`
 * - Contact: phone/email/website via `BaseContactFields`
 * - Social: social network links via `SocialNetworkFields`
 * - Media: featured image + gallery + videos via `BaseMediaFields`
 * - Reviews: aggregate reviewsCount/averageRating via `BaseReviewFields`
 * - Publication: `publicationStatus` (`PublicationStatusEnum`), written only by
 *   the PB publication transitions (HOS-1641)
 * - SEO: title/description via `BaseSeoFields`
 * - Admin: adminInfo via `BaseAdminFields`
 * - Tags: tags array via `TagsFields`
 * - Audit: createdAt/updatedAt/deletedAt and userId variants via `BaseAuditFields`
 *
 * @example
 * ```ts
 * const venue: venue = venueSchema.parse(raw);
 * ```
 */
export const VenueSchema = z.object({
    // Entity ID
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),

    // Core identity fields (name/slug/summary/description/richDescription + i18n)
    ...ListingIdentityFields,

    // venue-specific fields
    /** venue sub-category (RESTAURANT, BAR, CAFE, PARRILLA, etc.). */
    type: VenueTypeEnumSchema,

    /**
     * Price-range tier for this venue.
     * Nullish: a new listing may not have a price range assigned yet.
     */
    priceRange: PriceRangeEnumSchema.nullish(),

    /**
     * Nightlife entry kind (`nightInfo`, HOS-1846 / DEC-FAC-036).
     * Nullish: the section belongs to the `nightlife` business line and may be
     * empty even there.
     */
    entryKind: VenueEntryKindEnumSchema.nullish(),

    /**
     * Who may see the WhatsApp button (HOS-2256 section 7.8). Nullish: `null`
     * is "the owner has not decided" and reads as hidden, the behaviour of
     * every listing before this setting existed.
     */
    whatsappVisibility: VenueWhatsappVisibilityEnumSchema.nullish(),

    /** Short localized note about the entry (e.g. "free until 1am"). */
    entryNoteI18n: VenueEntryNoteI18nSchema.nullish(),

    /**
     * Cover-charge floor in cents. Only valid while {@link entryKind} is
     * `paid`; the shape rule lives in the service (`venue.night-info.ts`) and
     * the database CHECK (DEC-FAC-058). Non-negative and integral.
     */
    entryPriceFrom: z
        .number()
        .int({ message: 'zodError.venue.entryPriceFrom.int' })
        .nonnegative({ message: 'zodError.venue.entryPriceFrom.nonnegative' })
        .nullish(),

    /**
     * When {@link entryPriceFrom} last changed. SERVER-MANAGED: absent from
     * every create/update input (`.omit` names it), written only by
     * `venue.night-info.ts` when the price actually changes (DEC-FAC-058).
     */
    entryPriceUpdatedAt: z.coerce
        .date({ message: 'zodError.venue.entryPriceUpdatedAt.invalid' })
        .nullish(),

    /**
     * Structured house rules (HOS-2060): payment methods, pets, smoking,
     * events, reservations, minimum age and dress code. Nullish: the column is
     * nullable. Absent keys mean "not informed". An update merges per
     * top-level key (see the venue service); `minAge`, `dressCode` and
     * `dressCodeNote` belong to the nightInfo section (DEC-FAC-040).
     */
    policies: VenuePoliciesSchema.nullish(),

    /**
     * URL linking to the venue's online menu.
     * Must be a valid HTTPS URL when provided.
     */
    menuUrl: z
        .string()
        .url({ message: 'zodError.venue.menuUrl.invalid' })
        .startsWith('https://', { message: 'zodError.venue.menuUrl.httpsRequired' })
        .nullish(),

    /**
     * Delivery URL of an uploaded photo or PDF of the menu (HOS-895).
     *
     * NOT owner-writable through the listing PATCH: it is written by the
     * dedicated upload route in the same request that stores the file, so it is
     * absent from `venueOwnerUpdateInputSchema`. See
     * `subtypes/venue.menu.schema.ts` for the three-shapes model.
     */
    menuFileUrl: z.string().url({ message: 'zodError.venue.menuFileUrl.invalid' }).nullish(),

    /** Whether {@link menuFileUrl} is an image or a PDF. */
    menuFileKind: VenueMenuFileKindSchema.nullish(),

    /**
     * Provider-side id of the uploaded menu file, kept so the delete route can
     * destroy the asset rather than merely forget it. Deliberately absent from
     * every access projection — it is operational, not content.
     */
    menuFilePublicId: z.string().nullish(),

    /**
     * Structured postal address of the venue (HOS-2189): street, number,
     * floor, apartment and coordinates, the same shape as an accommodation's
     * `location`. City, neighborhood and department are derived from
     * `destinationId`, never stored here. Nullish: a fresh listing has no
     * address until the owner or an admin fills it.
     */
    location: PostalAddressSchema.nullish(),

    // Linked destination and owner
    destinationId: DestinationIdSchema,
    ownerId: UserIdSchema,

    /**
     * Billing-derived featuring (HOS-1286): true while a
     * `visibility-boost-venue-*` addon purchase grants an active
     * FEATURED_LISTING entitlement for THIS listing.
     *
     * The ONLY featuring source since HOS-1419 dropped the admin-curated
     * `is_featured` column. PUBLIC responses serialize it as `isFeatured`
     * (`resolvePublicIsFeatured`) and never expose this column on its own —
     * exactly as `AccommodationPublicSchema` omits its twin. Admin and the
     * owner's own editor see it under its own name.
     */
    featuredByEntitlement: z.boolean().default(false),

    /** Admin-verified flag (HOS-3048, mirrors SPEC-291). Set only by the verify admin action. */
    isVerified: z.boolean().default(false),
    /** Timestamp of the last verification action. Null when never verified. */
    verifiedAt: z.coerce.date().nullable().optional(),
    /** Admin user who performed the last verify/unverify action. */
    verifiedById: UserIdSchema.nullable().optional(),

    /**
     * Publication state of the listing (`PublicationStatusEnum`, the `listing`
     * state of `V/03` §9). It replaces the old lifecycle, visibility and
     * moderation columns (HOS-1641): only `PUBLISHED` is public.
     * Server-managed: written ONLY by the PB publication transitions, never
     * through a create/update input (it is omitted from those schemas).
     */
    publicationStatus: PublicationStatusEnumSchema,

    // Base field groups — spread in the same order as AccommodationSchema
    ...BaseReviewFields,
    ...BaseSeoFields,
    ...BaseContactFields,
    ...SocialNetworkFields,
    ...OpeningHoursFields,
    ...BaseMediaFields,
    ...BaseVideosFields,
    ...BaseAdminFields,
    ...TagsFields,
    ...BaseAuditFields,

    /**
     * FAQs belonging to this entity, loaded from the dedicated `venue_faqs`
     * table and embedded in the detail payload.
     *
     * Built from `venueFaqSchema` with its identity fields made OPTIONAL, which is
     * doing two jobs at once:
     *
     *  - It DECLARES `id`, so Zod stops stripping it. The field used to be typed
     *    `z.array(BaseFaqSchema)`, and that base is deliberately identity-less —
     *    it is what `FaqCreatePayloadSchema` and `BaseFaqPublicSchema` are picked
     *    from, and what the per-entity subtypes extend by ADDING `id` + the owner
     *    FK. Undeclared meant stripped, so every embedded FAQ came out with no
     *    id even though the rows carry a real UUID. Consumers key their rows and
     *    their "which one am I editing" state off that id, so a blank one made
     *    all FAQs indistinguishable.
     *  - It keeps both fields OPTIONAL rather than adopting the subtype whole,
     *    because requiring them would TIGHTEN a published schema — forbidden by
     *    the additive-only compatibility policy (see `packages/schemas/CLAUDE.md`
     *    and `docs/guides/schema-compat-policy.md`). Historic payloads without an
     *    id must keep parsing; the same call was made for `pointsOfInterest`'s
     *    `relation` in HOS-146.
     */
    faqs: z.array(VenueFaqSchema.partial({ id: true, venueId: true })).optional(),

    /**
     * Granular rating breakdown (food / service / ambiance / value).
     * Aggregate of individual `venueReview` records. Null when no
     * reviews have been submitted yet.
     */
    rating: VenueRatingSchema.nullish()
});

/** TypeScript type inferred from {@link VenueSchema}. */
export type Venue = z.infer<typeof VenueSchema>;
