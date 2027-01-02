/**
 * @module entities/commercial-proposal/commercial-proposal.http.schema
 *
 * HTTP contract of `/api/v1/admin/commercial-proposals` (HOS-3250, spec section
 * 12). Request bodies are strict. The client never sends names, labels or the
 * conditions text: the server resolves them. No response carries a list price
 * of a plan or an add-on (AC-1.8).
 *
 * Catalog rules (duplicate vertical, printable text, plan availability) are NOT
 * refinements here: the service answers them with a reason.
 */

import { z } from 'zod';
import { AdminSearchBaseSchema } from '../../common/admin-search.schema.js';
import { storableText } from '../../common/storable-text.js';
import { VerticalEnumSchema } from '../../enums/vertical.schema.js';
import { DirectEmailAddressSchema, hasTiptapContent } from '../direct-email/index.js';
import { TiptapDocumentSchema } from '../newsletter/newsletter-campaign.schema.js';
import { NewsletterDocumentSchema } from '../newsletter/newsletter-resolved-content.schema.js';
import {
    COMMERCIAL_PROPOSAL_CYCLES,
    COMMERCIAL_PROPOSAL_LOCALES,
    COMMERCIAL_PROPOSAL_OUTCOMES,
    COMMERCIAL_PROPOSAL_PAYMENT_METHODS,
    COMMERCIAL_PROPOSAL_STATUSES,
    COMMERCIAL_PROPOSAL_VERSION_STATUSES,
    PROPOSAL_ITEM_MAX_LENGTH,
    PROPOSAL_MAX_COMPLEMENTS_PER_LINE,
    PROPOSAL_MAX_ITEMS,
    PROPOSAL_MAX_LINES,
    PROPOSAL_MAX_VALIDITY_DAYS,
    PROPOSAL_MIN_VALIDITY_DAYS,
    PROPOSAL_NOTE_MAX_LENGTH
} from './commercial-proposal.constants.js';
import {
    CommercialProposalContentSchema,
    CommercialProposalRecipientReadSchema,
    CommercialProposalRecipientWriteSchema,
    isProposalSingleLine,
    proposalTextSchema
} from './commercial-proposal.schema.js';

/** Longest email subject, in characters. */
const SUBJECT_MAX_LENGTH = 200;

const localeSchema = z.enum(COMMERCIAL_PROPOSAL_LOCALES);
const cycleSchema = z.enum(COMMERCIAL_PROPOSAL_CYCLES);
const paymentMethodSchema = z.enum(COMMERCIAL_PROPOSAL_PAYMENT_METHODS);
const outcomeSchema = z.enum(COMMERCIAL_PROPOSAL_OUTCOMES);
const statusSchema = z.enum(COMMERCIAL_PROPOSAL_STATUSES);
const sendResultStatusSchema = z.enum(['sent', 'failed', 'suppressed', 'skipped', 'unknown']);
const sendHistoryStatusSchema = z.enum([
    ...sendResultStatusSchema.options,
    'delivered',
    'opened',
    'bounced'
]);
const expectedUpdatedAtSchema = z.string().datetime();

// ----------------------------------------------------------------------------
// Requests
// ----------------------------------------------------------------------------

/** One line of a draft, as the client sends it: ids, keys, values and quantities. */
export const CommercialProposalDraftLineInputSchema = z
    .object({
        vertical: VerticalEnumSchema,
        planVersionId: z.string().uuid(),
        entitlements: z
            .array(
                z
                    .object({
                        key: z.string().min(1),
                        quota: z.number().int().nonnegative().nullable()
                    })
                    .strict()
            )
            .default([]),
        limits: z
            .array(
                z.object({ key: z.string().min(1), value: z.number().int().nonnegative() }).strict()
            )
            .default([]),
        complements: z
            .array(
                z
                    .object({
                        addonVersionId: z.string().uuid(),
                        quantity: z.number().int().positive()
                    })
                    .strict()
            )
            .max(PROPOSAL_MAX_COMPLEMENTS_PER_LINE)
            .default([])
    })
    .strict();

/** Free text items of a draft. */
const draftItemsSchema = z
    .array(proposalTextSchema({ min: 1, max: PROPOSAL_ITEM_MAX_LENGTH }))
    .max(PROPOSAL_MAX_ITEMS);

