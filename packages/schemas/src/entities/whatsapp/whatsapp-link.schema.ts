import { z } from 'zod';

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
    waMeUrl: z.string().url().nullable()
});

/** TypeScript type inferred from {@link WhatsAppLinkCodeResponseSchema}. */
export type WhatsAppLinkCodeResponse = z.infer<typeof WhatsAppLinkCodeResponseSchema>;

/**
 * Interactions used this month against the monthly limit (HOS-2185 T-049).
 *
 * The month is the Argentina calendar month, the same one the assistant's gate
 * enforces. `count` is the number of interactions (one per owner message that
 * got an answer), never the per-step model calls.
 */
export const WhatsAppUsageSchema = z.object({
    /** Interactions counted this month. `0` when the plan has no access. */
    count: z.number().int().nonnegative(),
    /**
     * Monthly limit summed over the verticals that grant access, or the literal
     * `'unlimited'` when any of them is unlimited (the resolver's own
     * representation). `0` when the plan has no access.
     */
    limit: z.union([z.number().int().nonnegative(), z.literal('unlimited')])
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
    usage: WhatsAppUsageSchema
});

/** TypeScript type inferred from {@link WhatsAppLinkStatusResponseSchema}. */
export type WhatsAppLinkStatusResponse = z.infer<typeof WhatsAppLinkStatusResponseSchema>;
