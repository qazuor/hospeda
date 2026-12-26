import { z } from 'zod';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';
import {
    SignupRejectionCauseSchema,
    StartSubscriptionRequestSchema
} from './subscription-start.schema.js';

const AgreementLineSummarySchema = z.strictObject({
    vertical: VerticalEnumSchema,
    planName: z.string(),
    /** Add-ons folded into the line's private plan, by name (D39). */
    complements: z.array(
        z.strictObject({
            slug: z.string(),
            name: z.string(),
            quantity: z.number().int().positive()
        })
    )
});

/** Free items of the version, in order (D40). */
const AgreementItemsSchema = z.array(z.string().min(1).max(300)).max(20);

/** CARD only, protected tier only: why the customer cannot authorize right now (the authorize dry run, "Authorization flow"; never PREVIOUS_ATTEMPT_CLOSING). */
export const AgreementAuthorizeBlockReasonSchema = z.enum([
    'AGREEMENT_PREVIOUS_NOT_ENDED',
    'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
    'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT',
    'AGREEMENT_AMOUNT_OUT_OF_RANGE',
    'AGREEMENT_TOURIST_VIP_REDUNDANT',
    'NEW_PAID_SIGNUPS_FROZEN'
]);

export const AgreementsMineResponseSchema = z.strictObject({
    /** At most two: one ACTIVE (its payer may be CANCEL_SCHEDULED) and one OFFERED (D14). ACTIVE first. */
    agreements: z
        .array(
            z.strictObject({
                agreementId: z.string().uuid(),
                status: z.enum(['OFFERED', 'ACTIVE']),
                tradeName: z.string(),
                /** The ACTIVE version of an ACTIVE agreement (never an APPLYING one), the OFFERED one of an OFFERED agreement. */
                version: z.strictObject({
                    versionId: z.string().uuid(),
                    paymentMethod: z.enum(['CARD', 'MANUAL']),
                    amountMinor: z.number().int().positive(),
                    currency: z.literal('ARS'),
                    cycle: z.enum(['monthly', 'annual']),
                    lines: z.array(AgreementLineSummarySchema).min(1),
                    items: AgreementItemsSchema
                }),
                /** CARD and ACTIVE only: the DECREASE being applied (AC-3.16); `version` stays the ACTIVE one. null otherwise. */
                pendingVersion: z
                    .strictObject({
                        amountMinor: z.number().int().positive(),
                        status: z.literal('APPLYING')
                    })
                    .nullable(),
                /** The live payer of that version, or null when none (OFFERED: never pressed, or abandoned). */
                payer: z
                    .strictObject({
                        subscriptionId: z.string().uuid(),
                        status: z.enum([
                            'PENDING_AUTHORIZATION',
                            'ACTIVE',
                            'GRACE_PERIOD',
                            'SUSPENDED',
                            'CANCEL_SCHEDULED'
                        ]),
                        nextChargeAt: z.string().datetime().nullable(),
                        graceEndsAt: z.string().datetime().nullable(),
                        serviceEndsAt: z.string().datetime().nullable(),
                        /** Masked declared payer email (e.g. j***@g***.com), null for MANUAL; protected only (AC-4.5). */
                        declaredPayerEmailMasked: z.string().nullable(),
                        /**
                         * CARD: true while its checkout can be continued (PENDING_AUTHORIZATION, creation
                         * applied, window open), so the card shows no email field (AC-3.18); false otherwise.
                         */
                        checkoutPending: z.boolean(),
                        /**
                         * CARD, PENDING_AUTHORIZATION only: why the provider refused the last creation
                         * (`readCreationRejectionCause`), so a reload keeps the notice; null otherwise.
                         */
                        rejectionCause: SignupRejectionCauseSchema.nullable()
                    })
                    .nullable(),
                /** MANUAL only: the open installment, the first one included (AC-12.14); null otherwise. */
                openInstallment: z
                    .strictObject({
                        amountMinor: z.number().int().positive(),
                        periodStart: z.string().datetime(),
                        /** Exclusive end, never printed: the offer window for the first, `suspendsAt` for the rest. */
                        dueAt: z.string().datetime(),
                        /** YYYY-MM-DD, the day before `dueAt`; the only date the screens print (the 10th when opened on the 1st). */
                        lastPayableDay: z.string().date(),
                        first: z.boolean()
                    })
                    .nullable(),
                /**
                 * MANUAL with an open installment only: billing.manualPaymentInstructions, null when
                 * empty (default copy). Always null without an open installment: the client tells the
                 * two apart by `openInstallment` and then shows no payment instructions.
                 */
                howToPay: z.string().nullable(),
                /** null for ACTIVE and for MANUAL; for a CARD OFFERED, whether "Authorize" is enabled. */
                authorize: z
                    .discriminatedUnion('allowed', [
                        z.strictObject({ allowed: z.literal(true) }),
                        z.strictObject({
                            allowed: z.literal(false),
                            reason: AgreementAuthorizeBlockReasonSchema,
                            /** Only with AGREEMENT_PREVIOUS_NOT_ENDED. */
                            previousAgreementId: z.string().uuid().optional(),
                            /** Only with AGREEMENT_PREVIOUS_NOT_ENDED: the old payer's service_ends_at. */
                            availableAfter: z.string().datetime().optional(),
                            /** Only with the two VERTICAL_HAS_* reasons (the customer's own rows). */
                            blockingVerticals: z.array(VerticalEnumSchema).optional()
                        })
                    ])
                    .nullable()
            })
        )
        .max(2)
});