/** A draft as the builder saves it. */
export const CommercialProposalDraftInputSchema = CommercialProposalRecipientWriteSchema.extend({
    locale: localeSchema,
    lines: z.array(CommercialProposalDraftLineInputSchema).min(1).max(PROPOSAL_MAX_LINES),
    items: draftItemsSchema.default([]),
    /** The quoted total, in centavos. The only amount of a proposal. */
    amountMinor: z.number().int().positive(),
    cycle: cycleSchema,
    paymentMethod: paymentMethodSchema,
    validityDays: z.number().int().min(PROPOSAL_MIN_VALIDITY_DAYS).max(PROPOSAL_MAX_VALIDITY_DAYS),
    /** `keep` the version's conditions, or take the `current` setting. */
    conditions: z.enum(['keep', 'current'])
}).strict();

/** TypeScript type inferred from {@link CommercialProposalDraftInputSchema}. */
export type CommercialProposalDraftInput = z.infer<typeof CommercialProposalDraftInputSchema>;

/** Body of `POST /`. Linking an account is optional and never creates one (P17). */
export const CommercialProposalCreateInputSchema = CommercialProposalDraftInputSchema.extend({
    linkedUserId: z.string().uuid().optional()
}).strict();

/** TypeScript type inferred from {@link CommercialProposalCreateInputSchema}. */
export type CommercialProposalCreateInput = z.infer<typeof CommercialProposalCreateInputSchema>;

/**
 * Body of `PUT /{id}/draft`. It replaces the whole draft, so `items` is required here: a
 * default would silently erase the saved items when a caller leaves the key out.
 */
export const CommercialProposalDraftUpdateInputSchema = CommercialProposalDraftInputSchema.extend({
    items: draftItemsSchema,
    expectedUpdatedAt: expectedUpdatedAtSchema
}).strict();

/** TypeScript type inferred from {@link CommercialProposalDraftUpdateInputSchema}. */
export type CommercialProposalDraftUpdateInput = z.infer<
    typeof CommercialProposalDraftUpdateInputSchema
>;

/** Body of `POST /{id}/issue`. */
export const CommercialProposalIssueInputSchema = z
    .object({ expectedUpdatedAt: expectedUpdatedAtSchema })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalIssueInputSchema}. */
export type CommercialProposalIssueInput = z.infer<typeof CommercialProposalIssueInputSchema>;

/** Body of `PUT /{id}/linked-user`. `null` unlinks. */
export const CommercialProposalLinkedUserInputSchema = z
    .object({ userId: z.string().uuid().nullable() })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalLinkedUserInputSchema}. */
export type CommercialProposalLinkedUserInput = z.infer<
    typeof CommercialProposalLinkedUserInputSchema
>;

/** Body of `POST /{id}/outcome`. */
export const CommercialProposalOutcomeInputSchema = z
    .object({
        versionNumber: z.number().int().positive(),
        outcome: outcomeSchema,
        note: proposalTextSchema({ max: PROPOSAL_NOTE_MAX_LENGTH }).optional()
    })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalOutcomeInputSchema}. */
export type CommercialProposalOutcomeInput = z.infer<typeof CommercialProposalOutcomeInputSchema>;

const singleLineMessage = { message: 'zodError.entity.commercialProposal.subject.singleLine' };

/**
 * Body of `POST /{id}/versions/{number}/send`. The message is validated node by
 * node, as in the preview: a malformed one, or one with text that cannot be
 * stored, is a 400, not a failed send.
 */
export const CommercialProposalSendInputSchema = z
    .object({
        to: DirectEmailAddressSchema,
        subject: storableText(z.string())
            .refine(isProposalSingleLine, singleLineMessage)
            .trim()
            .min(1)
            .max(SUBJECT_MAX_LENGTH),
        bodyJson: storableText(NewsletterDocumentSchema).refine(hasTiptapContent, {
            message: 'zodError.entity.directEmail.body.empty'
        }),
        idempotencyKey: z.string().uuid()
    })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalSendInputSchema}. */
export type CommercialProposalSendInput = z.infer<typeof CommercialProposalSendInputSchema>;

/**
 * Body of `POST /{id}/versions/{number}/email-preview`. Both may still be empty.
 * The body is validated node by node, so a malformed document is refused instead
 * of breaking the renderer.
 */
export const CommercialProposalEmailPreviewInputSchema = z
    .object({
        subject: storableText(z.string())
            .refine(isProposalSingleLine, singleLineMessage)
            .trim()
            .max(SUBJECT_MAX_LENGTH),
        bodyJson: storableText(NewsletterDocumentSchema)
    })
    .strict();

/** TypeScript type inferred from {@link CommercialProposalEmailPreviewInputSchema}. */
export type CommercialProposalEmailPreviewInput = z.infer<
    typeof CommercialProposalEmailPreviewInputSchema
>;

