import type { Locale } from '@repo/i18n';
import type { DynamicBlockConfig, NewsletterDynamicEntityTypeEnum } from '@repo/schemas';
import type { ServiceContext } from '../../../types/index.js';

/** Plain-text card content for one locale; only HTTPS images are allowed. */
export interface DynamicCard {
    readonly name: string;
    readonly summary: string;
    readonly bodyHtml?: string;
    readonly imageUrl: string | null;
    readonly url: string;
    /**
     * Optional grouping heading (What's New, HOS-2985). When a block's cards carry
     * at least two distinct `key`s the renderer groups them under `title`,
     * ordered by `rank`; with a single group no heading is shown.
     */
    readonly section?: { readonly key: string; readonly rank: number; readonly title: string };
}

/** API-owned partner presence check; absence of this port fails closed. */
export interface PartnerPresencePort {
    /** Return only owners whose effective set grants the public partner page. */
    goldOwnerIds(input: { readonly ownerUserIds: readonly string[] }): Promise<ReadonlySet<string>>;
}

/** Publication bounds for a recurring What’s New edition. */
export interface WhatsNewEdition {
    readonly activatedAt: Date;
    readonly slotAt: Date;
}

/** Requested locales mapped to their resolved card content. */
export type LocalizedCard = Readonly<Partial<Record<Locale, DynamicCard>>>;

/** An item removed during eligibility revalidation. */
export interface DroppedItem {
    readonly id: string;
    readonly reason:
        | 'not_published'
        | 'deleted'
        | 'below_min_reviews'
        | 'destination_mismatch'
        /** Already shown by an earlier block of the same campaign (HOS-3209). */
        | 'claimed_by_earlier_block';
}

/** Ranked candidate request; the caller supplies a stable clock. */
export interface FetchCandidatesInput {
    readonly block: DynamicBlockConfig;
    readonly now: Date;
    readonly excludeIds: readonly string[];
    readonly limit: number;
    readonly whatsNewEdition?: WhatsNewEdition;
    /** Explicit segment roles. Omit for an unsegmented audience. */
    readonly audienceRoles?: readonly string[];
}

/** Data access needed by the write-free newsletter resolver. */
export interface DynamicSourcePort {
    /** Bind the port to a transaction for the final pinned-selection guard. */
    withTx?(tx: NonNullable<ServiceContext['tx']>): DynamicSourcePort;
    fetchCandidates(input: FetchCandidatesInput): Promise<readonly string[]>;
    revalidate(input: {
        readonly block: DynamicBlockConfig;
        readonly ids: readonly string[];
        readonly now: Date;
        readonly whatsNewEdition?: WhatsNewEdition;
        readonly audienceRoles?: FetchCandidatesInput['audienceRoles'];
    }): Promise<{ readonly validIds: readonly string[]; readonly dropped: readonly DroppedItem[] }>;
    loadCards(input: {
        readonly ids: readonly string[];
        readonly locales: readonly Locale[];
        readonly entityType?: NewsletterDynamicEntityTypeEnum;
        /** Required for EVENT cards; never substituted with the system clock. */
        readonly now?: Date;
        readonly audienceRoles?: FetchCandidatesInput['audienceRoles'];
    }): Promise<ReadonlyMap<string, LocalizedCard>>;
}
