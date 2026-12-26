import { z } from 'zod';
import {
    PROVIDER_AMOUNT_CEILING_MINOR,
    PROVIDER_AMOUNT_FLOOR_MINOR
} from '../../api/billing/provider-amount-bounds.js';

/**
 * Commercial agreement settings (HOS-2211). Both rows are written by the app:
 * no migration or seed creates them.
 */

/**
 * Value of `billing.agreementDefaults`: what the agreement wizard prefills and
 * what bounds CARD agreements. A closed object written whole; an absent row
 * reads as {@link AGREEMENT_DEFAULTS}.
 */
export const AgreementDefaultsValueSchema = z.strictObject({
    /** Grace days the wizard prefills for a CARD agreement. */
    defaultGraceDays: z.number().int().min(0),
    /** Highest charge a CARD agreement may ask for, in ARS centavos. */
    maxChargeMinor: z
        .number()
        .int()
        .min(PROVIDER_AMOUNT_FLOOR_MINOR)
        .max(PROVIDER_AMOUNT_CEILING_MINOR),
    /** Days an activation link stays usable. */
    linkExpiryDays: z.number().int().min(1).max(60),
    /** Hours after which a CARD application still in progress is stale. */
    applyingStaleHours: z.number().int().min(1).max(168)
});

/** Parsed value of `billing.agreementDefaults`. */
export type AgreementDefaultsValue = z.infer<typeof AgreementDefaultsValueSchema>;

/** The values in force while `billing.agreementDefaults` was never written. */
export const AGREEMENT_DEFAULTS: Readonly<AgreementDefaultsValue> = Object.freeze({
    defaultGraceDays: 10,
    maxChargeMinor: PROVIDER_AMOUNT_CEILING_MINOR,
    linkExpiryDays: 14,
    applyingStaleHours: 24
});

/**
 * Value of `billing.manualPaymentInstructions`: the ONE text every MANUAL
 * agreement shows. An absent row, or an empty text, means the customer sees the
 * default copy (the team sends the details).
 */
export const ManualPaymentInstructionsValueSchema = z.strictObject({
    text: z.string().max(2000)
});

/** Parsed value of `billing.manualPaymentInstructions`. */
export type ManualPaymentInstructionsValue = z.infer<typeof ManualPaymentInstructionsValueSchema>;
