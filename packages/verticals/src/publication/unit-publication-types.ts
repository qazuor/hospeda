import type { AccommodationFamily, UnitStatus } from '@repo/schemas';

/** A family whose listings have units (HOS-55). */
export type UnitFamily = Exclude<AccommodationFamily, 'SINGLE'>;

/** What the publication rules read of a unit. */
export interface PublicationUnit {
    readonly id: string;
    readonly status: UnitStatus;
    readonly outOfService: boolean;
    /** Null until its first publication. Decides who keeps a place under the cap. */
    readonly firstPublishedAt: Date | null;
    /** What its group still needs before the unit can be published. Empty when it is complete. */
    readonly missing: readonly string[];
}

/** The reads and writes of units, inside the publication transaction. */
export interface UnitPublicationTransaction {
    /**
     * Locks the listing, its groups and its units, in that order, and reads the live units.
     * Empty for a common listing.
     */
    lockUnits(args: { readonly listingId: string }): Promise<readonly PublicationUnit[]>;
    /**
     * Counts the units that use the owner's cap of a family in every listing but one: the
     * published ones of published listings, in service or not, and the published ones of a
     * listing hidden or archived only because all of them are out of service, as long as it can
     * come back. The same places the distribution of the cap keeps.
     */
    countPublishedUnits(args: {
        readonly ownerId: string;
        readonly family: UnitFamily;
        readonly exceptListingId: string;
    }): Promise<number>;
    /** Reads the owner's cap of a family. A plan without the row has none: `0`. */
    readUnitLimit(args: { readonly userId: string; readonly family: UnitFamily }): Promise<number>;
    /** Writes the status of units. Only `unit-publication.ts` may call it (a guard checks it). */
    writeUnitStatuses(args: {
        readonly unitIds: readonly string[];
        readonly status: UnitStatus;
        readonly at: Date;
    }): Promise<void>;
    /** Recomputes what the listing shows from its units, after a change of which ones are shown. */
    recomputeDerivedFields(args: { readonly listingId: string }): Promise<void>;
}
