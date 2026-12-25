import { z } from 'zod';

/**
 * WhatsApp (Meta) monthly spend alert schemas (HOS-3020).
 *
 * Money is always an integer micro-USD (1 USD = 1,000,000). Meta prices are
 * commercial data: they are loaded by the owner in the admin, never written in
 * the code (G7).
 *
 * @module entities/whatsapp/whatsapp-spend
 */

/**
 * Pricing categories Meta reports on status callbacks that can be billed. The
 * admin form offers one price field per entry; a category outside this list is
 * still stored and, being unpriced, raises the unpriced alert.
 */
export const WHATSAPP_PRICING_CATEGORIES = [
    'marketing',
    'marketing_lite',
    'utility',
    'authentication',
    'authentication_international',
    'service'
] as const;

/** Value of `platform_settings.key = 'whatsapp.spendAlert'`. */
export const WhatsAppSpendAlertSettingsSchema = z.object({
    /** Monthly spend thresholds, each one alerts once per month. */
    thresholdsMicroUsd: z
        .array(z.number().int().positive())
        .min(1)
        .max(10)
        .refine((values) => new Set(values).size === values.length, {
            message: 'Thresholds must be different from each other'
        }),
    /** Price of one delivered message per Meta pricing category. */
    pricesMicroUsd: z.record(z.string().min(1).max(32), z.number().int().nonnegative()),
    /** Alert recipients; empty falls back to the operations mailboxes. */
    recipients: z.array(z.string().email()).max(10)
});

/** Parsed spend alert settings. */
export type WhatsAppSpendAlertSettings = z.infer<typeof WhatsAppSpendAlertSettingsSchema>;

/** Spend of one pricing category in a month. */
export const WhatsAppSpendCategorySchema = z.object({
    category: z.string(),
    /** Billable messages Meta reports as delivered. */
    messages: z.number().int().nonnegative(),
    /** Configured price, `null` when none is loaded for the category. */
    priceMicroUsd: z.number().int().nonnegative().nullable(),
    spendMicroUsd: z.number().int().nonnegative()
});

/** One category row of the spend summary. */
export type WhatsAppSpendCategory = z.infer<typeof WhatsAppSpendCategorySchema>;

/** One alert fired in a month. `thresholdMicroUsd: 0` is the unpriced-messages alert. */
export const WhatsAppSpendAlertSchema = z.object({
    thresholdMicroUsd: z.number().int().nonnegative(),
    spendMicroUsd: z.number().int().nonnegative(),
    unpricedMessages: z.number().int().nonnegative(),
    triggeredAt: z.string().datetime({ offset: true }),
    emailSentAt: z.string().datetime({ offset: true }).nullable()
});

/** One fired alert. */
export type WhatsAppSpendAlert = z.infer<typeof WhatsAppSpendAlertSchema>;

/** Response of `GET /api/v1/admin/whatsapp-assistant/spend`. */
export const WhatsAppSpendStatusSchema = z.object({
    /** Argentina calendar month, `YYYY-MM`. */
    month: z.string(),
    estimatedSpendMicroUsd: z.number().int().nonnegative(),
    billableMessages: z.number().int().nonnegative(),
    /** Billable messages of categories with no price loaded (not in the estimate). */
    unpricedMessages: z.number().int().nonnegative(),
    categories: z.array(WhatsAppSpendCategorySchema),
    /** `null` when the setting was never written or is invalid. */
    thresholdsMicroUsd: z.array(z.number().int()).nullable(),
    alerts: z.array(WhatsAppSpendAlertSchema)
});

/** The month's spend status. */
export type WhatsAppSpendStatus = z.infer<typeof WhatsAppSpendStatusSchema>;
