/**
 * @module services/commercial-proposal/commercial-proposal.schemas
 *
 * Input schemas of the CommercialProposalService operations (HOS-3250): the
 * shared HTTP bodies plus the ids that come from the route.
 */

import {
    CommercialProposalDraftUpdateInputSchema,
    CommercialProposalEmailPreviewInputSchema,
    CommercialProposalIssueInputSchema,
    CommercialProposalLinkedUserInputSchema,
    CommercialProposalOutcomeInputSchema,
    CommercialProposalSendInputSchema
} from '@repo/schemas';
import { z } from 'zod';

/** Input of the operations that only name a proposal. */
export const proposalIdSchema = z.object({ id: z.string().uuid() }).strict();

/** Input of a draft save. */
export const saveDraftSchema = CommercialProposalDraftUpdateInputSchema.extend({
    id: z.string().uuid()
});

/** Input of the issue. */
export const issueSchema = CommercialProposalIssueInputSchema.extend({
    id: z.string().uuid()
});

/** Input of the customer's answer. */
export const outcomeSchema = CommercialProposalOutcomeInputSchema.extend({
    id: z.string().uuid()
});

/** Input of a version PDF read. */
export const versionPdfSchema = z
    .object({
        id: z.string().uuid(),
        // `version_number` is int4: bound it so an out-of-range number is a
        // validation refusal, never a Postgres overflow into a 500.
        versionNumber: z.number().int().positive().max(2147483647)
    })
    .strict();

/** Input of the account link. */
export const linkedUserSchema = CommercialProposalLinkedUserInputSchema.extend({
    id: z.string().uuid()
});

/** Input of a proposal email send. The subject schema already rejects line
 * breaks and control characters (P1.3, spec section 17). */
export const sendSchema = CommercialProposalSendInputSchema.extend({
    id: z.string().uuid(),
    // `version_number` is int4: bound it so an out-of-range number is a
    // validation refusal, never a Postgres overflow into a 500.
    versionNumber: z.number().int().positive().max(2147483647)
});

/** Input of the email preview of a version. */
export const emailPreviewSchema = CommercialProposalEmailPreviewInputSchema.extend({
    id: z.string().uuid(),
    // Same int4 bound as `versionPdfSchema`.
    versionNumber: z.number().int().positive().max(2147483647)
});
