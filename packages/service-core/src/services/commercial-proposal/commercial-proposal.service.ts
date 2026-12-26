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
    CommercialProposalModel,
    CommercialProposalVersionModel
} from '@repo/db';
import { BaseService } from '../../base/base.service.js';
import type { ServiceConfig } from '../../types/index.js';
import type {
    ProposalCatalogReaderPort,
    ProposalLabelResolverPort,
    ProposalPdfRendererPort,
    ProposalSettingsReaderPort
} from './commercial-proposal.ports.js';

/** Constructor options of {@link CommercialProposalService}. */
export interface CommercialProposalServiceOptions {
    readonly renderer: ProposalPdfRendererPort;
    readonly catalogReader: ProposalCatalogReaderPort;
    readonly labelResolver: ProposalLabelResolverPort;
    readonly settingsReader: ProposalSettingsReaderPort;
    /** Clock; injectable so tests do not depend on the system time. */
    readonly clock?: () => Date;
    readonly proposalModel?: CommercialProposalModel;
    readonly versionModel?: CommercialProposalVersionModel;
    readonly documentModel?: CommercialProposalDocumentModel;
}

/** What every operation of the service works with. */
export type CommercialProposalServiceDeps = Required<CommercialProposalServiceOptions>;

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
            documentModel: options.documentModel ?? new CommercialProposalDocumentModel()
        };
    }
}