const AgreementLinkSummarySchema = z.strictObject({
    customerTradeName: z.string(),
    lines: z.array(AgreementLineSummarySchema).min(1),
    items: AgreementItemsSchema,
    amountMinor: z.number().int().positive(),
    currency: z.literal('ARS'),
    cycle: z.enum(['monthly', 'annual']),
    linkExpiresAt: z.string().datetime()
});

/** What the public link page renders for a token, closed by `state` (AC-4.12). */
export const AgreementLinkResolveResponseSchema = z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('AUTHORIZABLE'), ...AgreementLinkSummarySchema.shape }),
    z.strictObject({ state: z.literal('CHECKOUT_PENDING'), ...AgreementLinkSummarySchema.shape }),
    z.strictObject({
        state: z.literal('BLOCKED'),
        ...AgreementLinkSummarySchema.shape // no reason: it would describe the customer's other billing (AC-4.12)
    }),
    z.strictObject({
        state: z.literal('MANUAL_PAYMENT_DUE'),
        ...AgreementLinkSummarySchema.shape,
        dueAt: z.string().datetime(), // exclusive end, never printed, as in openInstallment
        lastPayableDay: z.string().date(),
        howToPay: z.string().nullable()
    })
]);

/** Public answer of `POST /authorize`: where to continue the checkout, and whether it was reused. */
export const AgreementLinkAuthorizeResponseSchema = z.strictObject({
    checkoutUrl: z.string().url(),
    reused: z.boolean()
});

/** Protected answer of the session authorize: the payer subscription and the masked email. */
export const AgreementAuthorizeResponseSchema = z.strictObject({
    payerSubscriptionId: z.string().uuid(),
    checkoutUrl: z.string().url(),
    reused: z.boolean(),
    declaredPayerEmailMasked: z.string().nullable()
});

/** The token that identifies the link, sent by the public tier. */
export const AgreementLinkTokenInputSchema = z.strictObject({
    token: z.string().min(1)
});

/** Public authorize body: the token and an optional payer email. */
export const AgreementLinkAuthorizeInputSchema = z.strictObject({
    token: z.string().min(1),
    payerEmail: StartSubscriptionRequestSchema.shape.payerEmail.optional()
});

/** Protected authorize body: the version to authorize and an optional payer email. */
export const AgreementAuthorizeInputSchema = z.strictObject({
    versionId: z.string().uuid(),
    payerEmail: StartSubscriptionRequestSchema.shape.payerEmail.optional()
});

export type AgreementLineSummary = z.infer<typeof AgreementLineSummarySchema>;
export type AgreementItems = z.infer<typeof AgreementItemsSchema>;
export type AgreementAuthorizeBlockReason = z.infer<typeof AgreementAuthorizeBlockReasonSchema>;
export type AgreementsMineResponse = z.infer<typeof AgreementsMineResponseSchema>;
export type AgreementLinkResolveResponse = z.infer<typeof AgreementLinkResolveResponseSchema>;
export type AgreementLinkAuthorizeResponse = z.infer<typeof AgreementLinkAuthorizeResponseSchema>;
export type AgreementAuthorizeResponse = z.infer<typeof AgreementAuthorizeResponseSchema>;
export type AgreementLinkTokenInput = z.infer<typeof AgreementLinkTokenInputSchema>;
export type AgreementLinkAuthorizeInput = z.infer<typeof AgreementLinkAuthorizeInputSchema>;
export type AgreementAuthorizeInput = z.infer<typeof AgreementAuthorizeInputSchema>;
