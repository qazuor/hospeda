import { z } from 'zod';
import { PaginationMetadataSchema } from '../../api/response/base-response.schema.js';
import { AccountAccessEmailSchema } from '../../entities/account-access/account-access.http.schema.js';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';
import type { AgreementCycle } from './agreement-constants.js';
import { PlanPaymentMethodSchema } from './plan-payment-methods.schema.js';
import { AdminSubscriptionStatusSchema } from './subscription-admin.schema.js';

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

/**
 * Body of `POST /:id/versions`. `replacingVersionId` names the pending offer the caller saw: the
 * terms then replace that offer or nothing, and are never published as a price decrease.
 */
export const AgreementVersionPublishRequestSchema = z
    .strictObject({ ...agreementTermsShape, replacingVersionId: z.uuid().optional() })
    .refine(graceMatchesMethod, graceMismatch);
/** Parsed body of `POST /:id/versions`. */
export type AgreementVersionPublishRequest = z.infer<typeof AgreementVersionPublishRequestSchema>;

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
        proposalId: z.string().uuid().optional(),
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

/** A title to settle before activation: it warns an offer and refuses its authorization (D52). */
export const AgreementOfferWarningSchema = z.strictObject({
    reason: z.enum([
        'AGREEMENT_VERTICAL_HAS_LIVE_SUBSCRIPTION',
        'AGREEMENT_VERTICAL_HAS_PERMANENT_GRANT'
    ]),
    row: AgreementBlockingRowSchema,
    /** `null` when the title has no known end. */
    serviceEndsAt: z.string().datetime().nullable()
});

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
    warnings: z.array(AgreementOfferWarningSchema),
    /** Hard refusals only; `valid` ignores `warnings`. */
    blocking: z.array(AgreementBlockingRowSchema)
});
/** Answer of both previews. */
export type AdminAgreementPreviewResponse = z.infer<typeof AdminAgreementPreviewResponseSchema>;

/** The closed agreement end-reason vocabulary, mirrored from `@repo/db` (AC-10.2). */
const AGREEMENT_END_REASONS = [
    'CUSTOMER_CANCELLED',
    'STAFF_CANCELLED',
    'ARREARS',
    'CHARGEBACK',
    'REVOKED',
    'PROVIDER_CANCELLED',
    'FIRST_CHARGE_DECLINED',
    'CUSTOMER_CONTINUED_WITHOUT_AGREEMENT',
    'OFFER_EXPIRED',
    'WITHDRAWN'
] as const;

/** The state of the current offer's payment link; never the token (D21). */
export const AdminAgreementLinkStateSchema = z.strictObject({
    /** NONE: no link was ever issued for the current offered version. */
    state: z.enum(['NONE', 'OPEN', 'CONSUMED', 'REVOKED', 'EXPIRED']),
    locale: z.enum(['es', 'en', 'pt']).nullable(),
    expiresAt: z.string().datetime().nullable(),
    consumedAt: z.string().datetime().nullable(),
    revokeReason: z.enum(['REGENERATED', 'VERSION_CLOSED', 'STAFF_REVOKED', 'ACTIVATED']).nullable()
});
/** Parsed state of the current offer's payment link. */
export type AdminAgreementLinkState = z.infer<typeof AdminAgreementLinkStateSchema>;

/** One line of a version with its complements, as the detail shows it. */
export const AdminAgreementLineSchema = z.strictObject({
    vertical: VerticalEnumSchema,
    planId: z.string().uuid(),
    planVersionId: z.string().uuid(),
    planName: z.string(),
    complements: z.array(
        z.strictObject({
            addonVersionId: z.string().uuid(),
            slug: z.string(),
            name: z.string(),
            quantity: z.number().int().positive()
        })
    )
});
/** Parsed line of a version. */
export type AdminAgreementLine = z.infer<typeof AdminAgreementLineSchema>;

