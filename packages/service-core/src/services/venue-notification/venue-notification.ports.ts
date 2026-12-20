/**
 * Ports of the venue notification subscription service (HOS-2266).
 *
 * service-core must not import `apps/api`, so everything that depends on the
 * owner's plan comes in through these ports. The API composes them from
 * `readEffectiveKeys` (`apps/api/src/utils/listing-access/user-gate.ts`).
 *
 * @module services/venue-notification/ports
 */

/**
 * The gate: which venues currently send notifications.
 *
 * A venue is enabled only when ALL of these hold: its owner's effective plan has
 * `venue_event_notifications`, the venue is `PUBLISHED` and it is not deleted.
 * Implementations must fail CLOSED: on any error return `false` for every venue.
 *
 * @param input.venueIds - Venues to evaluate (never empty when called).
 * @returns A map with one entry per requested venue. A venue missing from the map
 *   is treated as `false` by every caller.
 */
export type IsNotificationsEnabled = (input: {
    readonly venueIds: readonly string[];
}) => Promise<ReadonlyMap<string, boolean>>;

/**
 * Asks whether an OWNER's plan grants `venue_event_notifications`, for the
 * follower summary. Fail closed: an error or a missing port answers `false`.
 */
export type IsOwnerNotificationsEntitled = (input: {
    readonly ownerId: string;
}) => Promise<boolean>;
