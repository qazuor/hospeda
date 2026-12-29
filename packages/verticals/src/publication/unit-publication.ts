import type { Clock } from '@repo/billing-verticals-contract';
import { type LimitKeyEnum, PublicationStatusEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import {
    type PublicationListing,
    type PublicationTransaction,
    UNIT_LIMIT_KEY_BY_FAMILY
} from './publication-types';
import type { PublicationUnit, UnitFamily } from './unit-publication-types';

/** Why the visibility of units was not changed. */
export type UnitVisibilityDenial =
    | { readonly reason: 'NOT_FOUND' }
    | {
          readonly reason: 'UNIT_INCOMPLETE';
          readonly units: readonly { readonly id: string; readonly missing: readonly string[] }[];
      }
    | {
          readonly reason: 'LIMIT_REACHED';
          readonly limitKey: LimitKeyEnum;
          /** The units that use the cap now, before the request. */
          readonly currentCount: number;
          readonly maxAllowed: number;
      }
    | { readonly reason: 'LAST_OPERATIVE_UNIT' };

/** The result of {@link applyUnitVisibility}. A refusal wrote nothing. */
export type UnitVisibilityResult =
    | { readonly applied: true; readonly changed: boolean }
    | ({ readonly applied: false } & UnitVisibilityDenial);

/**
 * Publishes, hides and stores units, and recomputes what the listing shows. Every change of a unit's
 * status goes through here. It decides nothing: the caller checked the request before.
 *
 * @param args.publish - Units that go to `PUBLISHED`
 * @param args.hide - Units that go to `DRAFT`
 * @param args.store - Units that go to `STORED`: hidden by the cap, and back on their own
 */
export async function writeUnitVisibility(args: {
    readonly tx: PublicationTransaction;
    readonly clock: Clock;
    readonly listingId: string;
    readonly publish: readonly PublicationUnit[];
    readonly hide: readonly PublicationUnit[];
    readonly store?: readonly PublicationUnit[];
}): Promise<void> {
    const at = args.clock.now();
    for (const [status, units] of [
        ['DRAFT', args.hide],
        ['STORED', args.store ?? []],
        ['PUBLISHED', args.publish]
    ] as const) {
        if (units.length === 0) continue;
        await args.tx.writeUnitStatuses({ unitIds: units.map(({ id }) => id), status, at });
    }
    await args.tx.recomputeDerivedFields({ listingId: args.listingId });
}

/**
 * Checks that the units a listing would keep published fit in the owner's cap of its family,
 * next to the ones of the owner's other listings. Reads both numbers inside the lock.
 *
 * @param args.wanted - How many units of this listing would be published
 * @param args.inUse - How many of them use the cap now
 * @returns The refusal, or `null` when they fit
 */
async function refuseOverUnitCap(args: {
    readonly tx: PublicationTransaction;
    readonly listing: PublicationListing;
    readonly family: UnitFamily;
    readonly wanted: number;
    readonly inUse: number;
}): Promise<UnitVisibilityDenial | null> {
    const { tx, listing, family } = args;
    const maxAllowed = await tx.readUnitLimit({ userId: listing.ownerId, family });
    const others = await tx.countPublishedUnits({
        ownerId: listing.ownerId,
        family,
        exceptListingId: listing.id
    });
    if (maxAllowed === UNLIMITED_LIMIT_VALUE || others + args.wanted <= maxAllowed) return null;
    return {
        reason: 'LIMIT_REACHED',
        limitKey: UNIT_LIMIT_KEY_BY_FAMILY[family],
        currentCount: others + args.inUse,
        maxAllowed
    };
}

/** What publishing a complex or hotel does to its units. Nothing is written yet. */
export interface UnitPublicationPlan {
    /** Units that go to `PUBLISHED`. */
    readonly publish: readonly PublicationUnit[];
    /** Units that go to `DRAFT`. */
    readonly hide: readonly PublicationUnit[];
    /** Whether a guest would find some unit in service. */
    readonly hasOperative: boolean;
    /** Checks the cap of the family. Only for a covered owner: a trial starts without one. */
    readonly refuseOverCap: () => Promise<UnitVisibilityDenial | null>;
}

/**
 * Works out which units go out with a complex or hotel that is being published: the chosen ones;
 * without a choice, the ones already `PUBLISHED`; and when there are none, every complete draft.
 *
 * A choice is the whole set: a published unit left out of it goes back to `DRAFT`. A stored unit
 * only comes back when it is chosen.
 *
 * @param args.tx - The locked publication transaction
 * @param args.listing - The listing, as read inside the lock
 * @param args.family - Its family
 * @param args.unitIds - The units the owner chose
 * @returns The plan, or why these units cannot be published
 */
export async function planUnitPublication(args: {
    readonly tx: PublicationTransaction;
    readonly listing: PublicationListing;
    readonly family: UnitFamily;
    readonly unitIds?: readonly string[];
}): Promise<
    | { readonly ok: true; readonly plan: UnitPublicationPlan }
    | { readonly ok: false; readonly denial: UnitVisibilityDenial }
> {
    const { tx, listing, family } = args;
    const units = await tx.lockUnits({ listingId: listing.id });
    const published = units.filter(({ status }) => status === 'PUBLISHED');
    let wanted: readonly PublicationUnit[];
    if (args.unitIds) {
        const chosen = new Set(args.unitIds);
        wanted = units.filter(({ id }) => chosen.has(id));
        if (wanted.length !== chosen.size) return { ok: false, denial: { reason: 'NOT_FOUND' } };
    } else if (published.length > 0) {
        wanted = published;
    } else {
        wanted = units.filter(({ status, missing }) => status === 'DRAFT' && missing.length === 0);
    }

    const incomplete = wanted.filter(({ missing }) => missing.length > 0);
    if (incomplete.length > 0) return { ok: false, denial: describeIncomplete(incomplete) };

    const wantedIds = new Set(wanted.map(({ id }) => id));
    return {
        ok: true,
        plan: {
            publish: wanted.filter(({ status }) => status !== 'PUBLISHED'),
            hide: published.filter(({ id }) => !wantedIds.has(id)),
            hasOperative: wanted.some(({ outOfService }) => !outOfService),
            // The listing is not published yet, so its own units do not use the cap now.
            refuseOverCap: () =>
                refuseOverUnitCap({ tx, listing, family, wanted: wanted.length, inUse: 0 })
        }
    };
}

/** The refusal that names what each incomplete unit is missing. */
function describeIncomplete(units: readonly PublicationUnit[]): UnitVisibilityDenial {
    return {
        reason: 'UNIT_INCOMPLETE',
        units: units.map(({ id, missing }) => ({ id, missing }))
    };
}

/**
 * Publishes some units of a complex or hotel and hides others, as one change: all of it is
 * applied, or none. Must run inside `withPublicationLock` of the listing's owner, which is what
 * keeps two requests from passing the cap together.
 *
 * The cap is checked on the final result, so one unit can take the place of another with the cap
 * full, and only when some unit becomes published: an owner over the cap can always hide.
 *
 * A published listing must keep an operative unit; one that is not published may keep none. This
 * does not ask whether the listing is published: refusing to publish units of a listing that is
 * not is up to the caller.
 *
 * @param args.tx - The locked publication transaction
 * @param args.listing - The listing, as read inside the lock
 * @param args.publish - Ids to publish. One already published changes nothing
 * @param args.hide - Ids to send back to `DRAFT`, stored ones included. None may be in `publish`
 * @returns Whether it was applied, or why not
 */
export async function applyUnitVisibility(args: {
    readonly tx: PublicationTransaction;
    readonly clock: Clock;
    readonly listing: PublicationListing;
    readonly publish: readonly string[];
    readonly hide: readonly string[];
}): Promise<UnitVisibilityResult> {
    const { tx, clock, listing } = args;
    const { family } = listing;
    if (family === 'SINGLE') return { applied: false, reason: 'NOT_FOUND' };

    const publishIds = new Set(args.publish);
    const hideIds = new Set(args.hide);
    if (args.hide.some((id) => publishIds.has(id))) {
        throw new Error('A unit cannot be published and hidden in the same request');
    }
    const units = await tx.lockUnits({ listingId: listing.id });
    const known = new Set(units.map(({ id }) => id));
    if ([...publishIds, ...hideIds].some((id) => !known.has(id))) {
        return { applied: false, reason: 'NOT_FOUND' };
    }

    const publish = units.filter(({ id, status }) => publishIds.has(id) && status !== 'PUBLISHED');
    const hide = units.filter(({ id, status }) => hideIds.has(id) && status !== 'DRAFT');
    if (publish.length + hide.length === 0) return { applied: true, changed: false };

    const incomplete = publish.filter(({ missing }) => missing.length > 0);
    if (incomplete.length > 0) return { applied: false, ...describeIncomplete(incomplete) };

    const published = units.filter(({ status }) => status === 'PUBLISHED');
    const final = [...published.filter(({ id }) => !hideIds.has(id)), ...publish];
    if (publish.length > 0) {
        const overCap = await refuseOverUnitCap({
            tx,
            listing,
            family,
            wanted: final.length,
            inUse: published.length
        });
        if (overCap) return { applied: false, ...overCap };
    }

    if (
        listing.publicationStatus === PublicationStatusEnum.PUBLISHED &&
        final.every(({ outOfService }) => outOfService)
    ) {
        return { applied: false, reason: 'LAST_OPERATIVE_UNIT' };
    }

    await writeUnitVisibility({ tx, clock, listingId: listing.id, publish, hide });
    return { applied: true, changed: true };
}