/** Query of `GET /`. */
export const CommercialProposalAdminSearchSchema = AdminSearchBaseSchema.pick({
    page: true,
    pageSize: true
}).extend({
    status: statusSchema.optional(),
    /** Name, company, email or number. */
    q: z.string().trim().max(200).optional()
});

/** TypeScript type inferred from {@link CommercialProposalAdminSearchSchema}. */
export type CommercialProposalAdminSearch = z.infer<typeof CommercialProposalAdminSearchSchema>;

/** Query of `GET /options`. */
export const CommercialProposalOptionsQuerySchema = z.object({ locale: localeSchema });

/** TypeScript type inferred from {@link CommercialProposalOptionsQuerySchema}. */
export type CommercialProposalOptionsQuery = z.infer<typeof CommercialProposalOptionsQuerySchema>;

// ----------------------------------------------------------------------------
// Responses
// ----------------------------------------------------------------------------

/** Catalog options of the builder. It has no plan or add-on price. */
export const CommercialProposalOptionsSchema = z.object({
    verticals: z.array(
        z.object({
            vertical: VerticalEnumSchema,
            plans: z.array(
                z.object({
                    planId: z.string().uuid(),
                    planVersionId: z.string().uuid(),
                    name: z.string(),
                    inheritsTouristVip: z.boolean(),
                    /** Prefill of a line: the plan's commercial features and limits. */
                    entitlements: z.array(
                        z.object({ key: z.string(), quota: z.number().int().nullable() })
                    ),
                    limits: z.array(z.object({ key: z.string(), value: z.number().int() }))
                })
            ),
            /** Keys a line of this vertical may turn on. */
            entitlements: z.array(
                z.object({ key: z.string(), label: z.string(), metered: z.boolean() })
            ),
            limits: z.array(z.object({ key: z.string(), label: z.string() })),
            complements: z.array(
                z.object({
                    addonId: z.string().uuid(),
                    addonVersionId: z.string().uuid(),
                    slug: z.string(),
                    name: z.string(),
                    scope: z.enum(['LISTING', 'VERTICAL_SUBSCRIPTION']),
                    /** Whether a quantity above 1 is admitted. */
                    allowsQuantity: z.boolean()
                })
            )
        })
    ),
    /** Bounds of the payment provider for a card amount, in centavos. */
    cardAmountBounds: z.object({
        floorMinor: z.number().int(),
        ceilingMinor: z.number().int()
    })
});

/** TypeScript type inferred from {@link CommercialProposalOptionsSchema}. */
export type CommercialProposalOptions = z.infer<typeof CommercialProposalOptionsSchema>;

/** One row of the list. */
export const CommercialProposalListItemSchema = CommercialProposalRecipientReadSchema.extend({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    status: statusSchema,
    /** The stored answer, shown beside `ERASED`. */
    showsOutcome: outcomeSchema.nullable(),
    verticals: z.array(VerticalEnumSchema),
    amountMinor: z.number().int().positive(),
    currency: z.literal('ARS'),
    cycle: cycleSchema,
    versionNumber: z.number().int().positive(),
    validUntil: z.string().date().nullable(),
    lastSentAt: z.coerce.date().nullable(),
    /** Status of the last email sent, `null` when nothing was sent. */
    lastSendStatus: sendHistoryStatusSchema.nullable(),
    erasedAt: z.coerce.date().nullable(),
    updatedAt: z.coerce.date()
});

/** TypeScript type inferred from {@link CommercialProposalListItemSchema}. */
export type CommercialProposalListItem = z.infer<typeof CommercialProposalListItemSchema>;

/** One email of a version. */
export const CommercialProposalSendSchema = z.object({
    id: z.string().uuid(),
    to: z.string(),
    subject: z.string(),
    status: sendHistoryStatusSchema,
    error: z.string().nullable(),
    createdAt: z.coerce.date()
});

/** TypeScript type inferred from {@link CommercialProposalSendSchema}. */
export type CommercialProposalSend = z.infer<typeof CommercialProposalSendSchema>;

/** One version in the detail. It never carries the PDF bytes. */
export const CommercialProposalVersionSchema = CommercialProposalRecipientReadSchema.extend({
    id: z.string().uuid(),
    versionNumber: z.number().int().positive(),
    status: z.enum(COMMERCIAL_PROPOSAL_VERSION_STATUSES),
    locale: localeSchema,
    content: CommercialProposalContentSchema,
    amountMinor: z.number().int().positive(),
    currency: z.literal('ARS'),
    cycle: cycleSchema,
    paymentMethod: paymentMethodSchema,
    validityDays: z.number().int(),
    conditionsText: z.string(),
    validUntil: z.string().date().nullable(),
    issuedAt: z.coerce.date().nullable(),
    issuedByName: z.string().nullable(),
    createdByName: z.string().nullable(),
    updatedAt: z.coerce.date(),
    document: z.object({ sha256: z.string(), byteSize: z.number().int() }).nullable(),
    sends: z.array(CommercialProposalSendSchema)
});

