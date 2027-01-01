import type { ListingFeaturedPorts } from '../featured/listing-featured-types';
import type {
    PublicationAfterCommit,
    PublicationBilling,
    PublicationUnitOfWork,
    PublicationVertical
} from './publication-types';
import type { UnitFamily } from './unit-publication-types';

/** The units of one family of an owner, over the listings that take part in its cap. */
export interface ReconcilerUnitSummary {
    /** `PUBLISHED` units, whether guests see them or not. */
    readonly published: number;
    readonly stored: number;
    /** Units that hold a place of the cap now. */
    readonly usingCap: number;
    /** Hidden by billing, or archived and able to return, with a unit that may come back. */
    readonly hiddenListings: number;
}

/** The caps of the plan in force for one owner and vertical, never the cached ones. */
export interface ReconcilerLiveLimits {
    /** The cap of common listings; `null` when the plan declares none. */
    readonly listing: number | null;
    /** The caps of units; `0` when the plan declares none. */
    readonly units: Readonly<Record<UnitFamily, number>>;
}

/**
 * A read-only count snapshot for one owner and vertical. Every counter covers common
 * (`SINGLE`) listings, the ones the listing cap counts, except `publishedAnyFamily`.
 */
export interface ReconcilerOwnerSummary {
    readonly published: number;
    /** Published listings of every family: losing coverage lowers them all (HOS-55). */
    readonly publishedAnyFamily: number;
    readonly unpublishedByBilling: number;
    readonly archived: number;
    readonly archivedReturnable: number;
    /** All zeros outside accommodation, which is the only vertical with units (HOS-55). */
    readonly units: Readonly<Record<UnitFamily, ReconcilerUnitSummary>>;
}

/** Presence keys whose cached effective set must match the live set. */
export type PartnerPresenceKey = 'partner_public_page' | 'partner_carousel_presence';

/** Ports used by the daily coverage reconciliation; all pages use keyset cursors. */
export interface ReconcilerPorts {
    /** HOS-1718: run listing featured sync for every pair so lost notices self-heal daily. Optional for existing test harnesses. */
    readonly featured?: Pick<ListingFeaturedPorts, 'reader' | 'unitOfWork'>;
    readonly population: {
        listOwnerVerticals(args: {
            readonly after: {
                readonly userId: string;
                readonly vertical: PublicationVertical;
            } | null;
            readonly limit: number;
        }): Promise<{
            readonly items: readonly {
                readonly userId: string;
                readonly vertical: PublicationVertical;
            }[];
            readonly next: {
                readonly userId: string;
                readonly vertical: PublicationVertical;
            } | null;
        }>;
        listPartnerUsers(args: {
            readonly after: string | null;
            readonly limit: number;
        }): Promise<{ readonly items: readonly string[]; readonly next: string | null }>;
    };
    readonly reader: {
        summarize(args: {
            readonly userId: string;
            readonly vertical: PublicationVertical;
        }): Promise<ReconcilerOwnerSummary>;
    };
    readonly liveLimit: (args: {
        readonly userId: string;
        readonly vertical: PublicationVertical;
    }) => Promise<number | null>;
    /** The same caps and the ones of units, resolving the plan once: what decides whether to run. */
    readonly liveLimits: (args: {
        readonly userId: string;
        readonly vertical: PublicationVertical;
    }) => Promise<ReconcilerLiveLimits>;
    /** HOS-55: what a complex or hotel shows from its units. */
    readonly unitDerived: {
        /** The owner's complexes and hotels, in any status. */
        listListingIds(args: {
            readonly userId: string;
            readonly vertical: PublicationVertical;
        }): Promise<readonly string[]>;
        /** Recomputes one in its own transaction. `changed` means some write had missed it. */
        recompute(args: {
            readonly userId: string;
            readonly listingId: string;
        }): Promise<{ readonly changed: boolean }>;
    };
    /** HOS-55: archives the unit group photos the plan no longer has room for. */
    readonly unitPhotos: {
        archiveSurplus(args: { readonly userId: string }): Promise<{ readonly archived: number }>;
    };
    readonly billing: PublicationBilling;
    readonly presence: {
        liveKeys(args: { readonly userId: string }): Promise<readonly PartnerPresenceKey[]>;
        cachedKeys(args: {
            readonly userId: string;
        }): Promise<readonly PartnerPresenceKey[] | null>;
        invalidate(args: { readonly userId: string }): Promise<void>;
    };
    readonly unitOfWork: PublicationUnitOfWork;
    readonly afterCommit: PublicationAfterCommit;
    readonly clock: import('@repo/billing-verticals-contract').Clock;
    readonly monitor: { ping(args: { readonly job: string }): Promise<void> };
}

/** Result of one daily reconciliation run. */
export interface ReconcilerSummary {
    readonly pairsRead: number;
    readonly ran: number;
    readonly lowered: number;
    readonly restored: number;
    readonly unitsStored: number;
    readonly unitsReturned: number;
    /** Complexes and hotels whose price or capacity was wrong. */
    readonly derivedFixed: number;
    readonly photosArchived: number;
    /** Present only when the optional featured port was provided. */
    readonly featuredChanged?: number;
    readonly partnerChecked: number;
    readonly partnerInvalidated: number;
    readonly failures: readonly {
        readonly userId: string;
        readonly vertical?: PublicationVertical;
        readonly error: unknown;
    }[];
    readonly complete: boolean;
    readonly pinged: boolean;
}
