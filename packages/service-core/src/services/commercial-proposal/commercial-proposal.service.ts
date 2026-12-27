/**
 * @module services/commercial-proposal/commercial-proposal.service
 *
 * CommercialProposalService (HOS-3250): drafts, issues, sends and tracks the
 * commercial proposals staff quotes to a customer.
 *
 * Each operation lives in its own file of this folder and the class only
 * delegates to it, after {@link assertCanManageProposals}.
 *
 * ## Logging rule, for every operation (spec section 17)
 *
 * The logger redacts emails but not names, amounts or messages, and
 * `runWithLoggingAndValidation` serializes both the input and the result. So
 * every operation MUST:
 *
 * - pass `privateLogInput` (ids only) to `runWithLoggingAndValidation`, which
 *   also hides raw error text;
 * - return ids from the callback and hand the detail or the PDF bytes out
 *   through a closure variable, as `PublicStatsAccessLinkService.create` does
 *   with its token.
 */

import {
    CommercialProposalDocumentModel,
    CommercialProposalListModel,
    CommercialProposalModel,
    CommercialProposalSendsModel,
    CommercialProposalVersionModel
} from '@repo/db';
import {
    type CommercialProposalAdminSearch,
    CommercialProposalAdminSearchSchema,
    type CommercialProposalCreateInput,
    CommercialProposalCreateInputSchema,
    type CommercialProposalDetail,
    type CommercialProposalDraftUpdateInput,
    CommercialProposalDraftUpdateInputSchema,
    type CommercialProposalEmailPreviewInput,
    CommercialProposalEmailPreviewInputSchema,
    type CommercialProposalIssueInput,
    CommercialProposalIssueInputSchema,
    type CommercialProposalLinkedUserInput,
    CommercialProposalLinkedUserInputSchema,
    type CommercialProposalOptions,
    type CommercialProposalOptionsQuery,
    CommercialProposalOptionsQuerySchema,
    type CommercialProposalOutcomeInput,
    CommercialProposalOutcomeInputSchema
} from '@repo/schemas';
import { z } from 'zod';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import type { DirectEmailMailerPort } from '../direct-email/direct-email.ports.js';
import { assertCanManageProposals } from './commercial-proposal.permissions.js';
import type {
    ProposalCatalogReaderPort,
    ProposalEmailCopyPort,
    ProposalLabelResolverPort,
    ProposalPdfRendererPort,
    ProposalSettingsReaderPort
} from './commercial-proposal.ports.js';
import { readProposalDetail } from './proposal-detail.js';
import { type ProposalPdf, readProposalPdf } from './proposal-documents.js';
import {
    createProposal,
    type DiscardedProposalDraft,
    discardProposalDraft,
    type SavedProposalDraft,
    saveProposalDraft
} from './proposal-drafts.js';
import { type ProposalEmailPreview, previewProposalEmail } from './proposal-email-preview.js';
import { type IssuedProposal, issueProposal } from './proposal-issue.js';
import { setProposalLinkedUser } from './proposal-linked-user.js';
import { type CommercialProposalListPage, readProposalPage } from './proposal-list.js';
import { readProposalOptions } from './proposal-options.js';
import {
    clearProposalOutcome,
    type ProposalOutcomeResult,
    setProposalOutcome
} from './proposal-outcome.js';
import { createVersion, type OpenedProposalVersion } from './proposal-versions.js';

/** Constructor options of {@link CommercialProposalService}. */
export interface CommercialProposalServiceOptions {
    /** Draws the PDFs; only the operations that render need it. */
    readonly renderer?: ProposalPdfRendererPort;
    readonly catalogReader: ProposalCatalogReaderPort;
    readonly labelResolver: ProposalLabelResolverPort;
    readonly settingsReader: ProposalSettingsReaderPort;
    /** Builds the default email copy; the detail uses it for an issued version. */
    readonly emailCopy?: ProposalEmailCopyPort;
    /** Renders and sends direct emails; the preview uses its `renderHtml`. */
    readonly mailer?: DirectEmailMailerPort;
    /** Web origin the opt-out page lives on; the preview builds its link from it. */
    readonly siteUrl?: string;
    /** Clock; injectable so tests do not depend on the system time. */
    readonly clock?: () => Date;
    readonly proposalModel?: CommercialProposalModel;
    readonly versionModel?: CommercialProposalVersionModel;
    readonly documentModel?: CommercialProposalDocumentModel;
    readonly listModel?: CommercialProposalListModel;
    readonly sendsModel?: CommercialProposalSendsModel;
}

