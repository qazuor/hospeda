/**
 * Listing-access declarations of the venue guest list routes (HOS-2274).
 *
 * Three kinds of call, as in the promotion routes:
 *
 * - **configure** (`PUT`): `write` intent. Needs the `venue_guest_list` key and
 *   room under `max_venue_guest_list_size`, compared with the CAPACITY the
 *   owner configures (not with how many guests signed up). `2147483647` is "no
 *   cap" and is accepted by an unlimited plan.
 * - **read** (`GET`, CSV): `read` intent, no entitlement: after a downgrade the
 *   owner keeps reading what was signed up.
 * - **close, mark** (`DELETE`, `PATCH`): `delete` intent. The resolver skips the
 *   section key, so attendance and cancellations are never plan-gated.
 *
 * The `listingAccess` objects themselves are written INLINE in `owner.ts`: the
 * G2 and G-R3-C guards read `vertical` and `operation` as literals.
 *
 * @module routes/venue-guest-list/guest-list-access
 */
import { EntitlementKeyEnum, LimitKeyEnum } from '@repo/schemas';

/** The catalog section every guest list route declares. */
export const GUEST_LIST_SECTION_ID = 'guestList';

/**
 * The limit the configure route requests: the CAPACITY the owner configures, not
 * how many guests signed up. `2147483647` (no cap) passes only when the plan's
 * effective maximum is the same sentinel.
 */
export const guestListCapacityLimit = async ({
    body
}: {
    readonly body?: Record<string, unknown>;
}) => ({
    key: LimitKeyEnum.MAX_VENUE_GUEST_LIST_SIZE,
    requested: Number(body?.capacity ?? 0)
});

/** The capability the configure route demands (step 6). */
export const GUEST_LIST_CAPABILITIES = [EntitlementKeyEnum.VENUE_GUEST_LIST] as const;
