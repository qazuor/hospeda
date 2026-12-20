/**
 * Whether a venue owner's plan grants named group reservations and the birthday
 * benefit (HOS-2277, HOS-2278): the `venue_group_reservations` key.
 *
 * Built exactly like the `isOwnerEntitled` callback of `venue_reservations`
 * (HOS-2275): the OWNER's effective set, never the caller's, and FAIL CLOSED. A
 * lapsed plan, or an owner whose set cannot be read, is "not entitled".
 *
 * @module utils/venue-group-entitlement
 */

import { EntitlementKeyEnum, VerticalEnum } from '@repo/schemas';
import { readEffectiveKeys } from './listing-access/user-gate';

/**
 * Asks whether the owner's plan grants `venue_group_reservations`.
 *
 * @param params.ownerId - The venue owner's account id.
 * @returns `true` only when the key is granted; `false` on any failure to read it.
 */
export async function isOwnerGroupEntitled({
    ownerId
}: {
    readonly ownerId: string;
}): Promise<boolean> {
    const keys = await readEffectiveKeys({
        userId: ownerId,
        vertical: VerticalEnum.VENUE,
        keys: [EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS]
    });
    return keys[EntitlementKeyEnum.VENUE_GROUP_RESERVATIONS] === true;
}
