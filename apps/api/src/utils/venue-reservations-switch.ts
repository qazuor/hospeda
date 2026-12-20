/**
 * The owner's on/off switch of table / VIP reservations, folded into the public
 * venue payload (HOS-2275).
 *
 * `projectPublicListings` already sets `reservationsEnabled` from the owner's
 * plan and the venue's business lines (the catalog section is `available`). This
 * adds the half a catalog cannot know: the owner configured reservations and did
 * not pause them (`venue_reservation_setting.is_enabled`). One query per page,
 * and only for the listings the plan half already let through, so a page of
 * venues without the entitlement costs nothing.
 *
 * FAILS CLOSED. A failed read answers `false` for every candidate and never
 * throws: hiding a button is recoverable, advertising reservations a venue does
 * not take is not. The payload carries the boolean only, never the setting.
 *
 * @module utils/venue-reservations-switch
 */

import { venueReservationSettingModel } from '@repo/db';
import { apiLogger } from './logger';

/**
 * Narrows `reservationsEnabled` to the venues whose owner switched reservations on.
 *
 * @param params.items - Projected public venues (each with the plan half already set).
 * @returns The same items, `reservationsEnabled` final.
 */
export async function withReservationsSwitch<
    T extends {
        readonly id: string;
        readonly reservationsEnabled?: boolean;
        readonly reservationKinds?: readonly string[];
    }
>({ items }: { readonly items: readonly T[] }): Promise<T[]> {
    const candidates = items.filter((item) => item.reservationsEnabled === true);
    if (candidates.length === 0) return [...items];
    let enabledIds: ReadonlySet<string>;
    try {
        enabledIds = await venueReservationSettingModel.findEnabledVenueIds({
            venueIds: candidates.map((item) => item.id)
        });
    } catch (error) {
        apiLogger.warn({ error }, 'Reservation switch lookup failed; hiding the booking button');
        enabledIds = new Set();
    }
    return items.map((item) =>
        item.reservationsEnabled === true && !enabledIds.has(item.id)
            ? { ...item, reservationsEnabled: false, reservationKinds: [] }
            : item
    );
}