/** What every operation of the service works with. */
export type CommercialProposalServiceDeps = Required<
    Omit<CommercialProposalServiceOptions, 'renderer' | 'mailer' | 'emailCopy'>
> &
    Pick<CommercialProposalServiceOptions, 'renderer' | 'mailer' | 'emailCopy'>;

/** Input of the operations that only name a proposal. */
const proposalIdSchema = z.object({ id: z.string().uuid() }).strict();

const saveDraftSchema = CommercialProposalDraftUpdateInputSchema.extend({
    id: z.string().uuid()
});

const issueSchema = CommercialProposalIssueInputSchema.extend({
    id: z.string().uuid()
});

const outcomeSchema = CommercialProposalOutcomeInputSchema.extend({
    id: z.string().uuid()
});

const versionPdfSchema = z
    .object({
        id: z.string().uuid(),
        // `version_number` is int4: bound it so an out-of-range number is a
        // validation refusal, never a Postgres overflow into a 500.
        versionNumber: z.number().int().positive().max(2147483647)
    })
    .strict();

const linkedUserSchema = CommercialProposalLinkedUserInputSchema.extend({
    id: z.string().uuid()
});

const emailPreviewSchema = CommercialProposalEmailPreviewInputSchema.extend({
    id: z.string().uuid(),
    // `version_number` is int4: bound it so an out-of-range number is a
    // validation refusal, never a Postgres overflow into a 500.
    versionNumber: z.number().int().positive().max(2147483647)
});

/** Commercial proposals of the admin panel. */
export class CommercialProposalService extends BaseService {
    static readonly ENTITY_NAME = 'commercialProposal';

    /** Handed to the operation files. */
    protected readonly deps: CommercialProposalServiceDeps;

    constructor(config: ServiceConfig, options: CommercialProposalServiceOptions) {
        super(config, CommercialProposalService.ENTITY_NAME);
        this.deps = {
            ...options,
            clock: options.clock ?? (() => new Date()),
            siteUrl: options.siteUrl ?? 'https://hospeda.com.ar',
            proposalModel: options.proposalModel ?? new CommercialProposalModel(),
            versionModel: options.versionModel ?? new CommercialProposalVersionModel(),
            documentModel: options.documentModel ?? new CommercialProposalDocumentModel(),
            listModel: options.listModel ?? new CommercialProposalListModel(),
            sendsModel: options.sendsModel ?? new CommercialProposalSendsModel()
        };
    }

