/**
 * @module entities/commercial-proposal/commercial-proposal-conversion.schema
 *
 * Response of `GET /{id}/conversion` (HOS-3328, spec US-6): what an accepted
 * proposal hands to the agreement wizard. It only informs: reading it creates,
 * offers and links nothing.
 */

import { z } from 'zod';
import {
    COMMERCIAL_PROPOSAL_CYCLES,
    COMMERCIAL_PROPOSAL_PAYMENT_METHODS
} from './commercial-proposal.constants.js';
import { CommercialProposalDraftLineInputSchema } from './commercial-proposal.http.schema.js';
import {
    CommercialProposalContentSchema,
    CommercialProposalLineSchema
} from './commercial-proposal.schema.js';

/**
 * Something the wizard shows before the offer (AC-6.3). It never blocks here:
 * the agreement's own validations do.
 */
export const CommercialProposalConversionProblemSchema = z.object({
    code: z.enum(['PLAN_RETIRED', 'COMPLEMENT_RETIRED', 'AMOUNT_OUT_OF_BOUNDS']),
    /** For example `lines.0`, `lines.0.complements.1` or `amountMinor`. */
    path: z.string()
});

/** TypeScript type inferred from {@link CommercialProposalConversionProblemSchema}. */
export type CommercialProposalConversionProblem = z.infer<
    typeof CommercialProposalConversionProblemSchema
>;

/**
 * What a quoted plan version holds beyond the sold keys of its line. A private plan is built
 * from it, so a version published after the quote changes nothing. Admin only.
 */
export const CommercialProposalQuotedPlanSchema = z.object({
    planVersionId: z.string().uuid(),
    inheritsTouristVip: z.boolean(),
    /** Only keys that are not sold; the sold ones are the line's. */
    entitlements: CommercialProposalDraftLineInputSchema.shape.entitlements,
    limits: CommercialProposalDraftLineInputSchema.shape.limits
});

/** TypeScript type inferred from {@link CommercialProposalQuotedPlanSchema}. */
export type CommercialProposalQuotedPlan = z.infer<typeof CommercialProposalQuotedPlanSchema>;

/** Response of `GET /{id}/conversion`. */
export const CommercialProposalConversionSchema = z.object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    /** The accepted version, the one every other field comes from. */
    versionNumber: z.number().int().positive(),
    /**
     * Who the agreement is for. Without a linked account the wizard looks the
     * email up itself, so it also finds an account registered later (P17).
     */
    customer: z.object({
        linkedUserId: z.string().uuid().nullable(),
        recipientEmail: z.string(),
        recipientName: z.string()
    }),
    /** The recipient's company, or empty. */
    tradeName: z.string(),
    /**
     * Each line on its public plan version. Its entitlements and limits do NOT
     * include what its complements add: the agreement folds them in.
     */
    lines: z.array(CommercialProposalLineSchema),
    /** One entry per quoted plan version of the lines. */
    quotedPlans: z.array(CommercialProposalQuotedPlanSchema),
    items: CommercialProposalContentSchema.shape.items,
    amountMinor: z.number().int().positive(),
    currency: z.literal('ARS'),
    cycle: z.enum(COMMERCIAL_PROPOSAL_CYCLES),
    paymentMethod: z.enum(COMMERCIAL_PROPOSAL_PAYMENT_METHODS),
    acceptedAt: z.coerce.date(),
    /** Issue date of the accepted version: the date of the price. */
    issuedAt: z.coerce.date(),
    /** Argentine calendar days since `issuedAt`. */
    priceAgeDays: z.number().int().nonnegative(),
    problems: z.array(CommercialProposalConversionProblemSchema)
});

/** TypeScript type inferred from {@link CommercialProposalConversionSchema}. */
export type CommercialProposalConversion = z.infer<typeof CommercialProposalConversionSchema>;
