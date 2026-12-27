import type { Clock } from '@repo/billing-verticals-contract';
import { type LimitKeyEnum, PublicationStatusEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import {
    type PublicationListing,
    type PublicationTransaction,
    UNIT_LIMIT_KEY_BY_FAMILY
} from './publication-types';
import type { PublicationUnit } from './unit-publication-types';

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
 * Publishes and hides units, and recomputes what the listing shows. Every change of a unit's
 * status goes through here. It decides nothing: the caller checked the request before.
 *
 * @param args.publish - Units that go to `PUBLISHED`
 * @param args.hide - Units that go to `DRAFT`
 */
export async function writeUnitVisibility(args: {
    readonly tx: PublicationTransaction;
    readonly clock: Clock;
    readonly listingId: string;
    readonly publish: readonly PublicationUnit[];
    readonly hide: readonly PublicationUnit[];
}): Promise<void> {
    const at = args.clock.now();
    for (const [status, units] of [
        ['DRAFT', args.hide],
        ['PUBLISHED', args.publish]
    ] as const) {
        if (units.length === 0) continue;
        await args.tx.writeUnitStatuses({ unitIds: units.map(({ id }) => id), status, at });
    }
    await args.tx.recomputeDerivedFields({ listingId: args.listingId });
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
    if (incomplete.length > 0) {
        return {
            applied: false,
            reason: 'UNIT_INCOMPLETE',
            units: incomplete.map(({ id, missing }) => ({ id, missing }))
        };
    }

    const published = units.filter(({ status }) => status === 'PUBLISHED');
    const final = [...published.filter(({ id }) => !hideIds.has(id)), ...publish];
    if (publish.length > 0) {
        const { ownerId } = listing;
        const maxAllowed = await tx.readUnitLimit({ userId: ownerId, family });
        const others = await tx.countPublishedUnits({
            ownerId,
            family,
            exceptListingId: listing.id
        });
        if (maxAllowed !== UNLIMITED_LIMIT_VALUE && others + final.length > maxAllowed) {
            return {
                applied: false,
                reason: 'LIMIT_REACHED',
                limitKey: UNIT_LIMIT_KEY_BY_FAMILY[family],
                currentCount: others + published.length,
                maxAllowed
            };
        }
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