    /**
     * Lists proposals, newest first (HOS-3291).
     *
     * The search text and the rows hold personal data, so neither is logged.
     *
     * @param input - The actor, the page and the optional filters
     * @param ctx - Optional service context
     * @returns The page, or FORBIDDEN without `COMMERCIAL_PROPOSAL_MANAGE`
     */
    async list(
        input: { readonly actor: Actor } & Partial<CommercialProposalAdminSearch>,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<CommercialProposalListPage>> {
        let found: CommercialProposalListPage | undefined;
        const result = await this.runWithLoggingAndValidation({
            methodName: 'list',
            input: { ...input },
            schema: CommercialProposalAdminSearchSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { page: input.page, pageSize: input.pageSize, status: input.status },
            execute: async (query, _actor, context) => {
                found = await readProposalPage({ deps: this.deps, query, tx: context.tx });
                return { total: found.total };
            }
        });
        if (result.error) return { error: result.error };
        // A successful run always went through `execute`, which assigns it.
        return { data: found as CommercialProposalListPage };
    }

    /**
     * The catalog the builder offers, with names in the requested language and
     * no price (HOS-3284).
     *
     * @param input - The actor and the language
     * @param ctx - Optional service context
     * @returns The options, or FORBIDDEN without `COMMERCIAL_PROPOSAL_MANAGE`
     */
    async getOptions(
        input: { readonly actor: Actor } & CommercialProposalOptionsQuery,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<CommercialProposalOptions>> {
        let found: CommercialProposalOptions | undefined;
        const result = await this.runWithLoggingAndValidation({
            methodName: 'getOptions',
            input: { ...input },
            schema: CommercialProposalOptionsQuerySchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { locale: input.locale },
            execute: async ({ locale }) => {
                found = await readProposalOptions({ deps: this.deps, locale });
                return { verticals: found.verticals.length };
            }
        });
        if (result.error) return { error: result.error };
        return { data: found as CommercialProposalOptions };
    }

    /**
     * Creates a proposal with version 1 as its draft (HOS-3287).
     *
     * @param input - The actor, the draft and the optional linked account
     * @param ctx - Optional service context
     * @returns The new proposal, its number and the draft date
     */
    async create(
        input: { readonly actor: Actor } & CommercialProposalCreateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<SavedProposalDraft>> {
        return this.runWithLoggingAndValidation({
            methodName: 'create',
            input: { ...input },
            schema: CommercialProposalCreateInputSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { linkedUserId: input.linkedUserId },
            execute: (data, actor, context) =>
                createProposal({ deps: this.deps, actorId: actor.id, data, tx: context.tx })
        });
    }

    /**
     * Replaces the content of a draft, unless it changed since it was read
     * (HOS-3287).
     *
     * @param input - The actor, the proposal, the draft and its expected date
     * @param ctx - Optional service context
     * @returns The saved draft and its new date
     */
    async saveDraft(
        input: { readonly actor: Actor; readonly id: string } & CommercialProposalDraftUpdateInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<SavedProposalDraft>> {
        return this.runWithLoggingAndValidation({
            methodName: 'saveDraft',
            input: { ...input },
            schema: saveDraftSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id },
            execute: ({ id, ...data }, _actor, context) =>
                saveProposalDraft({ deps: this.deps, id, data, tx: context.tx })
        });
    }

    /**
     * Discards a draft, and the proposal when nothing was ever issued
     * (HOS-3287).
     *
     * @param input - The actor and the proposal
     * @param ctx - Optional service context
     * @returns What was deleted
     */
    async discardDraft(
        input: { readonly actor: Actor; readonly id: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<DiscardedProposalDraft>> {
        return this.runWithLoggingAndValidation({
            methodName: 'discardDraft',
            input: { ...input },
            schema: proposalIdSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id },
            execute: ({ id }, _actor, context) =>
                discardProposalDraft({ deps: this.deps, id, tx: context.tx })
        });
    }

    /**
     * One proposal with its versions, emails and catalog warnings (HOS-3290).
     * The only operation that also answers for an erased proposal.
     *
     * The detail holds personal data: it leaves through a closure, so the log
     * only sees the id.
     *
     * @param input - The actor and the proposal
     * @param ctx - Optional service context
     * @returns The detail, or `PROPOSAL_NOT_FOUND`
     */
    async getDetail(
        input: { readonly actor: Actor; readonly id: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<CommercialProposalDetail>> {
        let found: CommercialProposalDetail | undefined;
        const result = await this.runWithLoggingAndValidation({
            methodName: 'getDetail',
            input: { ...input },
            schema: proposalIdSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id },
            execute: async ({ id }, _actor, context) => {
                found = await readProposalDetail({ deps: this.deps, id, tx: context.tx });
                return { id };
            }
        });
        if (result.error) return { error: result.error };
        return { data: found as CommercialProposalDetail };
    }

    /**
     * Freezes the draft as an issued version with its PDF (HOS-3288).
     *
     * @param input - The actor, the proposal and the draft's expected date
     * @param ctx - Optional service context
     * @returns The issued version, or a refusal
     */
    async issue(
        input: { readonly actor: Actor; readonly id: string } & CommercialProposalIssueInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<IssuedProposal>> {
        return this.runWithLoggingAndValidation({
            methodName: 'issue',
            input: { ...input },
            schema: issueSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id },
            execute: ({ id, expectedUpdatedAt }, actor, context) =>
                issueProposal({
                    deps: this.deps,
                    actorId: actor.id,
                    id,
                    expectedUpdatedAt,
                    tx: context.tx
                })
        });
    }

    /**
     * Opens a new version: a draft copy of the latest issued version (HOS-3289).
     * "Renew" and "New version" are the same operation.
     *
     * @param input - The actor and the proposal
     * @param ctx - Optional service context
     * @returns The new draft, or a refusal
     */
    async createVersion(
        input: { readonly actor: Actor; readonly id: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<OpenedProposalVersion>> {
        return this.runWithLoggingAndValidation({
            methodName: 'createVersion',
            input: { ...input },
            schema: proposalIdSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id },
            execute: ({ id }, actor, context) =>
                createVersion({
                    deps: this.deps,
                    actorId: actor.id,
                    id,
                    tx: context.tx
                })
        });
    }

    /**
     * Records the customer's answer on the latest issued version (HOS-3289).
     *
     * @param input - The actor, the proposal, the version and the answer
     * @param ctx - Optional service context
     * @returns The recorded answer, or a refusal
     */
    async setOutcome(
        input: { readonly actor: Actor; readonly id: string } & CommercialProposalOutcomeInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ProposalOutcomeResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'setOutcome',
            input: { ...input },
            schema: outcomeSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id, versionNumber: input.versionNumber },
            execute: ({ id, versionNumber, outcome, note }, actor, context) =>
                setProposalOutcome({
                    deps: this.deps,
                    actorId: actor.id,
                    id,
                    versionNumber,
                    outcome,
                    note,
                    tx: context.tx
                })
        });
    }

    /**
     * Undoes the recorded answer (HOS-3289). The status that results is derived
     * by `resolveProposalStatus`.
     *
     * @param input - The actor and the proposal
     * @param ctx - Optional service context
     * @returns The proposal and the version whose answer was undone, or a refusal
     */
    async clearOutcome(
        input: { readonly actor: Actor; readonly id: string },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ProposalOutcomeResult>> {
        return this.runWithLoggingAndValidation({
            methodName: 'clearOutcome',
            input: { ...input },
            schema: proposalIdSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id },
            execute: ({ id }, _actor, context) =>
                clearProposalOutcome({ deps: this.deps, id, tx: context.tx })
        });
    }

    /**
     * Reads the PDF of a version: stored and hash-checked for an issued one, a
     * watermarked render for a draft (HOS-3293). Nothing is stored.
     *
     * The bytes leave through a closure, so the log only sees the ids.
     *
     * @param input - The actor, the proposal and the version
     * @param ctx - Optional service context
     * @returns The PDF and the fields its file name is built from
     */
    async getVersionPdf(
        input: { readonly actor: Actor; readonly id: string; readonly versionNumber: number },
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ProposalPdf>> {
        let pdf: ProposalPdf | undefined;
        const result = await this.runWithLoggingAndValidation({
            methodName: 'getVersionPdf',
            input: { ...input },
            schema: versionPdfSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id, versionNumber: input.versionNumber },
            execute: async ({ id, versionNumber }, _actor, context) => {
                pdf = await readProposalPdf({
                    deps: this.deps,
                    id,
                    versionNumber,
                    tx: context.tx
                });
                return { id, versionNumber };
            }
        });
        if (result.error) return { error: result.error };
        return { data: pdf as ProposalPdf };
    }

    /**
     * Renders the HTML a proposal email would show (HOS-3317). It only reads and
     * never counts as activity. The subject and body may still be empty while the
     * staff is composing, so the log only sees the ids.
     *
     * @param input - The actor, the proposal, the version and the email
     * @param ctx - Optional service context
     * @returns The subject and the full HTML, or a refusal
     */
    async previewEmail(
        input: {
            readonly actor: Actor;
            readonly id: string;
            readonly versionNumber: number;
        } & CommercialProposalEmailPreviewInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<ProposalEmailPreview>> {
        let preview: ProposalEmailPreview | undefined;
        const result = await this.runWithLoggingAndValidation({
            methodName: 'previewEmail',
            input: { ...input },
            schema: emailPreviewSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id, versionNumber: input.versionNumber },
            execute: async ({ id, versionNumber, subject, bodyJson }, _actor, context) => {
                preview = await previewProposalEmail({
                    deps: this.deps,
                    id,
                    versionNumber,
                    subject,
                    bodyJson,
                    tx: context.tx
                });
                return { id, versionNumber };
            }
        });
        if (result.error) return { error: result.error };
        return { data: preview as ProposalEmailPreview };
    }

    /**
     * Links or unlinks the account of a proposal (HOS-3298). Never creates an
     * account and never counts as activity.
     *
     * @param input - The actor, the proposal and the account (`null` unlinks)
     * @param ctx - Optional service context
     * @returns The proposal, by id and number
     */
    async setLinkedUser(
        input: { readonly actor: Actor; readonly id: string } & CommercialProposalLinkedUserInput,
        ctx?: ServiceContext
    ): Promise<ServiceOutput<{ readonly id: string; readonly number: number }>> {
        return this.runWithLoggingAndValidation({
            methodName: 'setLinkedUser',
            input: { ...input },
            schema: linkedUserSchema,
            ctx,
            authorize: ({ actor }) => assertCanManageProposals(actor),
            privateLogInput: { id: input.id },
            execute: ({ id, userId }, _actor, context) =>
                setProposalLinkedUser({ deps: this.deps, id, userId, tx: context.tx })
        });
    }
}
