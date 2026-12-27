/**
 * @module services/commercial-proposal/commercial-proposal.ports
 *
 * Ports of the commercial proposal service (HOS-3250). The service never imports
 * the PDF library, the plan catalog queries or the i18n resolution of `apps/api`:
 * the host app injects them, as it does with the mailer of direct emails.
 *
 * No catalog type holds a price (decision P5).
 */

import type {
    CommercialProposalContent,
    CommercialProposalCycle,
    CommercialProposalDefaults,
    CommercialProposalLocale,
    CommercialProposalPaymentMethod,
    TiptapDocument,
    VerticalEnum
} from '@repo/schemas';

/** An entitlement a plan version or an add-on version grants. `quota: null` means no quota. */
export interface ProposalCatalogEntitlement {
    readonly key: string;
    readonly quota: number | null;
}

/** A limit a plan version or an add-on version grants. */
export interface ProposalCatalogLimit {
    readonly key: string;
    readonly value: number;
}

/** A current plan version staff can quote. */
export interface ProposalCatalogPlan {
    readonly planId: string;
    readonly planVersionId: string;
    readonly slug: string;
    readonly name: string;
    readonly rank: number;
    readonly inheritsTouristVip: boolean;
    readonly entitlements: readonly ProposalCatalogEntitlement[];
    readonly limits: readonly ProposalCatalogLimit[];
}

/** An add-on staff can quote beside a plan. */
export interface ProposalCatalogComplement {
    readonly addonId: string;
    readonly addonVersionId: string;
    readonly slug: string;
    readonly name: string;
    /** Scope type of the add-on version, as stored in the catalog. */
    readonly scope: string;
    readonly entitlements: readonly ProposalCatalogEntitlement[];
    readonly limits: readonly ProposalCatalogLimit[];
    readonly allowsQuantity: boolean;
}

/** What one vertical offers to a proposal. */
export interface ProposalCatalogVertical {
    readonly plans: readonly ProposalCatalogPlan[];
    readonly complements: readonly ProposalCatalogComplement[];
    /** Entitlement keys a line of this vertical can carry. */
    readonly allowedEntitlementKeys: readonly string[];
    /** Limit keys a line of this vertical can carry. */
    readonly allowedLimitKeys: readonly string[];
    /** Entitlement keys that take a quota. */
    readonly meteredEntitlementKeys: readonly string[];
}

/** The quotable catalog, by vertical. */
export type ProposalCatalog = Readonly<Record<VerticalEnum, ProposalCatalogVertical>>;

/** One plan version read by id, with what a draft needs to accept or refuse it. */
export interface ProposalPlanVersion extends ProposalCatalogPlan {
    readonly vertical: VerticalEnum;
    readonly current: boolean;
    readonly sellable: boolean;
}

/** Reads the plan catalog without selecting any price column. */
export interface ProposalCatalogReaderPort {
    /** The quotable catalog of every vertical. */
    readCatalog(): Promise<ProposalCatalog>;
    /** One plan version by id, or `null` when it does not exist. */
    readPlanVersion(input: { readonly planVersionId: string }): Promise<ProposalPlanVersion | null>;
}

/** Resolves the customer-facing names of a proposal in its language. */
export interface ProposalLabelResolverPort {
    planName(input: {
        readonly slug: string;
        readonly fallback: string;
        readonly locale: CommercialProposalLocale;
    }): string;
    entitlementLabel(input: {
        readonly vertical: VerticalEnum;
        readonly key: string;
        readonly locale: CommercialProposalLocale;
    }): string;
    limitLabel(input: { readonly key: string; readonly locale: CommercialProposalLocale }): string;
    addonName(input: {
        readonly slug: string;
        readonly fallback: string;
        readonly locale: CommercialProposalLocale;
    }): string;
}

/** Everything the PDF of one version prints. */
export interface ProposalRenderInput {
    readonly locale: CommercialProposalLocale;
    readonly number: number;
    readonly versionNumber: number;
    readonly issuedAt: Date;
    /** `YYYY-MM-DD`. */
    readonly validUntil: string;
    readonly recipientName: string;
    readonly recipientCompany: string | null;
    readonly content: CommercialProposalContent;
    /** Total in centavos. */
    readonly amountMinor: number;
    readonly cycle: CommercialProposalCycle;
    readonly paymentMethod: CommercialProposalPaymentMethod;
    readonly conditionsText: string;
    /** Draws the draft watermark. */
    readonly isDraft: boolean;
}

/** Draws the PDF of a proposal. */
export interface ProposalPdfRendererPort {
    render(input: ProposalRenderInput): Promise<Uint8Array>;
}

/** Reads the proposal defaults, without an actor. `PlatformSettingsService` implements it. */
export interface ProposalSettingsReaderPort {
    getProposalDefaults(): Promise<CommercialProposalDefaults>;
}

/**
 * Builds the default email copy of a proposal version (subject and TipTap body).
 * The host app injects it because the copy lives in `apps/api`, next to the PDF
 * copy. It must not receive the content, so it cannot leak a plan name or a price.
 */
export interface ProposalEmailCopyPort {
    buildDefaultEmail(input: {
        readonly locale: CommercialProposalLocale;
        readonly recipientName: string;
        readonly number: number;
        readonly validUntil: string;
    }): { readonly subject: string; readonly bodyJson: TiptapDocument };
}
