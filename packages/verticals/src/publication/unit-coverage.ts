import type { Clock } from '@repo/billing-verticals-contract';
import { PublicationStatusEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import type { UnitChangeListing } from './publication-notices';
import type {
    PublicationListing,
    PublicationTransaction,
    PublicationVertical
} from './publication-types';
import {
    allocateUnitCoverage,
    type UnitCoverageListing,
    type UnitCoverageOutcome
} from './unit-coverage-allocation';
import { writeUnitVisibility } from './unit-publication';
import type { UnitFamily } from './unit-publication-types';

/** The requirement a listing meets with a unit in service. It never sets a listing aside. */
const READY_UNIT_REQUIREMENT = 'readyUnit';

/** Listings changed by {@link applyUnitCoverage}. */
export interface UnitCoverageResult {
    readonly lowered: readonly string[];
    readonly restored: readonly string[];
    readonly restoredFromArchived: readonly string[];
    /** Could be shown again, and found no place or an address already in use. */
    readonly notRestored: readonly string[];
    /** What each listing shows now and what this pass stored or brought back. */
    readonly units: readonly UnitChangeListing[];
}

/**
 * Reads how many units of a family the owner may have published. A plan without the row covers
 * none: an absent cap is `0`, not "nothing to do" as it is for common listings.
 *
 * @param args.exceptListingId - Leaves room only for this listing: the places its owner's other
 *   listings use are taken
 */
export async function readUnitSlots(args: {
    readonly tx: PublicationTransaction;
    readonly userId: string;
    readonly family: UnitFamily;
    readonly exceptListingId?: string;
}): Promise<number> {
    const { tx, userId, family, exceptListingId } = args;
    const cap = await tx.readUnitLimit({ userId, family });
    if (cap === UNLIMITED_LIMIT_VALUE) return Number.POSITIVE_INFINITY;
    if (exceptListingId === undefined) return cap;
    return cap - (await tx.countPublishedUnits({ ownerId: userId, family, exceptListingId }));
}

/**
 * Leaves the listings of one family, and their units, as the cap allows (HOS-55): the units left
 * over are stored, and the stored ones come back when they fit. Must run inside
 * `withPublicationLock` of the owner.
 *
 * A listing that cannot come back is set aside first and spends no place: one that lacks something
 * of its own, or whose address is taken. Only the write knows the address for sure, so the listings
 * are shown first; when one is refused, its places are distributed again among the rest. That adds
 * places for the others and never takes one away, so what was already shown stays.
 *
 * @param args.listings - Listings of the family: published, hidden by billing, or archived with an
 *   origin that may come back
 * @param args.slots - How many units fit ({@link readUnitSlots})
 * @param args.keepUnitIds - The units the owner chose to keep
 */
export async function applyUnitCoverage(args: {
    readonly tx: PublicationTransaction;
    readonly clock: Clock;
    readonly vertical: PublicationVertical;
    readonly listings: readonly PublicationListing[];
    readonly slots: number;
    readonly keepUnitIds?: ReadonlySet<string>;
    readonly correlationId: string;
}): Promise<UnitCoverageResult> {
    const { tx, clock, vertical, correlationId } = args;
    const { PUBLISHED, ARCHIVED } = PublicationStatusEnum;
    const at = clock.now();
    let participating = await readParticipants(args);
    const restored = new Set<string>();
    const refused = new Set<string>();

    const moveTo = async (listing: PublicationListing, to: PublicationStatusEnum) => {
        // As with common listings, only coming back restarts the inactivity clock.
        const clockFacts = to === PUBLISHED ? { inactiveSince: at } : {};
        const from = listing.publicationStatus;
        const write = { vertical, listingId: listing.id, from, to, ...clockFacts };
        if (!(await tx.setPublicationStatus(write))) return false;
        await tx.insertStatusChangedEvent({
            ...write,
            ...(to === PUBLISHED ? { oldInactiveSince: listing.inactiveSince } : {}),
            actorType: 'job',
            correlationId
        });
        return true;
    };

    let outcomes: readonly UnitCoverageOutcome[];
    let refusedNow: boolean;
    do {
        refusedNow = false;
        outcomes = allocateUnitCoverage({
            listings: participating,
            slots: args.slots,
            ...(args.keepUnitIds ? { keepUnitIds: args.keepUnitIds } : {})
        });
        for (const { listing, to } of outcomes) {
            if (to !== PUBLISHED || listing.publicationStatus === PUBLISHED) continue;
            if (restored.has(listing.id)) continue;
            if (await moveTo(listing, to)) {
                restored.add(listing.id);
            } else {
                refused.add(listing.id);
                refusedNow = true;
            }
        }
        participating = participating.filter(({ listing }) => !refused.has(listing.id));
    } while (refusedNow);

    const lowered: string[] = [];
    const units: UnitChangeListing[] = [];
    for (const { listing, to, published, stored } of outcomes) {
        if (listing.publicationStatus === PUBLISHED && to !== PUBLISHED) {
            // Refused only when the listing was deleted meanwhile: there is nothing left to do.
            if (!(await moveTo(listing, to))) continue;
            lowered.push(listing.id);
        }
        const publish = published.filter(({ status }) => status !== 'PUBLISHED');
        const store = stored.filter(({ status }) => status !== 'STORED');
        const changed = to !== listing.publicationStatus || publish.length + store.length > 0;
        // After the status: what the listing shows from its units depends on being published.
        if (changed)
            await writeUnitVisibility({
                tx,
                clock,
                listingId: listing.id,
                publish,
                hide: [],
                store
            });
        units.push({
            listingId: listing.id,
            publishedUnitIds: published.map(({ id }) => id),
            storedUnitIds: store.map(({ id }) => id),
            returnedUnitIds: publish.map(({ id }) => id)
        });
    }

    return {
        lowered,
        restored: [...restored],
        restoredFromArchived: args.listings
            .filter(
                ({ id, publicationStatus }) => publicationStatus === ARCHIVED && restored.has(id)
            )
            .map(({ id }) => id),
        notRestored: [
            ...refused,
            ...outcomes
                .filter(
                    ({ listing, published }) =>
                        listing.publicationStatus !== PUBLISHED && published.length === 0
                )
                .map(({ listing }) => listing.id)
        ],
        units
    };
}

/** Locks the units of the listings that may be shown. A published one always takes part. */
async function readParticipants(args: {
    readonly tx: PublicationTransaction;
    readonly vertical: PublicationVertical;
    readonly listings: readonly PublicationListing[];
}): Promise<readonly UnitCoverageListing[]> {
    const { tx, vertical } = args;
    const hidden = args.listings.filter(
        ({ publicationStatus }) => publicationStatus !== PublicationStatusEnum.PUBLISHED
    );
    const incomplete =
        hidden.length > 0
            ? await tx.readIncompleteListingIds({
                  vertical,
                  listingIds: hidden.map(({ id }) => id)
              })
            : new Map<string, readonly string[]>();
    const hiddenIds = new Set(hidden.map(({ id }) => id));
    const participants: UnitCoverageListing[] = [];
    for (const listing of [...args.listings].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const lacksItsOwn = (incomplete.get(listing.id) ?? []).some(
            (requirement) => requirement !== READY_UNIT_REQUIREMENT
        );
        if (hiddenIds.has(listing.id) && lacksItsOwn) continue;
        participants.push({ listing, units: await tx.lockUnits({ listingId: listing.id }) });
    }
    return participants;
}
