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
    CommercialProposalVersionModel
} from '@repo/db';
import {
    type CommercialProposalAdminSearch,
    CommercialProposalAdminSearchSchema,
    type CommercialProposalOptions,
    type CommercialProposalOptionsQuery,
    CommercialProposalOptionsQuerySchema
} from '@repo/schemas';
import { BaseService } from '../../base/base.service.js';
import type { Actor, ServiceConfig, ServiceContext, ServiceOutput } from '../../types/index.js';
import { assertCanManageProposals } from './commercial-proposal.permissions.js';
import type {
    ProposalCatalogReaderPort,
    ProposalLabelResolverPort,
    ProposalPdfRendererPort,
    ProposalSettingsReaderPort
} from './commercial-proposal.ports.js';
import { type CommercialProposalListPage, readProposalPage } from './proposal-list.js';
import { readProposalOptions } from './proposal-options.js';

/** Constructor options of {@link CommercialProposalService}. */
export interface CommercialProposalServiceOptions {
    /** Draws the PDFs; only the operations that render need it. */
    readonly renderer?: ProposalPdfRendererPort;
    readonly catalogReader: ProposalCatalogReaderPort;
    readonly labelResolver: ProposalLabelResolverPort;
    readonly settingsReader: ProposalSettingsReaderPort;
    /** Clock; injectable so tests do not depend on the system time. */
    readonly clock?: () => Date;
    readonly proposalModel?: CommercialProposalModel;
    readonly versionModel?: CommercialProposalVersionModel;
    readonly documentModel?: CommercialProposalDocumentModel;
    readonly listModel?: CommercialProposalListModel;
}

/** What every operation of the service works with. */
export type CommercialProposalServiceDeps = Required<
    Omit<CommercialProposalServiceOptions, 'renderer'>
> &
    Pick<CommercialProposalServiceOptions, 'renderer'>;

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
            proposalModel: options.proposalModel ?? new CommercialProposalModel(),
            versionModel: options.versionModel ?? new CommercialProposalVersionModel(),
            documentModel: options.documentModel ?? new CommercialProposalDocumentModel(),
            listModel: options.listModel ?? new CommercialProposalListModel()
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
}
