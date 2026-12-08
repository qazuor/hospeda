/**
 * @file resolve-restriction.ts
 * @description Turns a restriction-catalog entry into a portal destination
 * (HOS-2922, spec §6.3). Pure: no URL is built here (`buildPortalUrl` does it),
 * so a test can walk the whole catalog without the API runtime.
 */

import type { PortalDestination, PortalListingVertical } from '@repo/portal-routes';
import type {
    RestrictionEntry,
    RestrictionGlobalTarget,
    RestrictionVerticalTarget
} from './restriction-catalog';

/** Arguments of {@link resolveRestrictionDestination}. RO-RO. */
export interface ResolveRestrictionDestinationArgs {
    /** The catalog entry. */
    readonly entry: RestrictionEntry;
    /** The vertical, when known. */
    readonly vertical?: PortalListingVertical;
    /** The listing id; pass it ONLY after checking the caller owns it (AC-7). */
    readonly listingId?: string;
    /** Whether the owner has a subscription (S-7); without one the plans are linked. */
    readonly hasSubscription?: boolean;
}

/** Outcome of {@link resolveRestrictionDestination}. */
export type ResolveRestrictionDestinationResult =
    | { readonly ok: true; readonly destination: PortalDestination }
    /** The entry points somewhere that depends on the vertical, which is unknown. */
    | { readonly ok: false; readonly reason: 'vertical_required' };

/** Destination of a target that holds for every vertical. */
function globalDestination({
    target,
    vertical,
    hasSubscription
}: {
    readonly target: RestrictionGlobalTarget;
    readonly vertical?: PortalListingVertical;
    readonly hasSubscription: boolean;
}): ResolveRestrictionDestinationResult {
    if (target.kind === 'page') {
        return { ok: true, destination: { kind: 'page', page: target.page } };
    }
    if (hasSubscription) {
        return { ok: true, destination: { kind: 'subscription' } };
    }
    return vertical === undefined
        ? { ok: false, reason: 'vertical_required' }
        : { ok: true, destination: { kind: 'plans', vertical } };
}

/** Destination of a per-vertical target; an editor section needs a listing id. */
function verticalDestination({
    target,
    vertical,
    listingId,
    hasSubscription
}: {
    readonly target: RestrictionVerticalTarget<PortalListingVertical> | undefined;
    readonly vertical: PortalListingVertical;
    readonly listingId?: string;
    readonly hasSubscription: boolean;
}): ResolveRestrictionDestinationResult {
    if (target === undefined || target.kind === 'ownerListings') {
        return { ok: true, destination: { kind: 'ownerListings', vertical } };
    }
    if (target.kind === 'editorSection') {
        return {
            ok: true,
            destination:
                listingId === undefined
                    ? { kind: 'ownerListings', vertical }
                    : { kind: 'listingEditor', vertical, id: listingId, section: target.section }
        };
    }
    return globalDestination({ target, vertical, hasSubscription });
}

/**
 * The portal destination of a restriction.
 *
 * - Without a (verified) listing id an editor section falls back to the owner's
 *   listing list, which names no id (HOS-2335 AC-C4).
 * - A vertical the entry has no section for falls back to its listing list.
 *
 * @param args - The entry and what is known about the caller
 * @returns The destination, or `vertical_required` when it depends on a vertical
 *
 * @example
 * ```typescript
 * resolveRestrictionDestination({ entry: RESTRICTION_CATALOG.rename_listing, vertical: 'venue', listingId });
 * ```
 */
export function resolveRestrictionDestination({
    entry,
    vertical,
    listingId,
    hasSubscription = false
}: ResolveRestrictionDestinationArgs): ResolveRestrictionDestinationResult {
    const { destination } = entry;
    if (destination.scope === 'all') {
        return globalDestination({ target: destination.target, vertical, hasSubscription });
    }
    if (vertical === undefined) {
        return { ok: false, reason: 'vertical_required' };
    }
    const byVertical: Readonly<
        Partial<Record<PortalListingVertical, RestrictionVerticalTarget<PortalListingVertical>>>
    > = destination.byVertical;
    return verticalDestination({
        target: byVertical[vertical],
        vertical,
        listingId,
        hasSubscription
    });
}
