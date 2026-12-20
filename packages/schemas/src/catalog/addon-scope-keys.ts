import { EntitlementKeyEnum } from './key-enums.js';
import { LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL } from './listing-photo-limit.js';

/**
 * The limit keys an add-on of scope `LISTING` can grant (HOS-2669): the per-listing photo caps,
 * the only limits step 7 and the public gallery read with the listing in hand. Every other limit
 * (publication counts, monthly quotas, ...) is a per-account or per-vertical number, so a
 * per-listing add-on over it would be sold and never apply.
 */
export const LISTING_SCOPE_LIMIT_KEYS: readonly string[] = Object.values(
    LISTING_PHOTO_LIMIT_KEY_BY_VERTICAL
);

/**
 * The entitlement keys an add-on of scope `LISTING` can grant (HOS-2669): the ones with a
 * per-listing reader, `featured_listing` (the featured sync) and the own-video upload of each
 * listing vertical (`listing-video-eligibility`). Any other entitlement is resolved over the
 * whole `user + vertical` and would be ignored for a listing-scoped source.
 */
export const LISTING_SCOPE_ENTITLEMENT_KEYS: readonly string[] = [
    EntitlementKeyEnum.FEATURED_LISTING,
    EntitlementKeyEnum.CAN_UPLOAD_ACCOMMODATION_VIDEO,
    EntitlementKeyEnum.CAN_UPLOAD_VENUE_VIDEO,
    EntitlementKeyEnum.CAN_UPLOAD_EXPERIENCE_VIDEO
];

/**
 * Whether an add-on version content is a combination that works for its scope (HOS-2669).
 * `VERTICAL_SUBSCRIPTION` and `USER` fold into the cached `user + vertical` set, so they work
 * with any key. `LISTING` works only with {@link LISTING_SCOPE_LIMIT_KEYS} and
 * {@link LISTING_SCOPE_ENTITLEMENT_KEYS}, and must grant at least one key.
 *
 * @param input.scopeType - The version scope.
 * @param input.entitlements - The entitlement keys the version grants.
 * @param input.limits - The limits the version grants (only the keys are read).
 * @returns `{ supported: true }`, or `{ supported: false, key }` naming the first key that
 * cannot apply per listing (`key` is `null` when the version grants nothing).
 */
export function checkAddonScopeCombination({
    scopeType,
    entitlements,
    limits
}: {
    readonly scopeType: 'LISTING' | 'VERTICAL_SUBSCRIPTION' | 'USER';
    readonly entitlements: readonly string[];
    readonly limits: readonly { readonly key: string }[];
}): { readonly supported: true } | { readonly supported: false; readonly key: string | null } {
    if (scopeType !== 'LISTING') return { supported: true };
    if (entitlements.length === 0 && limits.length === 0) return { supported: false, key: null };
    const badEntitlement = entitlements.find(
        (key) => !LISTING_SCOPE_ENTITLEMENT_KEYS.includes(key)
    );
    if (badEntitlement !== undefined) return { supported: false, key: badEntitlement };
    const badLimit = limits.find(({ key }) => !LISTING_SCOPE_LIMIT_KEYS.includes(key));
    if (badLimit !== undefined) return { supported: false, key: badLimit.key };
    return { supported: true };
}
