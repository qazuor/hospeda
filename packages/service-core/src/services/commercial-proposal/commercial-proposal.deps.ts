/**
 * @module services/commercial-proposal/commercial-proposal.deps
 *
 * What the commercial proposal service is built from (HOS-3250): its constructor
 * options and the resolved collaborators every operation file receives.
 */

import {
    CommercialProposalDocumentModel,
    CommercialProposalErasureModel,
    CommercialProposalListModel,
    CommercialProposalModel,
    CommercialProposalSendsModel,
    CommercialProposalVersionModel
} from '@repo/db';
import type { DirectEmailMailerPort } from '../direct-email/direct-email.ports.js';
import type {
    ProposalCatalogReaderPort,
    ProposalEmailCopyPort,
    ProposalFileNamePort,
    ProposalLabelResolverPort,
    ProposalMailerPort,
    ProposalPdfRendererPort,
    ProposalSettingsReaderPort
} from './commercial-proposal.ports.js';

/** Constructor options of `CommercialProposalService`. */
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
    /** Sends emails with the stored PDF attached; only `send` needs it. */
    readonly proposalMailer?: ProposalMailerPort;
    /** Builds the PDF file name of a version; only `send` needs it. */
    readonly fileName?: ProposalFileNamePort;
    /** Web origin the opt-out page lives on; the preview builds its link from it. */
    readonly siteUrl?: string;
    /** Clock; injectable so tests do not depend on the system time. */
    readonly clock?: () => Date;
    readonly proposalModel?: CommercialProposalModel;
    readonly versionModel?: CommercialProposalVersionModel;
    readonly documentModel?: CommercialProposalDocumentModel;
    readonly listModel?: CommercialProposalListModel;
    readonly sendsModel?: CommercialProposalSendsModel;
    readonly erasureModel?: CommercialProposalErasureModel;
}

/** Collaborators only some operations need, so a caller may leave them out. */
type OptionalDeps = 'renderer' | 'mailer' | 'emailCopy' | 'proposalMailer' | 'fileName';

/** What every operation of the service works with. */
export type CommercialProposalServiceDeps = Required<
    Omit<CommercialProposalServiceOptions, OptionalDeps>
> &
    Pick<CommercialProposalServiceOptions, OptionalDeps>;

/**
 * Fills the options the caller left out: the system clock, the public site and
 * the real models.
 *
 * @param options - The service's constructor options
 * @returns The collaborators of every operation
 */
export function resolveProposalServiceDeps(
    options: CommercialProposalServiceOptions
): CommercialProposalServiceDeps {
    return {
        ...options,
        clock: options.clock ?? (() => new Date()),
        siteUrl: options.siteUrl ?? 'https://hospeda.com.ar',
        proposalModel: options.proposalModel ?? new CommercialProposalModel(),
        versionModel: options.versionModel ?? new CommercialProposalVersionModel(),
        documentModel: options.documentModel ?? new CommercialProposalDocumentModel(),
        listModel: options.listModel ?? new CommercialProposalListModel(),
        sendsModel: options.sendsModel ?? new CommercialProposalSendsModel(),
        erasureModel: options.erasureModel ?? new CommercialProposalErasureModel()
    };
}
