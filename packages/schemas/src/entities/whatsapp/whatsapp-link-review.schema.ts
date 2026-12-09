import { z } from 'zod';

/**
 * WhatsApp link review admin API schemas (HOS-2939 spec 6.8).
 *
 * A number already linked to another account asks, from the bot, to be freed;
 * an admin revokes the old link or rejects the request. These schemas back the
 * four admin routes under `/api/v1/admin/whatsapp-assistant/link-reviews`.
 * The old account's name and email only ever travel in these staff responses.
 *
 * @module entities/whatsapp/whatsapp-link-review
 */

/** States of a link review request (mirrors the database CHECK). */
export const WHATSAPP_LINK_REVIEW_STATUS_VALUES = [
    'PENDING',
    'REVOKED',
    'REJECTED',
    'SUPERSEDED'
] as const;

/** Status of a link review request. */
export const WhatsAppLinkReviewStatusSchema = z.enum(WHATSAPP_LINK_REVIEW_STATUS_VALUES);
/** TypeScript type inferred from {@link WhatsAppLinkReviewStatusSchema}. */
export type WhatsAppLinkReviewStatus = z.infer<typeof WhatsAppLinkReviewStatusSchema>;

/** Minimum length of the admin's reason (spec 6.8). */
export const WHATSAPP_LINK_REVIEW_REASON_MIN = 10;
/** Maximum length of the admin's reason (spec 6.8). */
export const WHATSAPP_LINK_REVIEW_REASON_MAX = 500;

/** Query of the admin list: status filter (default `PENDING`) and page/pageSize. */
export const WhatsAppLinkReviewListQuerySchema = z.object({
    status: WhatsAppLinkReviewStatusSchema.default('PENDING'),
    page: z.coerce.number().int().min(1).default(1),
    pageSize: z.coerce.number().int().min(1).max(100).default(20)
});
/** TypeScript type inferred from {@link WhatsAppLinkReviewListQuerySchema}. */
export type WhatsAppLinkReviewListQuery = z.infer<typeof WhatsAppLinkReviewListQuerySchema>;

/** One row of the admin list. */
export const WhatsAppLinkReviewListItemSchema = z.object({
    id: z.string().uuid(),
    /** The number that asks to be freed, full E.164 (staff only). */
    phoneE164: z.string(),
    status: WhatsAppLinkReviewStatusSchema,
    requestedAt: z.string(),
    resolvedAt: z.string().nullable(),
    /** `linked_at` of the number's current active link, null when it has none. */
    activeLinkLinkedAt: z.string().nullable(),
    /** `true` while the bot still owes the requester the outcome (spec D-5). */
    whatsappNoticePending: z.boolean()
});
/** TypeScript type inferred from {@link WhatsAppLinkReviewListItemSchema}. */
export type WhatsAppLinkReviewListItem = z.infer<typeof WhatsAppLinkReviewListItemSchema>;

/** Response of the admin list. */
export const WhatsAppLinkReviewListResponseSchema = z.object({
    items: z.array(WhatsAppLinkReviewListItemSchema),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int()
});
/** TypeScript type inferred from {@link WhatsAppLinkReviewListResponseSchema}. */
export type WhatsAppLinkReviewListResponse = z.infer<typeof WhatsAppLinkReviewListResponseSchema>;

/** An account as the admin sees it in the detail. */
export const WhatsAppLinkReviewAccountSchema = z.object({
    id: z.string().uuid(),
    email: z.string(),
    displayName: z.string().nullable(),
    /** `ACTIVE`, `INACTIVE`, ... of the account. */
    lifecycleState: z.string(),
    /** `true` when the account is soft-deleted. */
    deleted: z.boolean()
});
/** TypeScript type inferred from {@link WhatsAppLinkReviewAccountSchema}. */
export type WhatsAppLinkReviewAccount = z.infer<typeof WhatsAppLinkReviewAccountSchema>;

/** Response of the admin detail. */
export const WhatsAppLinkReviewDetailSchema = WhatsAppLinkReviewListItemSchema.extend({
    /** The internal reason of the resolution, when resolved by an admin. */
    resolutionReason: z.string().nullable(),
    resolvedBy: z.string().uuid().nullable(),
    requesterNotifiedAt: z.string().nullable(),
    /** The number's current active link, null when it has none any more. */
    activeLink: z
        .object({
            id: z.string().uuid(),
            linkedAt: z.string(),
            account: WhatsAppLinkReviewAccountSchema.nullable()
        })
        .nullable(),
    /** The account whose link code the requester sent (spec D-6), when known. */
    requesterAccount: WhatsAppLinkReviewAccountSchema.nullable(),
    /** `true` only for a PENDING request whose number still has an active link. */
    canResolve: z.boolean()
});
/** TypeScript type inferred from {@link WhatsAppLinkReviewDetailSchema}. */
export type WhatsAppLinkReviewDetail = z.infer<typeof WhatsAppLinkReviewDetailSchema>;

/** Body of revoke and reject: the admin's mandatory reason. */
export const WhatsAppLinkReviewResolveInputSchema = z.object({
    reason: z
        .string({ message: 'zodError.whatsappLinkReview.reason.required' })
        .trim()
        .min(WHATSAPP_LINK_REVIEW_REASON_MIN, {
            message: 'zodError.whatsappLinkReview.reason.min'
        })
        .max(WHATSAPP_LINK_REVIEW_REASON_MAX, {
            message: 'zodError.whatsappLinkReview.reason.max'
        })
});
/** TypeScript type inferred from {@link WhatsAppLinkReviewResolveInputSchema}. */
export type WhatsAppLinkReviewResolveInput = z.infer<typeof WhatsAppLinkReviewResolveInputSchema>;

/** Response of revoke and reject. */
export const WhatsAppLinkReviewResolveResultSchema = z.object({
    id: z.string().uuid(),
    status: WhatsAppLinkReviewStatusSchema
});
/** TypeScript type inferred from {@link WhatsAppLinkReviewResolveResultSchema}. */
export type WhatsAppLinkReviewResolveResult = z.infer<typeof WhatsAppLinkReviewResolveResultSchema>;
