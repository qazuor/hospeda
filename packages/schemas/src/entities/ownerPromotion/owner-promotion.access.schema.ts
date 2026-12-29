import { z } from 'zod';
import {
    AccommodationAdminSchema,
    AccommodationProtectedCardSchema,
    AccommodationPublicCardSchema
} from '../accommodation/accommodation.access.schema.js';
import {
    UserAdminSchema,
    UserProtectedSchema,
    UserPublicSchema
} from '../user/user.access.schema.js';
import { OwnerPromotionObjectSchema } from './owner-promotion.schema.js';

/**
 * PUBLIC ACCESS SCHEMA
 *
 * Contains only the minimum data safe to expose to unauthenticated users.
 * Used for public promotion listing and detail pages.
 *
 * Picks specific fields from the full schema to ensure only public data is exposed.
 * Excludes ownership details and redemption tracking.
 */
export const OwnerPromotionPublicSchema = OwnerPromotionObjectSchema.pick({
    // Identification
    id: true,
    slug: true,

    // Target (HOS-2270): which listing the promotion hangs from. An accommodation
    // promotion with `entityId = null` is owner-wide.
    entityType: true,
    entityId: true,

    // Promotion content
    title: true,
    description: true,

    // Discount details (public)
    discountType: true,
    discountValue: true,
    minNights: true,

    // Validity period (public)
    validFrom: true,
    validUntil: true
}).extend({
    /** Resolved owner data (public tier). Available when the API joins the user. */
    owner: UserPublicSchema.optional(),
    /**
     * Resolved accommodation data (public tier). Available when the API joins the
     * record. Nullable because a promotion can target ALL of the owner's
     * accommodations (`entityId` is null), in which case the relation loader
     * returns `null` — `.optional()` alone rejects null and 500s the list.
     *
     * CARD tier, not `AccommodationPublicSchema`: the public `getById` route eager-loads
     * this relation (default relations) with no column allowlist, and the premium
     * rich-description gate never runs on a nested accommodation — so the full schema
     * here served ungated premium markdown.
     */
    accommodation: AccommodationPublicCardSchema.nullable().optional()
});

export type OwnerPromotionPublic = z.infer<typeof OwnerPromotionPublicSchema>;

/**
 * PROTECTED ACCESS SCHEMA
 *
 * Contains data for authenticated users, including ownership and redemption tracking.
 * Used for owner dashboards and authenticated promotion management.
 *
 * Extends public fields with ownership and operational data.
 */
export const OwnerPromotionProtectedSchema = OwnerPromotionObjectSchema.pick({
    // All public fields
    id: true,
    slug: true,
    // HOS-2270: the promotion target.
    entityType: true,
    entityId: true,
    title: true,
    description: true,
    discountType: true,
    discountValue: true,
    minNights: true,
    validFrom: true,
    validUntil: true,

    // Ownership
    ownerId: true,

    // Redemption tracking
    maxRedemptions: true,
    currentRedemptions: true,

    // Lifecycle state (SPEC-205 Phase 3): owners need to see DRAFT/ACTIVE/ARCHIVED
    // to manage their promotions from the web CRUD.
    lifecycleState: true,

    // HOS-2589: the owner's audience choice («Para todos» / «Solo VIP») and, when a
    // «Solo VIP» promotion was paused on the loss of `vip_only_promotions`, when.
    touristAudience: true,
    vipPausedAt: true,

    // Audit (for owners)
    createdAt: true,
    updatedAt: true
}).extend({
    /** Resolved owner data (protected tier). Available when the API joins the user. */
    owner: UserProtectedSchema.optional(),
    /**
     * Resolved accommodation data (protected tier). Available when the API joins
     * the record. Nullable because a promotion can target ALL of the owner's
     * accommodations (`entityId` is null), in which case the relation loader
     * returns `null` — `.optional()` alone rejects null and 500s the list
     * (the same fix the admin tier already carries).
     */
    accommodation: AccommodationProtectedCardSchema.nullable().optional()
});

export type OwnerPromotionProtected = z.infer<typeof OwnerPromotionProtectedSchema>;

/**
 * ADMIN ACCESS SCHEMA
 *
 * Contains ALL fields including sensitive admin-only data.
 * Used for admin dashboard, moderation, and management.
 *
 * Extends the full schema with relation objects (admin tier). The `lifecycleState`
 * field is already included via the base schema's `BaseLifecycleFields` spread.
 */
export const OwnerPromotionAdminSchema = OwnerPromotionObjectSchema.extend({
    /** Resolved on admin lists; false for deleted or missing accounts. */
    ownerExists: z.boolean().optional(),
    ownerName: z.string().nullable().optional(),
    entityName: z.string().nullable().optional(),
    /** Resolved owner data (admin tier). Available when the API joins the user. */
    owner: UserAdminSchema.nullable().optional(),
    /**
     * Resolved accommodation data (admin tier). Available when the API joins the
     * record. Nullable because a promotion can target ALL of the owner's
     * accommodations (`entityId` is null), in which case the relation loader
     * returns `null` — `.optional()` alone rejects null and 500s the admin list
     * (SPEC-143 smoke F-ADMIN-OWNERPROMO).
     */
    accommodation: AccommodationAdminSchema.nullable().optional()
});

export type OwnerPromotionAdmin = z.infer<typeof OwnerPromotionAdminSchema>;