/** One immutable version of an agreement, newest first in the detail. */
export const AdminAgreementVersionSchema = z.strictObject({
    versionId: z.string().uuid(),
    versionNumber: z.number().int().positive(),
    changeKind: z.enum(['INITIAL', 'DECREASE']),
    status: z.enum(['OFFERED', 'APPLYING', 'ACTIVE', 'SUPERSEDED', 'WITHDRAWN', 'FAILED', 'ENDED']),
    paymentMethod: z.enum(['CARD', 'MANUAL']),
    amountMinor: z.number().int().positive(),
    currency: z.literal('ARS'),
    cycle: z.enum(AGREEMENT_CYCLES),
    /** null for MANUAL. */
    graceDays: z.number().int().nonnegative().nullable(),
    lines: z.array(AdminAgreementLineSchema).min(1),
    items: z.array(z.string()),
    activatedAt: z.string().datetime().nullable(),
    closedAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime()
});
/** Parsed version of an agreement. */
export type AdminAgreementVersion = z.infer<typeof AdminAgreementVersionSchema>;

/** Answer of `GET /` (the agreements list). */
export const AdminAgreementListResponseSchema = z.strictObject({
    items: z.array(
        z.strictObject({
            agreementId: z.string().uuid(),
            tradeName: z.string(),
            customer: z.strictObject({
                userId: z.string().uuid(),
                email: z.string(),
                displayName: z.string().nullable()
            }),
            status: z.enum(['OFFERED', 'ACTIVE', 'ENDED', 'WITHDRAWN']),
            /** The ACTIVE version, else the OFFERED one, else the last closed one. */
            currentVersion: z.strictObject({
                versionId: z.string().uuid(),
                status: AdminAgreementVersionSchema.shape.status,
                paymentMethod: z.enum(['CARD', 'MANUAL']),
                amountMinor: z.number().int().positive(),
                cycle: z.enum(AGREEMENT_CYCLES),
                verticals: z.array(VerticalEnumSchema).min(1)
            }),
            /** The payer the realign rule resolves (AC-10.2). */
            payerStatus: AdminSubscriptionStatusSchema.nullable(),
            createdAt: z.string().datetime()
        })
    ),
    pagination: PaginationMetadataSchema
});
/** Parsed answer of `GET /`. */
export type AdminAgreementListResponse = z.infer<typeof AdminAgreementListResponseSchema>;

/** Answer of `GET /:id` (the agreement detail; never the token). */
export const AdminAgreementDetailResponseSchema = z.strictObject({
    agreementId: z.string().uuid(),
    tradeName: z.string(),
    customer: z.strictObject({
        userId: z.string().uuid(),
        email: z.string(),
        displayName: z.string().nullable(),
        /** false: unclaimed account; the detail shows "Account not activated yet" (D47). */
        claimed: z.boolean(),
        /** A `partners` row has this owner; with a Partner line and false, the detail shows a notice (AC-1.13). */
        hasPartnerProfile: z.boolean(),
        /** Default of the link's language select. */
        accountLocale: z.enum(['es', 'en', 'pt'])
    }),
    status: z.enum(['OFFERED', 'ACTIVE', 'ENDED', 'WITHDRAWN']),
    endReason: z.enum(AGREEMENT_END_REASONS).nullable(),
    endedAt: z.string().datetime().nullable(),
    internalNotes: z.string().nullable(),
    versions: z.array(AdminAgreementVersionSchema).min(1),
    /** Bounded, version-scoped history; the detail read always answers it. */
    responseHistory: z.strictObject({
        states: z.array(
            z.strictObject({
                versionId: z.string().uuid(),
                interestedAt: z.string().datetime().nullable(),
                waitingForTitles: z.boolean(),
                responseExpiresAt: z.string().datetime().nullable()
            })
        ),
        adjustments: z
            .array(
                z.strictObject({
                    id: z.string().uuid(),
                    versionId: z.string().uuid(),
                    message: z.string(),
                    createdAt: z.string().datetime()
                })
            )
            .max(100),
        hasMore: z.boolean(),
        /** Current activation titles, classified by the domain, never by the browser. */
        warnings: z.array(AgreementOfferWarningSchema),
        /** Terms of the offered version that the activation refuses today. */
        problems: AdminAgreementPreviewResponseSchema.shape.problems
    }),
    /** The payer the realign rule resolves; `children` are only its children (AC-10.2). */
    payer: z
        .strictObject({
            subscriptionId: z.string().uuid(),
            status: AdminSubscriptionStatusSchema,
            nextChargeAt: z.string().datetime().nullable(),
            graceEndsAt: z.string().datetime().nullable(),
            serviceEndsAt: z.string().datetime().nullable(),
            /** When the paid service would end if staff scheduled the end now; ACTIVE payers only. */
            endsIfScheduledAt: z.string().datetime().nullable()
        })
        .nullable(),
    /** MANUAL only: the installment the "Payments" block registers or declares unpaid (AC-12.39). */
    openInstallment: z
        .strictObject({
            manualPaymentId: z.string().uuid(),
            amountMinor: z.number().int().positive(),
            periodStart: z.string().datetime(),
            dueAt: z.string().datetime(),
            lastPayableDay: z.string().date(),
            first: z.boolean()
        })
        .nullable(),
    children: z.array(
        z.strictObject({
            subscriptionId: z.string().uuid(),
            vertical: VerticalEnumSchema,
            status: AdminSubscriptionStatusSchema,
            /** mapPayerStatus(payer) disagrees with this row (drives "Realign children"). */
            misaligned: z.boolean(),
            openMarkId: z.string().uuid().nullable()
        })
    ),
    link: AdminAgreementLinkStateSchema,
    /** Open MOT:25-28 marks on the payer or the children (MOT:29's subject is a non-agreement PRINCIPAL). */
    openMarks: z.array(
        z.strictObject({
            markId: z.string().uuid(),
            reason: z.string(),
            subscriptionId: z.string().uuid()
        })
    )
});
/** Parsed answer of `GET /:id`. */
export type AdminAgreementDetailResponse = z.infer<typeof AdminAgreementDetailResponseSchema>;

