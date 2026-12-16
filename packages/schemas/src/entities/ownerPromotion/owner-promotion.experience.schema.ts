/**
 * Experience promotion schemas (HOS-2705).
 *
 * An experience owner creates and edits promotions through the routes that hang
 * from the experience (`/protected/experiences/{id}/promotions`). They mirror the
 * venue ones (percentage, fixed amount, free-text `special_offer`; no `minNights`,
 * no redemption cap) minus the weekly window, which is a venue-only concept.
 *
 * The owner, the target type and the target id never come from the body: the
 * route fixes them from the session and the `{id}` path parameter.
 */
import { z } from 'zod';
import { LifecycleStatusEnumSchema } from '../../enums/lifecycle-state.schema.js';
import { TouristAudienceEnumSchema } from '../../enums/tourist-audience.schema.js';
import { OwnerPromotionObjectSchema } from './owner-promotion.schema.js';
import { refineVenueBenefit, venuePromotionFields } from './owner-promotion.venue.schema.js';

const { window: _window, ...experiencePromotionFields } = venuePromotionFields;

/**
 * Create body of an experience promotion (`POST /protected/experiences/{id}/promotions`).
 *
 * `.strict()`: `window`, `minNights`, `accommodationId`, `maxRedemptions`, `ownerId`,
 * `entityType` and `entityId` in the body are a 400, never silently dropped.
 */
export const ExperiencePromotionCreateRequestSchema = z
    .object(experiencePromotionFields)
    .strict()
    .superRefine((value, ctx) => refineVenueBenefit(value, ctx));
/** Create body of an experience promotion. */
export type ExperiencePromotionCreateRequest = z.infer<
    typeof ExperiencePromotionCreateRequestSchema
>;

const { touristAudience: _touristAudience, ...updatableFields } = experiencePromotionFields;

/**
 * Update body of an experience promotion (PUT and PATCH). Partial and strict.
 * `lifecycleState` lets the owner pause or re-activate a promotion.
 */
export const ExperiencePromotionUpdateRequestSchema = z
    .object({
        ...updatableFields,
        // An absent key means "no change", so no default here.
        touristAudience: TouristAudienceEnumSchema.optional(),
        lifecycleState: LifecycleStatusEnumSchema
    })
    .partial()
    .strict()
    .superRefine((value, ctx) => refineVenueBenefit(value, ctx));
/** Update body of an experience promotion (PUT and PATCH). */
export type ExperiencePromotionUpdateRequest = z.infer<
    typeof ExperiencePromotionUpdateRequestSchema
>;

/** An experience promotion as the owner sees it. */
export const ExperiencePromotionProtectedSchema = OwnerPromotionObjectSchema.pick({
    id: true,
    slug: true,
    ownerId: true,
    entityType: true,
    entityId: true,
    title: true,
    description: true,
    discountType: true,
    discountValue: true,
    lifecycleState: true,
    touristAudience: true,
    vipPausedAt: true,
    validFrom: true,
    validUntil: true,
    createdAt: true,
    updatedAt: true
});
/** An experience promotion as the owner sees it. */
export type ExperiencePromotionProtected = z.infer<typeof ExperiencePromotionProtectedSchema>;

/** Narrow public shape for currently visible PLUS promotions on an experience detail. */
export const ExperiencePromotionPublicSchema = OwnerPromotionObjectSchema.pick({
    id: true,
    title: true,
    description: true,
    discountType: true,
    discountValue: true,
    validFrom: true,
    validUntil: true
});
/** The public shape of an experience promotion. */
export type ExperiencePromotionPublic = z.infer<typeof ExperiencePromotionPublicSchema>;

/** Public response for GET /public/experiences/{id}/promotions. */
export const ExperiencePromotionPublicListSchema = z.object({
    items: z.array(ExperiencePromotionPublicSchema)
});

/**
 * Response of `GET /protected/experiences/{id}/promotions`: the owner's promotions of
 * the experience plus the quota counters the editor needs. `maxActive` is
 * `2147483647` when the plan has no cap.
 */
export const ExperiencePromotionListOutputSchema = z.object({
    items: z.array(ExperiencePromotionProtectedSchema),
    meta: z.object({
        activeCount: z.number().int().min(0),
        maxActive: z.number().int().min(0)
    })
});
/** Response of the owner list: items plus quota counters. */
export type ExperiencePromotionListOutput = z.infer<typeof ExperiencePromotionListOutputSchema>;

/** Presence-only experience promotion summary attached to public cards. */
export const ExperiencePromoBadgeSchema = z.object({
    hasPromo: z.literal(true),
    vipOnly: z.boolean(),
    hasFreePromotion: z.boolean(),
    hasVipPromotion: z.boolean()
});
/** Presence-only promotion badge of an experience card. */
export type ExperiencePromoBadge = z.infer<typeof ExperiencePromoBadgeSchema>;
