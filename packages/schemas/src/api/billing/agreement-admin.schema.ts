import { z } from 'zod';
import { AccountAccessEmailSchema } from '../../entities/account-access/account-access.http.schema.js';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';
import type { AgreementCycle } from './agreement-constants.js';
import { PlanPaymentMethodSchema } from './plan-payment-methods.schema.js';

/**
 * Admin contracts of commercial agreements (HOS-2211): the terms of a version,
 * the creation of an agreement and the preview both share.
 *
 * Every object is closed (`z.strictObject`). An empty `lines`, an amount out of
 * range and grace days that reach the cycle length pass on purpose: they are
 * 422 business refusals of the offer service, so the preview can list them.
 */

const AGREEMENT_CYCLES = ['monthly', 'annual'] as const satisfies readonly AgreementCycle[];

/** One vertical of the agreement and the private plan version it gets. */
export const AgreementLineInputSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    planVersionId: z.string().uuid()
});
/** Parsed agreement line. */
export type AgreementLineInput = z.infer<typeof AgreementLineInputSchema>;

/** Fields shared by the creation of an agreement and by a new version of it. */
const agreementTermsShape = {
    paymentMethod: PlanPaymentMethodSchema,
    cycle: z.enum(AGREEMENT_CYCLES),
    amountMinor: z.number().int(),
    /** CARD: required. MANUAL: `null`, its term is the calendar (D29). */
    graceDays: z.number().int().nonnegative().nullable(),
    lines: z
        .array(AgreementLineInputSchema)
        .refine((lines) => new Set(lines.map((line) => line.vertical)).size === lines.length, {
            message: 'zodError.billing.agreement.lines.duplicateVertical'
        }),
    /** Free items, in display order (D40). */
    items: z.array(z.string().trim().min(1).max(300)).max(20)
};

/** Mirrors `ck_agreement_version_grace_method`: only CARD carries grace days. */
const graceMatchesMethod = (terms: {
    readonly paymentMethod: 'CARD' | 'MANUAL';
    readonly graceDays: number | null;
}): boolean => (terms.paymentMethod === 'CARD') === (terms.graceDays !== null);

const graceMismatch = {
    path: ['graceDays'],
    message: 'zodError.billing.agreement.graceDays.paymentMethodMismatch'
};

/** The terms of one version: body of `POST /:id/versions` and of its preview. */
export const AgreementVersionTermsSchema = z
    .strictObject(agreementTermsShape)
    .refine(graceMatchesMethod, graceMismatch);
/** Parsed terms of one version. */
export type AgreementVersionTerms = z.infer<typeof AgreementVersionTermsSchema>;

/** An existing account, or the data of the unclaimed one the offer creates (D47). */
export const AgreementCustomerSchema = z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('EXISTING'), userId: z.string().uuid() }),
    z.strictObject({
        kind: z.literal('NEW'),
        email: AccountAccessEmailSchema,
        name: z.string().trim().min(2).max(100),
        /** Staff declares that the customer asked for the account (HOS-354). */
        customerAsked: z.literal(true)
    })
]);
/** Parsed customer of a new agreement. */
export type AgreementCustomer = z.infer<typeof AgreementCustomerSchema>;

/** Body of `POST /` and `POST /preview`. */
export const AgreementCreateRequestSchema = z
    .strictObject({
        ...agreementTermsShape,
        customer: AgreementCustomerSchema,
        tradeName: z.string().trim().min(1).max(120),
        internalNotes: z.string().max(2000).optional()
    })
    .refine(graceMatchesMethod, graceMismatch);
/** Parsed body of `POST /` and `POST /preview`. */
export type AgreementCreateRequest = z.infer<typeof AgreementCreateRequestSchema>;

/** Body of `POST /:id/versions/:versionId/apply`; `{}` confirms nothing. */
export const AgreementVersionApplyInputSchema = z.strictObject({
    /** Provider amount staff saw and accepts to overwrite (AC-8.17). */
    confirmResendOverAmountMinor: z.number().int().optional()
});
/** Parsed body of `POST /:id/versions/:versionId/apply`. */
export type AgreementVersionApplyInput = z.infer<typeof AgreementVersionApplyInputSchema>;

/** Body of `POST /:id/end`. */
export const AgreementEndInputSchema = z.strictObject({
    mode: z.enum(['SCHEDULED', 'IMMEDIATE'])
});
/** Parsed body of `POST /:id/end`. */
export type AgreementEndInput = z.infer<typeof AgreementEndInputSchema>;

/** Every refusal the terms validation can list. */
export const AgreementProblemCodeSchema = z.enum([
    'AGREEMENT_NO_LINES',
    'AGREEMENT_LINE_NOT_PRIVATE',
    'AGREEMENT_LINE_NOT_CURRENT',
    'AGREEMENT_AMOUNT_OUT_OF_RANGE',
    'AGREEMENT_GRACE_NOT_BELOW_CYCLE',
    'AGREEMENT_TOURIST_VIP_REDUNDANT',
    'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
    'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
    'AGREEMENT_ALREADY_OFFERED',
    'AGREEMENT_ALREADY_LIVE',
    /** MANUAL only (D34). */
    'AGREEMENT_PREVIOUS_NOT_ENDED',
    /** The customer (D47); this one carries `userId` in `params`. */
    'AGREEMENT_CUSTOMER_EXISTS',
    'AGREEMENT_CUSTOMER_UNAVAILABLE'
]);
/** One refusal of the terms validation. */
export type AgreementProblemCode = z.infer<typeof AgreementProblemCodeSchema>;

/**
 * The one blocking-row shape: the preview's `blocking` and the
 * `details.blocking` of protected and admin 409s. Never in a public body (D21).
 */
export const AgreementBlockingRowSchema = z.strictObject({
    kind: z.enum(['SUBSCRIPTION', 'PERMANENT_GRANT']),
    id: z.string().uuid(),
    vertical: VerticalEnumSchema,
    status: z.string(),
    /** `null` for a `PERMANENT_GRANT`. */
    paymentMethod: z.string().nullable()
});
/** One row that blocks an agreement. */
export type AgreementBlockingRow = z.infer<typeof AgreementBlockingRowSchema>;

/** Answer of both previews. */
export const AdminAgreementPreviewResponseSchema = z.strictObject({
    /** `true` only when `problems` is empty. */
    valid: z.boolean(),
    /** Every failing check, not only the first one. */
    problems: z.array(
        z.strictObject({
            code: AgreementProblemCodeSchema,
            /** The line the problem is about, when it is about one. */
            vertical: VerticalEnumSchema.nullable(),
            /** Interpolation values of the message (floor, cap, cycle days, existing id). */
            params: z.record(z.string(), z.union([z.string(), z.number()])).optional()
        })
    ),
    blocking: z.array(AgreementBlockingRowSchema)
});
/** Answer of both previews. */
export type AdminAgreementPreviewResponse = z.infer<typeof AdminAgreementPreviewResponseSchema>;
