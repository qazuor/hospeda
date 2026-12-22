import { z } from 'zod';
import { BaseAuditFields } from '../../common/audit.schema.js';
import { OwnerPromotionIdSchema, UserIdSchema } from '../../common/id.schema.js';
import { BaseLifecycleFields } from '../../common/lifecycle.schema.js';
import { LifecycleStatusEnumSchema } from '../../enums/lifecycle-state.schema.js';
import {
    ACCOMMODATION_PROMOTION_DISCOUNT_TYPES,
    type OwnerPromotionDiscountTypeEnum,
    VENUE_PROMOTION_DISCOUNT_TYPES
} from '../../enums/owner-promotion-discount-type.enum.js';
import { OwnerPromotionDiscountTypeEnumSchema } from '../../enums/owner-promotion-discount-type.schema.js';
import { OwnerPromotionEntityTypeEnum } from '../../enums/owner-promotion-entity-type.enum.js';
import { OwnerPromotionEntityTypeEnumSchema } from '../../enums/owner-promotion-entity-type.schema.js';
import { TouristAudienceEnum } from '../../enums/tourist-audience.enum.js';
import { TouristAudienceEnumSchema } from '../../enums/tourist-audience.schema.js';
import { stripShapeDefaults } from '../../utils/utils.js';
import { VenueEventTimeSchema } from '../venue/subtypes/venue.event.schema.js';

/** Latest calendar year a promotion date may carry (the `timestamp` column and ISO-8601 stop at 4 digits). */
export const PROMOTION_DATE_MAX_YEAR = 9999;

/**
 * Whether a parsed date has a 4-digit year (HOS-3195).
 *
 * `new Date('20261-01-01')` is a VALID date in V8 (year 20261). It passes
 * `z.coerce.date()`, then serializes as `+020261-01-01T...`, which Postgres
 * refuses with 22007: a 500 for what is plain bad input. Refusing it at the
 * schema makes it a 400 `VALIDATION_ERROR`.
 */
export const hasSupportedPromotionYear = (value: Date): boolean => {
    const year = value.getUTCFullYear();
    return year >= 1 && year <= PROMOTION_DATE_MAX_YEAR;
};

/**
 * Refinement shared by every schema that carries the promotion target (HOS-2270).
 *
 * A promotion hangs from a listing through `entityType` + `entityId`. The pair is
 * consistent only when:
 * - a `venue` or `experience` promotion has an `entityId` (there is no "all venues" promotion);
 * - an `accommodation` promotion never uses the venue-only `special_offer`;
 * - a `venue` promotion never uses `free_night` nor `minNights`.
 *
 * Postgres enforces the first rule with a CHECK; checking it here turns a would-be
 * 23514 (HTTP 500) into a 400 `VALIDATION_ERROR`.
 *
 * Applied with `.superRefine()` at the LEAF schemas only. Zod 4 refuses `.omit()`
 * and `.pick()` on a refined object, so the schemas the access tiers derive from
 * stay plain ({@link OwnerPromotionObjectSchema}).
 */
export const refineOwnerPromotionTarget = (
    value: {
        entityType?: OwnerPromotionEntityTypeEnum | undefined;
        entityId?: string | null | undefined;
        discountType?: OwnerPromotionDiscountTypeEnum | undefined;
        minNights?: number | null | undefined;
    },
    ctx: z.RefinementCtx
): void => {
    const entityType = value.entityType ?? OwnerPromotionEntityTypeEnum.ACCOMMODATION;
    if (
        entityType === OwnerPromotionEntityTypeEnum.VENUE ||
        entityType === OwnerPromotionEntityTypeEnum.EXPERIENCE
    ) {
        const isExperience = entityType === OwnerPromotionEntityTypeEnum.EXPERIENCE;
        if (!value.entityId) {
            ctx.addIssue({
                code: 'custom',
                path: ['entityId'],
                message: isExperience
                    ? 'zodError.ownerPromotion.entityId.requiredForExperience'
                    : 'zodError.ownerPromotion.entityId.requiredForVenue'
            });
        }
        if (
            value.discountType !== undefined &&
            !(VENUE_PROMOTION_DISCOUNT_TYPES as readonly string[]).includes(value.discountType)
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['discountType'],
                message: isExperience
                    ? 'zodError.ownerPromotion.discountType.notForExperience'
                    : 'zodError.ownerPromotion.discountType.notForVenue'
            });
        }
        if (value.minNights !== undefined && value.minNights !== null) {
            ctx.addIssue({
                code: 'custom',
                path: ['minNights'],
                message: isExperience
                    ? 'zodError.ownerPromotion.minNights.notForExperience'
                    : 'zodError.ownerPromotion.minNights.notForVenue'
            });
        }
        return;
    }
    if (
        value.discountType !== undefined &&
        !(ACCOMMODATION_PROMOTION_DISCOUNT_TYPES as readonly string[]).includes(value.discountType)
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['discountType'],
            message: 'zodError.ownerPromotion.discountType.notForAccommodation'
        });
    }
};

