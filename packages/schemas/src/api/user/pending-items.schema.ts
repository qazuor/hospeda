import { z } from 'zod';

/**
 * Every kind of pending item the platform can report to the signed-in user.
 *
 * Append-only. Each added kind must have a source and client labels and icons.
 */
export const PendingItemKindSchema = z.enum([
    'guest_unread_messages',
    'owner_unread_messages',
    'benefit_usages_to_confirm',
    'reviews_to_answer',
    'plan_payment_overdue',
    'draft_missing_publish_data',
    /** Referrals (as referrer) that changed since Mi cuenta > Referidos was last viewed (HOS-3144). */
    'referral_updates',
    'agreement_installment_due'
]);

/** A kind of pending item. See {@link PendingItemKindSchema}. */
export type PendingItemKind = z.infer<typeof PendingItemKindSchema>;

/** How loudly a pending item should be presented, least to most urgent. */
export const PendingItemSeveritySchema = z.enum(['info', 'warning', 'critical']);

/** A pending-item severity. See {@link PendingItemSeveritySchema}. */
export type PendingItemSeverity = z.infer<typeof PendingItemSeveritySchema>;

/**
 * One group of things waiting on the user, as reported by one source.
 * A source that has nothing pending is omitted, never sent with `count: 0`.
 */
export const PendingItemSchema = z.object({
    kind: PendingItemKindSchema,
    /** Always at least 1. */
    count: z.number().int().positive(),
    /** Locale-less path; the web prefixes `/{lang}`. */
    href: z.string().startsWith('/'),
    severity: PendingItemSeveritySchema
});

/** A pending item. See {@link PendingItemSchema}. */
export type PendingItem = z.infer<typeof PendingItemSchema>;

/**
 * Response of `GET /api/v1/protected/me/pending`: everything waiting on the
 * signed-in user, in display order (severity, then registry order).
 */
export const PendingItemsResponseSchema = z.object({
    /** Sum of `items[].count`. */
    total: z.number().int().nonnegative(),
    items: z.array(PendingItemSchema).readonly(),
    /** True when at least one source failed or timed out, so the list may be incomplete. */
    partial: z.boolean()
});

/** The pending-items response. See {@link PendingItemsResponseSchema}. */
export type PendingItemsResponse = z.infer<typeof PendingItemsResponseSchema>;
