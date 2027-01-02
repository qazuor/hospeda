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

/** Where an offered agreement stands towards its customer's answer (A8). */
export const AgreementResponseStateSchema = z.enum([
    'READY',
    'WAITING_FOR_TITLES',
    'CLOSING',
    'EXPIRED'
]);

/** A live title of the customer that holds the activation back. It carries no id. */
const AgreementExistingTitleSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    kind: z.enum(['SUBSCRIPTION', 'PERMANENT_GRANT']),
    status: z.string(),
    /** When its service already ends; null when unknown, never guessed. */
    serviceEndsAt: z.string().datetime().nullable()
});

/** One adjustment the customer asked of the offered version. */
const AgreementAdjustmentEntrySchema = z.strictObject({
    requestId: z.string().uuid(),
    message: z.string(),
    createdAt: z.string().datetime()
});

/** A listing that is public today. */
const AgreementPublishedListingSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    listingId: z.string().uuid(),
    name: z.string()
});

/** The one thing an included vertical still needs from the customer. */
const AgreementNextActionSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    kind: z.enum(['CREATE_LISTING', 'COMPLETE_LISTING', 'USE_SERVICE', 'PARTNER_PROFILE']),
    /** The unpublished listing to finish; null for every other kind. */
    listingId: z.string().uuid().nullable(),
    /** The draft's name, so several can be told apart. */
    name: z.string().nullable()
});

/** The activated package (US-20). `highlighted` until the owner acknowledges it once. */
export const AgreementWelcomeSchema = z.strictObject({
    highlighted: z.boolean(),
    included: z.strictObject({
        lines: z.array(AgreementLineSummarySchema),
        items: AgreementItemsSchema
    }),
    published: z.array(AgreementPublishedListingSchema),
    nextActions: z.array(AgreementNextActionSchema)
});

export const AgreementsMineResponseSchema = z.strictObject({
    /**
     * One ACTIVE (its payer may be CANCEL_SCHEDULED) and one OFFERED (D14), ACTIVE first, plus any
     * withdrawn offer whose payment attempt is still being closed (`responseState: CLOSING`).
     */
    agreements: z.array(
        z.strictObject({
            agreementId: z.string().uuid(),
            status: z.enum(['OFFERED', 'ACTIVE', 'WITHDRAWN']),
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
                .nullable(),
            /** null for an ACTIVE agreement. */
            responseState: AgreementResponseStateSchema.nullable(),
            /** null while waiting for titles, and when no window was ever opened. */
            responseExpiresAt: z.string().datetime().nullable(),
            interestRecorded: z.boolean(),
            /** History of the shown version only. */
            adjustmentRequests: z.array(AgreementAdjustmentEntrySchema),
            existingTitles: z.array(AgreementExistingTitleSchema),
            /** False once closing or expired, and under read-only impersonation. */
            canRespond: z.boolean(),
            /** MANUAL only: the issued installment lapsed; unlike waiting, nothing reissues it. */
            installmentLapsed: z.boolean(),
            /** Only for an ACTIVE agreement. */
            welcome: AgreementWelcomeSchema.nullable()
        })
    )
});

/** Query of the continuation preview: the offered version being looked at. */
export const AgreementContinuationPreviewQuerySchema = z.strictObject({
    versionId: z.string().uuid()
});

/** What continuing without the agreement certainly means (AC-19.6). */
export const AgreementContinuationConsequenceSchema = z.enum([
    'SEPARATE_SUBSCRIPTIONS',
    'PUBLIC_PRICES_APPLY',
    'BILLING_DATES_MAY_DIFFER',
    'BILLING_DATES_DIFFER'
]);

export const AgreementContinuationPreviewSchema = z.strictObject({
    versionId: z.string().uuid(),
    itemsForgone: z.strictObject({
        lines: z.array(AgreementLineSummarySchema).min(1),
        items: AgreementItemsSchema
    }),
    billingConsequences: z.array(AgreementContinuationConsequenceSchema),
    /**
     * How much more the equivalent public plans cost per cycle (AC-19.6). null unless the
     * public quote is complete and strictly greater than the offer: no claim otherwise.
     */
    comparison: z
        .strictObject({
            differenceMinor: z.number().int().positive(),
            currency: z.literal('ARS'),
            cycle: z.enum(['monthly', 'annual'])
        })
        .nullable()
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
    // Offered terms remain visible; reasons would expose the customer's other billing.
    z.strictObject({ state: z.literal('BLOCKED'), ...AgreementLinkSummarySchema.shape }),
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
export type AgreementWelcome = z.infer<typeof AgreementWelcomeSchema>;
export type AgreementResponseState = z.infer<typeof AgreementResponseStateSchema>;
export type AgreementContinuationPreview = z.infer<typeof AgreementContinuationPreviewSchema>;
export type AgreementLinkResolveResponse = z.infer<typeof AgreementLinkResolveResponseSchema>;
export type AgreementLinkAuthorizeResponse = z.infer<typeof AgreementLinkAuthorizeResponseSchema>;
export type AgreementAuthorizeResponse = z.infer<typeof AgreementAuthorizeResponseSchema>;
export type AgreementLinkTokenInput = z.infer<typeof AgreementLinkTokenInputSchema>;
export type AgreementLinkAuthorizeInput = z.infer<typeof AgreementLinkAuthorizeInputSchema>;
export type AgreementAuthorizeInput = z.infer<typeof AgreementAuthorizeInputSchema>;