/** Answer of `GET /customers/:userId/eligibility`: what the wizard steps 1 and 2 show. */
export const AdminAgreementEligibilityResponseSchema = z.strictObject({
    accountLocale: z.enum(['es', 'en', 'pt']),
    claimed: z.boolean(),
    /** Drives the notice of the Partner line (AC-1.13); a new customer has none. */
    hasPartnerProfile: z.boolean(),
    /** Every live title of the customer: none of them refuses an offer by itself (D52). */
    warnings: z.array(AgreementOfferWarningSchema),
    /** Hard refusals that need no chosen line; the preview lists the ones that do. */
    blocking: z.array(AgreementBlockingRowSchema),
    /** The customer's OFFERED or ACTIVE agreement; with both (D14), the OFFERED one. */
    currentAgreement: z
        .strictObject({
            agreementId: z.string().uuid(),
            status: z.enum(['OFFERED', 'ACTIVE']),
            payerStatus: AdminSubscriptionStatusSchema.nullable(),
            serviceEndsAt: z.string().datetime().nullable()
        })
        .nullable(),
    /**
     * Why an unanswered or still closing offer stops this customer from publishing something
     * not already covered (AC-19.4), as the publication guard decides it; null when nothing does.
     */
    publicationBlock: z
        .enum(['AGREEMENT_RESPONSE_REQUIRED', 'AGREEMENT_RESPONSE_CLOSING'])
        .nullable()
});
/** Parsed answer of `GET /customers/:userId/eligibility`. */
export type AdminAgreementEligibilityResponse = z.infer<
    typeof AdminAgreementEligibilityResponseSchema
>;

/** Answer of `POST /customers/lookup` (D47). */
export const AgreementCustomerLookupResponseSchema = z.discriminatedUnion('found', [
    z.strictObject({ found: z.literal(false) }),
    z.strictObject({
        found: z.literal(true),
        userId: z.string().uuid(),
        displayName: z.string().nullable(),
        /** false: the account is unclaimed. */
        claimed: z.boolean(),
        /** `isAccountUsable`: false for a banned or system account. */
        available: z.boolean()
    })
]);
/** Parsed answer of `POST /customers/lookup`. */
export type AgreementCustomerLookupResponse = z.infer<typeof AgreementCustomerLookupResponseSchema>;