/**
 * Owner Promotion entity object schema (unrefined).
 *
 * Kept as a plain `ZodObject` so `.pick()`, `.omit()` and `.extend()` keep
 * working. {@link OwnerPromotionSchema} is the same shape plus the target
 * refinement.
 */
export const OwnerPromotionObjectSchema = z.object({
    id: OwnerPromotionIdSchema,
    ...BaseAuditFields,
    ...BaseLifecycleFields,

    slug: z
        .string({
            message: 'zodError.ownerPromotion.slug.required'
        })
        .min(1, { message: 'zodError.ownerPromotion.slug.min' }),

    ownerId: UserIdSchema,

    /** Kind of listing the promotion hangs from (HOS-2270). */
    entityType: OwnerPromotionEntityTypeEnumSchema.default(
        OwnerPromotionEntityTypeEnum.ACCOMMODATION
    ),
    /**
     * Id of the listing the promotion hangs from. No foreign key (the target is
     * polymorphic): the service validates it exists and is the owner's. Null with
     * `entityType = 'accommodation'` means "all of the owner's accommodations".
     */
    entityId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }).nullable().optional(),

    title: z
        .string({
            message: 'zodError.ownerPromotion.title.required'
        })
        .min(1, { message: 'zodError.ownerPromotion.title.min' })
        .max(200, { message: 'zodError.ownerPromotion.title.max' }),

    description: z
        .string()
        .max(1000, { message: 'zodError.ownerPromotion.description.max' })
        .optional()
        .nullable(),

    discountType: OwnerPromotionDiscountTypeEnumSchema,

    discountValue: z
        .number({
            message: 'zodError.ownerPromotion.discountValue.required'
        })
        .min(0, { message: 'zodError.ownerPromotion.discountValue.min' }),

    minNights: z
        .number()
        .int({ message: 'zodError.ownerPromotion.minNights.int' })
        .min(1, { message: 'zodError.ownerPromotion.minNights.min' })
        .nullable()
        .optional(),

    validFrom: z.coerce
        .date({
            message: 'zodError.ownerPromotion.validFrom.required'
        })
        .refine(hasSupportedPromotionYear, {
            message: 'zodError.ownerPromotion.validFrom.invalidYear'
        }),

    validUntil: z.coerce
        .date({
            message: 'zodError.ownerPromotion.validUntil.invalid'
        })
        .refine(hasSupportedPromotionYear, {
            message: 'zodError.ownerPromotion.validUntil.invalidYear'
        })
        .nullable()
        .optional(),

    windowWeekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).nullable().optional(),
    windowStart: VenueEventTimeSchema.nullable().optional(),
    windowEnd: VenueEventTimeSchema.nullable().optional(),

    maxRedemptions: z
        .number()
        .int({ message: 'zodError.ownerPromotion.maxRedemptions.int' })
        .min(1, { message: 'zodError.ownerPromotion.maxRedemptions.min' })
        .nullable()
        .optional(),

    currentRedemptions: z
        .number()
        .int({ message: 'zodError.ownerPromotion.currentRedemptions.int' })
        .min(0, { message: 'zodError.ownerPromotion.currentRedemptions.min' })
        .default(0),

    /**
     * Tourist-tier visibility gate (HOS-21 D1). Additive: 'vip' tourists see
     * 'plus' + 'vip' rows, 'plus' tourists see 'plus' only. Owner self-service
     * (HOS-21 D2) — set directly through create/update, not server-managed.
     */
    touristAudience: TouristAudienceEnumSchema.default(TouristAudienceEnum.PLUS),

    /**
     * When the promotion first became ACTIVE (HOS-2589 §7.7). Server-managed: set
     * once by the service, never accepted in a create or update body.
     */
    firstActivatedAt: z.coerce.date().nullable().optional(),

    /**
     * When a «Solo VIP» promotion was paused because the owner's plan stopped
     * granting `vip_only_promotions` (HOS-2589 D-8). Server-managed; cleared on resume.
     */
    vipPausedAt: z.coerce.date().nullable().optional()
});

/**
 * Owner Promotion entity schema: the object plus the target refinement.
 */
export const OwnerPromotionSchema = OwnerPromotionObjectSchema.superRefine((value, ctx) => {
    refineOwnerPromotionTarget(value, ctx);
    const values = [value.windowWeekdays, value.windowStart, value.windowEnd];
    const presentCount = values.filter((entry) => entry !== undefined && entry !== null).length;
    if (presentCount !== 0 && presentCount !== 3) {
        ctx.addIssue({
            code: 'custom',
            path: ['windowWeekdays'],
            message: 'zodError.ownerPromotion.window.incomplete'
        });
    }
    if (
        value.windowWeekdays &&
        new Set(value.windowWeekdays).size !== value.windowWeekdays.length
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['windowWeekdays'],
            message: 'zodError.ownerPromotion.window.duplicateWeekday'
        });
    }
    if (
        value.windowStart !== null &&
        value.windowStart !== undefined &&
        value.windowStart === value.windowEnd
    ) {
        ctx.addIssue({
            code: 'custom',
            path: ['windowEnd'],
            message: 'zodError.ownerPromotion.window.sameTime'
        });
    }
});
export type OwnerPromotion = z.infer<typeof OwnerPromotionObjectSchema>;

