/**
 * The owner's own switches folded into the public venue payload: table / VIP
 * reservations (HOS-2275), named groups (HOS-2277) and the birthday benefit
 * (HOS-2278).
 *
 * `projectPublicListings` already sets the PLAN half from the owner's effective
 * set and the venue's business lines (the catalog section is `available`):
 * `reservationsEnabled`, and `groupReservationsEnabled` for the group key. This
 * adds the half a catalog cannot know:
 *
 * - `reservationsEnabled`: the owner configured reservations and did not pause
 *   them (`venue_reservation_setting.is_enabled`).
 * - `groupReservationsEnabled`: reservations are on AND the venue accepts groups
 *   (`allows_groups`).
 * - `birthdayBenefit`: the venue's ACTIVE benefit, through the public projection of
 *   the benefit service. Independent of the reservation switch: it is a sign on the
 *   listing, claimed at the venue (owner decision #44).
 *
 * One query per concern per page, and only for the listings the plan half already
 * let through, so a page of venues without the entitlements costs nothing. There is
 * no N+1: every lookup takes the whole list of candidate ids.
 *
 * FAILS CLOSED. A failed read answers `false` / `null` for every candidate and
 * never throws: hiding a button is recoverable, advertising what a venue does not
 * offer is not. The payload carries the booleans and the sign only, never the
 * setting, the plan or anything of the owner.
 *
 * @module utils/venue-reservations-switch
 */

import { venueBirthdayBenefitModel, venueReservationSettingModel } from '@repo/db';
import type { VenueBirthdayBenefitPublic } from '@repo/schemas';
import { VenueBirthdayBenefitService } from '@repo/service-core';
import { apiLogger } from './logger';
import { hasBirthdayPlanHalf } from './public-listing-projector';

/** The shape this module reads and rewrites. */
interface SwitchItem {
    readonly id: string;
    readonly reservationsEnabled?: boolean;
    readonly reservationKinds?: readonly string[];
    readonly groupReservationsEnabled?: boolean;
}

let benefitService: VenueBirthdayBenefitService | undefined;

/** The benefit service, built on first use (building it constructs its models). */
function benefits(): VenueBirthdayBenefitService {
    benefitService ??= new VenueBirthdayBenefitService();
    return benefitService;
}

/** Ids of the venues whose owner switched reservations on; empty on any failure. */
async function readEnabledIds(venueIds: readonly string[]): Promise<ReadonlySet<string>> {
    try {
        return await venueReservationSettingModel.findEnabledVenueIds({ venueIds });
    } catch (error) {
        apiLogger.warn({ error }, 'Reservation switch lookup failed; hiding the booking button');
        return new Set();
    }
}

/** Ids of the venues that take reservations AND groups; empty on any failure. */
async function readGroupIds(venueIds: readonly string[]): Promise<ReadonlySet<string>> {
    try {
        return await venueReservationSettingModel.findGroupEnabledVenueIds({ venueIds });
    } catch (error) {
        apiLogger.warn({ error }, 'Group switch lookup failed; hiding the group option');
        return new Set();
    }
}

/** The public sign of each venue that has an active benefit; empty on any failure. */
async function readBenefitSigns(
    venueIds: readonly string[]
): Promise<ReadonlyMap<string, VenueBirthdayBenefitPublic>> {
    const signs = new Map<string, VenueBirthdayBenefitPublic>();
    try {
        const rows = await venueBirthdayBenefitModel.findActiveByVenueIds({ venueIds });
        for (const [venueId, benefit] of rows) {
            const sign = benefits().publicProjection({ benefit });
            if (sign) signs.set(venueId, sign);
        }
        return signs;
    } catch (error) {
        apiLogger.warn({ error }, 'Birthday benefit lookup failed; hiding the sign');
        return new Map();
    }
}

/**
 * Narrows `reservationsEnabled` and `groupReservationsEnabled` to the venues whose
 * owner switched them on, and fills `birthdayBenefit` for the venues whose owner's
 * plan holds it and who have an active benefit.
 *
 * @param params.items - Projected public venues, as `projectPublicListings` returned
 *   them (the benefit candidates are recognised by object identity).
 * @returns The same items with the three fields final.
 */
export async function withReservationsSwitch<T extends SwitchItem>({
    items
}: {
    readonly items: readonly T[];
}): Promise<T[]> {
    const reservationIds = items.filter((i) => i.reservationsEnabled === true).map((i) => i.id);
    const benefitIds = items.filter((i) => hasBirthdayPlanHalf({ item: i })).map((i) => i.id);
    if (reservationIds.length === 0 && benefitIds.length === 0) return [...items];

    const enabledIds =
        reservationIds.length > 0 ? await readEnabledIds(reservationIds) : new Set<string>();
    const groupCandidates = items
        .filter(
            (i) =>
                i.reservationsEnabled === true &&
                i.groupReservationsEnabled === true &&
                enabledIds.has(i.id)
        )
        .map((i) => i.id);
    const [groupIds, signs] = await Promise.all([
        groupCandidates.length > 0 ? readGroupIds(groupCandidates) : new Set<string>(),
        benefitIds.length > 0
            ? readBenefitSigns(benefitIds)
            : new Map<string, VenueBirthdayBenefitPublic>()
    ]);
    const candidates = new Set(benefitIds);

    return items.map((item) => {
        const wasEnabled = item.reservationsEnabled === true;
        const stillEnabled = wasEnabled && enabledIds.has(item.id);
        const group =
            stillEnabled && item.groupReservationsEnabled === true && groupIds.has(item.id);
        const sign = candidates.has(item.id) ? (signs.get(item.id) ?? null) : null;
        if (wasEnabled && !stillEnabled) {
            return {
                ...item,
                reservationsEnabled: false,
                reservationKinds: [],
                groupReservationsEnabled: false,
                birthdayBenefit: sign
            };
        }
        if (item.groupReservationsEnabled === true && !group) {
            return { ...item, groupReservationsEnabled: false, birthdayBenefit: sign };
        }
        return candidates.has(item.id) ? { ...item, birthdayBenefit: sign } : item;
    });
}
