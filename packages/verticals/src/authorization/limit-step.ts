import type { VerticalEnum } from '@repo/schemas';
import { foldListingDelta } from '../effective-set/fold';
import type { SourceGrant } from '../effective-set/types';
import type { EffectiveSetPort } from './entitlement-step';

/**
 * Reads what the `LISTING`-scope add-ons of one listing grant of one limit key (HOS-2669). The
 * cached effective set never holds them; step 7 folds this delta onto it for the listing the
 * operation is about.
 */
export type ListingLimitDeltaPort = (args: {
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly listingId: string;
    readonly key: string;
}) => Promise<readonly SourceGrant[]>;

/**
 * Step 7 rejects requests above the subject's effective limit.
 *
 * A limit absent from the effective set reads as `0`, unless the caller passes
 * `fallbackMax`: it is asked only for an absent limit, and its answer (when
 * defined) becomes the cap. The resolver passes it solely for the pre-trial
 * DRAFT photo allowance (HOS-1721); a limit the effective set does carry
 * always wins.
 *
 * `listingId` + `listingLimitDelta` (HOS-2669): when the request is about one listing, the
 * grants of that listing's own `LISTING` add-ons are folded onto the effective value with the
 * key's strategy, so a per-listing add-on adds capacity to that listing and to no other.
 */
export async function resolveLimitStep(args: {
    readonly userId: string;
    readonly vertical: VerticalEnum;
    readonly limit: { readonly key: string; readonly requested: number };
    readonly effectiveSet: EffectiveSetPort;
    readonly fallbackMax?: () => Promise<number | undefined>;
    readonly listingId?: string;
    readonly listingLimitDelta?: ListingLimitDeltaPort;
}): Promise<
    | { readonly allowed: true }
    | {
          readonly allowed: false;
          readonly reason: 'LIMIT_REACHED';
          readonly key: string;
          readonly max: number;
          readonly requested: number;
      }
> {
    const effective = await args.effectiveSet({ userId: args.userId, vertical: args.vertical });
    const effectiveMax = effective.limits.get({
        key: args.limit.key,
        userId: args.userId,
        vertical: args.vertical
    });
    const deltas =
        args.listingId && args.listingLimitDelta
            ? await args.listingLimitDelta({
                  userId: args.userId,
                  vertical: args.vertical,
                  listingId: args.listingId,
                  key: args.limit.key
              })
            : [];
    const withListing = foldListingDelta({
        key: args.limit.key,
        base: effectiveMax,
        deltas
    });
    const max = withListing ?? (args.fallbackMax ? await args.fallbackMax() : undefined) ?? 0;
    return args.limit.requested > max
        ? {
              allowed: false,
              reason: 'LIMIT_REACHED',
              key: args.limit.key,
              max,
              requested: args.limit.requested
          }
        : { allowed: true };
}