/**
 * Create input for owner promotion, without the target refinement. Exists only
 * so the update and request schemas can derive from it; use
 * {@link OwnerPromotionCreateInputSchema} to validate.
 */
export const OwnerPromotionCreateInputBaseSchema = OwnerPromotionObjectSchema.omit({
    id: true,
    currentRedemptions: true,
    firstActivatedAt: true,
    vipPausedAt: true,
    createdAt: true,
    updatedAt: true,
    deletedAt: true,
    createdById: true,
    updatedById: true,
    deletedById: true
}).extend({
    slug: z
        .string({
            message: 'zodError.ownerPromotion.slug.required'
        })
        .min(1, { message: 'zodError.ownerPromotion.slug.min' })
        .optional(),
    // Absent means `accommodation` (the service fills it), so every pre-HOS-2270
    // caller of the create contract keeps compiling and working.
    entityType: OwnerPromotionEntityTypeEnumSchema.optional()
});

/**
 * Create input for owner promotion (service-level contract).
 */
// HOS-2361: `.strict()` so the retired `accommodationId` alias is a 400, not a silent drop.
export const OwnerPromotionCreateInputSchema =
    OwnerPromotionCreateInputBaseSchema.strict().superRefine(refineOwnerPromotionTarget);
export type OwnerPromotionCreateInput = z.infer<typeof OwnerPromotionCreateInputBaseSchema>;

/**
 * Update input for owner promotion.
 *
 * SPEC-063-gaps T-017 (GAP-016, AC-002-02): `.strict()` enforces that legacy keys
 * (e.g. `isActive`) are rejected at the route boundary with a 400 VALIDATION_ERROR
 * instead of being silently dropped by the Hono zValidator middleware.
 */
// Zod 4 .partial() keeps .default(); strip them so absent keys = no change (SPEC-217).
// The target TYPE (`entityType`) is fixed at creation: a body carrying it is a 400. An
// accommodation promotion may be re-pointed with `entityId` (HOS-2361: the only name
// the target has; the `accommodationId` alias is a 400). The service refuses an
// `entityId` on a venue or experience promotion.
export const OwnerPromotionUpdateInputSchema = z
    .object(
        stripShapeDefaults(OwnerPromotionCreateInputBaseSchema.omit({ entityType: true }).shape)
    )
    .partial()
    .strict();
export type OwnerPromotionUpdateInput = z.infer<typeof OwnerPromotionUpdateInputSchema>;

/**
 * Client-facing create request schema for owner promotions.
 *
 * Omits `ownerId` so the client cannot supply or forge it.
 * The route handler injects `ownerId` from the authenticated session actor.
 * This is the schema used as `requestBody` on POST /api/v1/protected/owner-promotions.
 */
export const OwnerPromotionCreateRequestSchema = OwnerPromotionCreateInputBaseSchema.omit({
    ownerId: true,
    windowWeekdays: true,
    windowStart: true,
    windowEnd: true,
    // The accommodation route fixes the target type (HOS-2270); it is re-declared below
    // as the accommodation literal. The id travels as `entityId` (HOS-2361).
    entityType: true
})
    .extend({ entityType: z.literal(OwnerPromotionEntityTypeEnum.ACCOMMODATION).optional() })
    .strict()
    .superRefine((value, ctx) => {
        if (
            value.discountType !== undefined &&
            !(ACCOMMODATION_PROMOTION_DISCOUNT_TYPES as readonly string[]).includes(
                value.discountType
            )
        ) {
            ctx.addIssue({
                code: 'custom',
                path: ['discountType'],
                message: 'zodError.ownerPromotion.discountType.notForAccommodation'
            });
        }
    });
export type OwnerPromotionCreateRequest = z.infer<typeof OwnerPromotionCreateRequestSchema>;

/**
 * Search input for owner promotions
 */
export const OwnerPromotionSearchSchema = z.object({
    ownerId: UserIdSchema.optional(),
    // HOS-2361: the target travels as `entityType` + `entityId` only.
    entityType: OwnerPromotionEntityTypeEnumSchema.optional(),
    entityId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }).optional(),
    discountType: OwnerPromotionDiscountTypeEnumSchema.optional(),
    lifecycleState: LifecycleStatusEnumSchema.optional(),
    page: z.coerce.number().int().min(1).default(1),
    // SPEC-063-gaps T-031 (GAP-041): `limit` → `pageSize` (monorepo convention).
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
export type OwnerPromotionSearchInput = z.infer<typeof OwnerPromotionSearchSchema>;