/** TypeScript type inferred from {@link CommercialProposalVersionSchema}. */
export type CommercialProposalVersion = z.infer<typeof CommercialProposalVersionSchema>;

/** A catalog change that affects the open draft (AC-4.8). Nothing changes by itself. */
export const CommercialProposalWarningSchema = z.object({
    code: z.enum([
        'PLAN_REPUBLISHED',
        'PLAN_RENAMED',
        'PLAN_RETIRED',
        'COMPLEMENT_RETIRED',
        'CONDITIONS_CHANGED'
    ]),
    /** For example `lines.0.complements.1`, or `conditions`. */
    path: z.string()
});

/** TypeScript type inferred from {@link CommercialProposalWarningSchema}. */
export type CommercialProposalWarning = z.infer<typeof CommercialProposalWarningSchema>;

/** Response of `GET /{id}`. */
export const CommercialProposalDetailSchema = z.object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    status: statusSchema,
    showsOutcome: outcomeSchema.nullable(),
    linkedUserId: z.string().uuid().nullable(),
    /** The agreement this proposal was converted into (AC-6.4), if any. */
    agreementId: z.string().uuid().nullable().optional(),
    outcome: outcomeSchema.nullable(),
    outcomeVersionNumber: z.number().int().positive().nullable(),
    outcomeNote: z.string().nullable(),
    outcomeAt: z.coerce.date().nullable(),
    outcomeByName: z.string().nullable(),
    erasedAt: z.coerce.date().nullable(),
    createdAt: z.coerce.date(),
    updatedAt: z.coerce.date(),
    versions: z.array(CommercialProposalVersionSchema),
    warnings: z.array(CommercialProposalWarningSchema),
    /** Admin-only historical bases, indexed like the draft lines; never part of content. */
    draftLineBases: z
        .array(
            z
                .object({
                    planVersionId: z.string().uuid(),
                    entitlements: CommercialProposalDraftLineInputSchema.shape.entitlements,
                    limits: CommercialProposalDraftLineInputSchema.shape.limits
                })
                .nullable()
        )
        .optional(),
    /** Prefill of the send dialog. `null` until the email phase. */
    defaultEmail: z.object({ subject: z.string(), bodyJson: TiptapDocumentSchema }).nullable()
});

/** TypeScript type inferred from {@link CommercialProposalDetailSchema}. */
export type CommercialProposalDetail = z.infer<typeof CommercialProposalDetailSchema>;

/** Response of `POST /{id}/versions/{number}/email-preview`. */
export const CommercialProposalEmailPreviewResponseSchema = z.object({
    subject: z.string(),
    html: z.string()
});

/** TypeScript type inferred from {@link CommercialProposalEmailPreviewResponseSchema}. */
export type CommercialProposalEmailPreviewResponse = z.infer<
    typeof CommercialProposalEmailPreviewResponseSchema
>;

/** Response of `POST /{id}/versions/{number}/send`. */
export const CommercialProposalSendResultSchema = z.object({
    status: sendResultStatusSchema,
    error: z.string().nullable()
});

/** TypeScript type inferred from {@link CommercialProposalSendResultSchema}. */
export type CommercialProposalSendResult = z.infer<typeof CommercialProposalSendResultSchema>;

/**
 * Response of `POST /` and `PUT /{id}/draft`. `updatedAt` is the draft's date,
 * which the next save sends back as `expectedUpdatedAt`.
 */
export const CommercialProposalDraftSavedSchema = z.object({
    id: z.string().uuid(),
    number: z.number().int().positive(),
    versionNumber: z.number().int().positive(),
    updatedAt: z.coerce.date()
});

/** TypeScript type inferred from {@link CommercialProposalDraftSavedSchema}. */
export type CommercialProposalDraftSaved = z.infer<typeof CommercialProposalDraftSavedSchema>;

/** Response of `DELETE /{id}/draft`. */
export const CommercialProposalDraftDiscardedSchema = z.object({
    /** `true` when nothing was ever issued, so the proposal went with the draft. */
    proposalDeleted: z.boolean()
});

/** TypeScript type inferred from {@link CommercialProposalDraftDiscardedSchema}. */
export type CommercialProposalDraftDiscarded = z.infer<
    typeof CommercialProposalDraftDiscardedSchema
>;
