/**
 * @module entities/commercial-proposal/commercial-proposal.schema
 *
 * Shape rules of a commercial proposal (HOS-3250): the stored content snapshot
 * of a version and its recipient. No field holds a price per vertical, per plan
 * or a list price (decision P5): the only amount of a proposal is its total.
 */

import { z } from 'zod';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';
import {
    PROPOSAL_ITEM_MAX_LENGTH,
    PROPOSAL_MAX_COMPLEMENTS_PER_LINE,
    PROPOSAL_MAX_ITEMS,
    PROPOSAL_MAX_LINES,
    PROPOSAL_RECIPIENT_COMPANY_MAX_LENGTH,
    PROPOSAL_RECIPIENT_EMAIL_MAX_LENGTH,
    PROPOSAL_RECIPIENT_NAME_MAX_LENGTH
} from './commercial-proposal.constants.js';

/** Any control character other than the line break. */
const FORBIDDEN_CONTROL_CHARACTERS = /(?!\n)\p{Cc}/u;

/**
 * A trimmed free text that rejects control characters except line breaks.
 *
 * @param input.max - Longest accepted value, in characters
 * @param input.min - Shortest accepted value, in characters
 * @returns The string schema
 */
export function proposalTextSchema({
    max,
    min = 0
}: {
    readonly max: number;
    readonly min?: number;
}) {
    return z
        .string()
        .trim()
        .min(min, { message: 'zodError.entity.commercialProposal.text.min' })
        .max(max, { message: 'zodError.entity.commercialProposal.text.max' })
        .refine((value) => !FORBIDDEN_CONTROL_CHARACTERS.test(value), {
            message: 'zodError.entity.commercialProposal.text.controlCharacters'
        });
}

/** A catalog key or resolved label inside the snapshot. */
const snapshotTextSchema = z.string().min(1);

/** A commercial entitlement of a line. `quota: null` means no quota. */
export const CommercialProposalEntitlementSchema = z
    .object({
        key: snapshotTextSchema,
        label: snapshotTextSchema,
        quota: z.number().int().nonnegative().nullable()
    })
    .strict();

/** A commercial limit of a line. */
export const CommercialProposalLimitSchema = z
    .object({
        key: snapshotTextSchema,
        label: snapshotTextSchema,
        value: z.number().int().nonnegative()
    })
    .strict();

/** An add-on quoted inside a line. */
export const CommercialProposalComplementSchema = z
    .object({
        addonId: z.string().uuid(),
        addonVersionId: z.string().uuid(),
        slug: snapshotTextSchema,
        name: snapshotTextSchema,
        quantity: z.number().int().positive()
    })
    .strict();

/**
 * Line fields that only the admin shows. The customer never sees them: the PDF,
 * its file name, its metadata and the email copy must not receive them (AC-2.8).
 */
export const COMMERCIAL_PROPOSAL_INTERNAL_LINE_FIELDS = ['planName', 'adjusted'] as const;

/** One vertical of a proposal, with the plan it is based on. */
export const CommercialProposalLineSchema = z
    .object({
        vertical: VerticalEnumSchema,
        planId: z.string().uuid(),
        planVersionId: z.string().uuid(),
        /** @internal Name of the base plan. Admin only, never shown to the customer. */
        planName: snapshotTextSchema,
        /**
         * @internal Whether entitlements or limits differ from `planVersionId`.
         * Admin only, never shown to the customer.
         */
        adjusted: z.boolean(),
        entitlements: z.array(CommercialProposalEntitlementSchema),
        limits: z.array(CommercialProposalLimitSchema),
        complements: z
            .array(CommercialProposalComplementSchema)
            .max(PROPOSAL_MAX_COMPLEMENTS_PER_LINE)
    })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalLineSchema}. */
export type CommercialProposalLine = z.infer<typeof CommercialProposalLineSchema>;

/**
 * Content snapshot of one version (spec section 10.5). Every name and label is
 * resolved by the server, and the ids survive any later catalog change.
 */
export const CommercialProposalContentSchema = z
    .object({
        schemaVersion: z.literal(1),
        lines: z.array(CommercialProposalLineSchema).min(1).max(PROPOSAL_MAX_LINES),
        items: z
            .array(proposalTextSchema({ min: 1, max: PROPOSAL_ITEM_MAX_LENGTH }))
            .max(PROPOSAL_MAX_ITEMS)
    })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalContentSchema}. */
export type CommercialProposalContent = z.infer<typeof CommercialProposalContentSchema>;

/**
 * Recipient as read from storage. Name and email may be empty, which is how an
 * erased proposal reads.
 */
export const CommercialProposalRecipientReadSchema = z
    .object({
        recipientName: z.string().max(PROPOSAL_RECIPIENT_NAME_MAX_LENGTH),
        recipientEmail: z.string().max(PROPOSAL_RECIPIENT_EMAIL_MAX_LENGTH),
        recipientCompany: z.string().max(PROPOSAL_RECIPIENT_COMPANY_MAX_LENGTH).nullable()
    })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalRecipientReadSchema}. */
export type CommercialProposalRecipientRead = z.infer<typeof CommercialProposalRecipientReadSchema>;

/** Recipient as written: name and email are required, the email is lowercased. */
export const CommercialProposalRecipientWriteSchema = z
    .object({
        recipientName: proposalTextSchema({ min: 1, max: PROPOSAL_RECIPIENT_NAME_MAX_LENGTH }),
        recipientEmail: z
            .string()
            .trim()
            .toLowerCase()
            .pipe(
                z
                    .email({ message: 'zodError.entity.commercialProposal.email.invalid' })
                    .max(PROPOSAL_RECIPIENT_EMAIL_MAX_LENGTH, {
                        message: 'zodError.entity.commercialProposal.email.invalid'
                    })
            ),
        recipientCompany: proposalTextSchema({
            max: PROPOSAL_RECIPIENT_COMPANY_MAX_LENGTH
        }).nullish()
    })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalRecipientWriteSchema}. */
export type CommercialProposalRecipientWrite = z.infer<
    typeof CommercialProposalRecipientWriteSchema
>;
