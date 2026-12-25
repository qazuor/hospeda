import { z } from 'zod';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';

/**
 * WhatsApp assistant linking schemas (HOS-2185 spec 6.4, AC-5).
 *
 * Responses of the three protected endpoints under
 * `/api/v1/protected/whatsapp-assistant`. None of them has a request body: the
 * actor is the session user, so there is nothing to validate on the way in.
 *
 * @module entities/whatsapp/whatsapp-link
 */

/**
 * Response of `POST /link-code`.
 *
 * The plain code is shown once and never stored (only its sha256 is).
 */
export const WhatsAppLinkCodeResponseSchema = z.object({
    /** Single-use code in the `HOS-XXXX-XXXX` format. */
    code: z.string().regex(/^HOS-[A-Z0-9]{4}-[A-Z0-9]{4}$/),
    /** When the code stops being accepted. */
    expiresAt: z.coerce.date(),
    /**
     * `https://wa.me/<number>?text=<code>` link that opens the chat with the
     * code prefilled, or `null` when the assistant's public number is not
     * configured (the panel then shows the code and asks the user to send it).
     */
    waMeUrl: z.string().url().nullable(),
    /**
     * Hospeda's assistant number, formatted for people (e.g. `+54 9 343 543-1234`),
     * so the user can find the chat without the `wa.me` link (HOS-3236). `null`
     * when the number is not configured. Defaults to `null` when absent, so a
     * client parsing a response from an API that predates the field keeps working.
     */
    assistantPhone: z.string().min(1).nullable().default(null)
});

/** TypeScript type inferred from {@link WhatsAppLinkCodeResponseSchema}. */
export type WhatsAppLinkCodeResponse = z.infer<typeof WhatsAppLinkCodeResponseSchema>;

/** A quota limit: a non-negative integer, or the literal `'unlimited'`. */
const WhatsAppQuotaLimitSchema = z.union([z.number().int().nonnegative(), z.literal('unlimited')]);

/**
 * Where part of a quota term's limit comes from (HOS-2783 spec 6.8): the trial
 * plan for a trial term, or each plan, add-on or grant behind the monthly term.
 */
export const WhatsAppQuotaSourceSchema = z.object({
    sourceKind: z.enum(['TRIAL', 'PLAN', 'ADDON', 'COURTESY', 'PERMANENT_GRANT']),
    vertical: VerticalEnumSchema,
    /** `plan.name` or the add-on's name; `null` when there is none. Shown as stored. */
    name: z.string().nullable(),
    limit: WhatsAppQuotaLimitSchema
});

/** TypeScript type inferred from {@link WhatsAppQuotaSourceSchema}. */
export type WhatsAppQuotaSource = z.infer<typeof WhatsAppQuotaSourceSchema>;

/**
 * One WhatsApp quota term (HOS-2783 spec 6.5): the monthly quota or the trial
 * of one vertical, with its own counting window.
 */
export const WhatsAppQuotaTermSchema = z.object({
    /** `'monthly'` or `'trial:<vertical>'`. */
    id: z.string(),
    kind: z.enum(['trial', 'monthly']),
    limit: WhatsAppQuotaLimitSchema,
    used: z.number().int().nonnegative(),
    remaining: WhatsAppQuotaLimitSchema,
    /** ISO instant the window ends (exclusive): the end of the month or the trial's `endsAt`. */
    windowEndsAt: z.string().datetime(),
    sources: z.array(WhatsAppQuotaSourceSchema)
});

/** TypeScript type inferred from {@link WhatsAppQuotaTermSchema}. */
export type WhatsAppQuotaTerm = z.infer<typeof WhatsAppQuotaTermSchema>;

/** The period the panel words the usage over (HOS-2783 spec 6.7). */
export const WhatsAppUsagePeriodSchema = z.object({
    kind: z.enum(['calendar_month', 'trial_period', 'mixed']),
    /** ISO instant the period ends (exclusive). */
    endsAt: z.string().datetime()
});

/** TypeScript type inferred from {@link WhatsAppUsagePeriodSchema}. */
export type WhatsAppUsagePeriod = z.infer<typeof WhatsAppUsagePeriodSchema>;

/**
 * WhatsApp assistant usage against its quota (HOS-2185 T-049, HOS-2783 spec 6.8).
 *
 * The same numbers the gate enforces. `count` is the number of interactions
 * (one per owner message that got an answer), never the per-step model calls.
 * `count`, `limit` and `remaining` are the totals over `terms`, so
 * `count = limit - remaining` whenever the quota is limited (an overdrawn term
 * clamps at its limit). Every field is required (owner decision, HOS-2783 Q2).
 */
export const WhatsAppUsageSchema = z.object({
    /**
     * Interactions counted across the visible terms (`limit - remaining` when
     * limited). `0` when the plan has no access.
     */
    count: z.number().int().nonnegative(),
    /**
     * Limits summed over the terms, or `'unlimited'` when any of them is
     * unlimited. `0` when the plan has no access.
     */
    limit: WhatsAppQuotaLimitSchema,
    /** Balances summed over the terms; `0` means the assistant is cut off. */
    remaining: WhatsAppQuotaLimitSchema,
    /** `null` without access or when unlimited. */
    period: WhatsAppUsagePeriodSchema.nullable(),
    /** Terms with a limit above 0, in consumption order (trials, then monthly). */
    terms: z.array(WhatsAppQuotaTermSchema)
});

/** TypeScript type inferred from {@link WhatsAppUsageSchema}. */
export type WhatsAppUsage = z.infer<typeof WhatsAppUsageSchema>;

/**
 * Response of `GET /link`: whether the actor has an active link, plus the
 * assistant's access and usage this month.
 *
 * `phoneMasked` and `linkedAt` are `null` when `linked` is false. The phone is
 * always masked (only the last digits are shown), never the full number.
 * Access and usage do not depend on the link: they come from the plan.
 */
export const WhatsAppLinkStatusResponseSchema = z.object({
    /** True when the actor has an active (not revoked) link. */
    linked: z.boolean(),
    /** Masked number, e.g. `+54 ••• 3456`, or `null` when not linked. */
    phoneMasked: z.string().nullable(),
    /** When the link was created, or `null` when not linked. */
    linkedAt: z.coerce.date().nullable(),
    /** True when a plan, add-on or grant gives the actor the assistant. */
    hasAccess: z.boolean(),
    /**
     * True when the actor has no access and can get it through the add-on
     * (Basico and Pro plans); the panel then links to it.
     */
    addonAvailable: z.boolean(),
    /** Interactions used this month against the limit. */
    usage: WhatsAppUsageSchema,
    /**
     * Hospeda's assistant number, formatted for people (e.g. `+54 9 343 543-1234`),
     * so the user can find the chat without the `wa.me` link (HOS-3236). `null`
     * when the number is not configured. Defaults to `null` when absent, so a
     * client parsing a response from an API that predates the field keeps working.
     */
    assistantPhone: z.string().min(1).nullable().default(null)
});

/** TypeScript type inferred from {@link WhatsAppLinkStatusResponseSchema}. */
export type WhatsAppLinkStatusResponse = z.infer<typeof WhatsAppLinkStatusResponseSchema>;
