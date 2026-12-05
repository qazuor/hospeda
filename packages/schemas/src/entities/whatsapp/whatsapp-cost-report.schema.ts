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

/** One person's row of the cost report. */
export const WhatsAppCostReportRowSchema = z.object({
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

/** TypeScript type inferred from {@link WhatsAppCostReportRowSchema}. */
export type WhatsAppCostReportRow = z.infer<typeof WhatsAppCostReportRowSchema>;
