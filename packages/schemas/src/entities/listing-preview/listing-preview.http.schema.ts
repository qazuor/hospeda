import { z } from 'zod';
import { VerticalEnum } from '../../enums/vertical.enum.js';
import { AccommodationPublicDetailSchema } from '../accommodation/accommodation.access.schema.js';
import { ExperiencePublicSchema } from '../experience/experience.access.schema.js';
import { PublicExperienceDepartureSchema } from '../experience/experience-departure.schema.js';
import { NearbyPoiSchema } from '../point-of-interest/point-of-interest.nearby.schema.js';
import { VenuePublicSchema } from '../venue/venue.access.schema.js';

/** Days a preview link stays valid (HOS-354 §6.8). The editor copy reads it too. */
export const LISTING_PREVIEW_TTL_DAYS = 14;

/** A preview token: 32 random bytes as base64url (43 characters). */
export const ListingPreviewTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

/** `GET .../{id}/preview-link`: whether a live link exists, never its URL. */
export const ListingPreviewLinkStatusSchema = z.object({
    active: z.boolean(),
    /** When the live link expires; `null` when there is none. */
    expiresAt: z.coerce.date().nullable()
});
/** TypeScript type for {@link ListingPreviewLinkStatusSchema}. */
export type ListingPreviewLinkStatus = z.infer<typeof ListingPreviewLinkStatusSchema>;

/** `POST .../{id}/preview-link`: the raw token, returned once. */
export const ListingPreviewLinkIssueSchema = z.object({
    token: ListingPreviewTokenSchema,
    slug: z.string(),
    expiresAt: z.coerce.date()
});
/** TypeScript type for {@link ListingPreviewLinkIssueSchema}. */
export type ListingPreviewLinkIssue = z.infer<typeof ListingPreviewLinkIssueSchema>;

/** `DELETE .../{id}/preview-link`: idempotent revoke. */
export const ListingPreviewLinkRevokeSchema = z.object({ revoked: z.boolean() });
/** TypeScript type for {@link ListingPreviewLinkRevokeSchema}. */
export type ListingPreviewLinkRevoke = z.infer<typeof ListingPreviewLinkRevokeSchema>;

/**
 * Body of `POST /api/v1/public/listing-preview/view`. The token is not
 * shape-checked here: a malformed one answers the same 404 as any other miss.
 */
export const ListingPreviewViewInputSchema = z.object({ token: z.string().max(200) });

/** A draft may have an unfinished text, which the public schemas refuse. */
const UnfinishedTextFields = {
    summary: z.string(),
    description: z.string()
} as const;

/**
 * What a live preview link answers. A listing published meanwhile answers only
 * its address, so the page redirects; otherwise it carries exactly the public
 * payload of its vertical, stripped by the same public schema.
 */
export const ListingPreviewViewSchema = z.union([
    z.object({
        status: z.literal('published'),
        vertical: z.enum([VerticalEnum.ACCOMMODATION, VerticalEnum.VENUE, VerticalEnum.EXPERIENCE]),
        slug: z.string()
    }),
    z.object({
        status: z.literal('preview'),
        vertical: z.literal(VerticalEnum.ACCOMMODATION),
        slug: z.string(),
        listing: AccommodationPublicDetailSchema,
        nearbyPois: z.array(NearbyPoiSchema)
    }),
    z.object({
        status: z.literal('preview'),
        vertical: z.literal(VerticalEnum.VENUE),
        slug: z.string(),
        listing: VenuePublicSchema.extend(UnfinishedTextFields),
        nearbyPois: z.array(NearbyPoiSchema)
    }),
    z.object({
        status: z.literal('preview'),
        vertical: z.literal(VerticalEnum.EXPERIENCE),
        slug: z.string(),
        listing: ExperiencePublicSchema.extend(UnfinishedTextFields),
        nearbyPois: z.array(NearbyPoiSchema),
        departures: z.array(PublicExperienceDepartureSchema)
    })
]);
/** TypeScript type for {@link ListingPreviewViewSchema}. */
export type ListingPreviewView = z.infer<typeof ListingPreviewViewSchema>;
