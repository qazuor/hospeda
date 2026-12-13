import { z } from 'zod';

/**
 * WhatsApp assistant staff cost report schemas (HOS-2185 T-050, spec 6.7, G-6).
 *
 * The report backs `GET /api/v1/admin/whatsapp-assistant/cost-report`: per
 * person and per month, the interactions, the LLM cost recorded in `ai_usage`
 * and the delivered service messages Meta charges for. Money is always an
 * integer micro-USD (1 USD = 1,000,000), never a float.
 *
 * @module entities/whatsapp/whatsapp-cost-report
 */

/**
 * Query of the cost report (pagination is merged in by the admin list route).
 *
 * The Meta price per delivered service message is NOT a constant of the code
 * (G7, spec OQ-4): staff pass it for the run, and without it the Meta cost
 * columns stay `null` while the counts are still reported.
 */
export const WhatsAppCostReportQuerySchema = z.object({
    /** Argentina calendar month to report, `YYYY-MM`. */
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month must be YYYY-MM'),
    /**
     * Price of one delivered service message, in integer micro-USD. Applied to
     * every delivered message (the free tier is per number, not per person, so
     * it is not subtracted here).
     */
    metaMessagePriceMicroUsd: z.coerce.number().int().min(0).optional()
});

/** TypeScript type inferred from {@link WhatsAppCostReportQuerySchema}. */
export type WhatsAppCostReportQuery = z.infer<typeof WhatsAppCostReportQuerySchema>;

/**
 * One person's row of the cost report, before the identity is attached. The
 * aggregation produces these; the route adds `name` and `email` for the page
 * it returns.
 */
export const WhatsAppCostReportBaseRowSchema = z.object({
    /** The person, or `null` for anonymised rows of a deleted user. */
    userId: z.string().uuid().nullable(),
    /** Interactions answered (`whatsapp_assistant` rows), never model steps. */
    interactions: z.number().int().min(0),
    /** Model calls made (`whatsapp_assistant_step` rows). */
    llmCalls: z.number().int().min(0),
    /** LLM cost of the month: the sum over the step rows, in micro-USD. */
    llmCostMicroUsd: z.number().int().min(0),
    /** Outbound service messages Meta reports as `delivered` or `read`. */
    deliveredServiceMessages: z.number().int().min(0),
    /** Delivered messages times the price given in the query, or `null` without one. */
    metaCostMicroUsd: z.number().int().min(0).nullable(),
    /** LLM cost divided by interactions (rounded), or `null` with no interactions. */
    llmCostPerInteractionMicroUsd: z.number().int().min(0).nullable(),
    /**
     * LLM plus Meta cost divided by interactions (rounded), or `null` with no
     * interactions or no Meta price.
     */
    totalCostPerInteractionMicroUsd: z.number().int().min(0).nullable()
});

/** TypeScript type inferred from {@link WhatsAppCostReportBaseRowSchema}. */
export type WhatsAppCostReportBaseRow = z.infer<typeof WhatsAppCostReportBaseRowSchema>;

/**
 * One person's row of the cost report as the route answers it: the aggregate
 * plus the person's `name` and `email` (staff owner decision, HOS-2185 T-050).
 *
 * Both are `null`, never absent, when the row has no `userId` (the anonymised
 * bucket of deleted users) or the user no longer exists or is soft-deleted:
 * such a row carries no personal data.
 */
export const WhatsAppCostReportRowSchema = WhatsAppCostReportBaseRowSchema.extend({
    /** Display name of the person, or `null` when unknown or deleted. */
    name: z.string().nullable(),
    /** Email of the person, or `null` when unknown or deleted. */
    email: z.string().nullable()
});

/** TypeScript type inferred from {@link WhatsAppCostReportRowSchema}. */
export type WhatsAppCostReportRow = z.infer<typeof WhatsAppCostReportRowSchema>;

/**
 * Month-wide figures of the cost report. They cover EVERY person (and the
 * messages that have no person), never just the page returned.
 */
export const WhatsAppCostReportSummarySchema = z.object({
    /** The reported Argentina calendar month, `YYYY-MM`. */
    month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
    /**
     * Service messages Meta reports as `delivered` or `read` in the month, over
     * the whole number: compare it with Meta's free service-message tier.
     */
    totalDeliveredServiceMessages: z.number().int().min(0),
    /**
     * Always `true`: Meta cost is gross because the free tier (per number, not
     * per person) is NOT subtracted.
     */
    metaCostIsUpperBound: z.literal(true),
    /** Human-readable statement of why Meta cost is an upper bound. */
    metaCostNote: z.string().min(1)
});

/** TypeScript type inferred from {@link WhatsAppCostReportSummarySchema}. */
export type WhatsAppCostReportSummary = z.infer<typeof WhatsAppCostReportSummarySchema>;

/** Response data of the cost report: one page of rows, its pagination and the month summary. */
export const WhatsAppCostReportResponseSchema = z.object({
    items: z.array(WhatsAppCostReportRowSchema),
    pagination: z.object({
        page: z.number().int().positive(),
        pageSize: z.number().int().positive(),
        total: z.number().int().min(0),
        totalPages: z.number().int().min(0),
        hasNextPage: z.boolean(),
        hasPreviousPage: z.boolean()
    }),
    summary: WhatsAppCostReportSummarySchema
});

/** TypeScript type inferred from {@link WhatsAppCostReportResponseSchema}. */
export type WhatsAppCostReportResponse = z.infer<typeof WhatsAppCostReportResponseSchema>;
