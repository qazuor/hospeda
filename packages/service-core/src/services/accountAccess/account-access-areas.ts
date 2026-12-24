/**
 * Turns the routes a stay wrote to into the parts of the account its owner recognises
 * (HOS-354 §6.6). The owner reads "Fotos" or "Reseñas", never a route.
 *
 * @module services/accountAccess/account-access-areas
 */

import type { AccountAccessArea } from '@repo/schemas';

/** First match wins: the narrow parts of a listing go before the listing itself. */
const AREA_BY_ROUTE: readonly (readonly [RegExp, AccountAccessArea])[] = [
    [/review/i, 'REVIEWS'],
    [/\/conversations/, 'MESSAGES'],
    [/reservation|guest-list|occupancy|calendar/i, 'RESERVATIONS'],
    [/promotion|birthday-benefit/i, 'PROMOTIONS'],
    [/media|photo|video/i, 'PHOTOS'],
    [/\/(accommodations|venues|experiences|host-trades|partners?)(\/|$)/, 'LISTINGS'],
    [/\/(posts|events|event-locations|event-organizers)(\/|$)/, 'CONTENT'],
    [/\/(users|profile)(\/|$)/, 'PROFILE']
];

/**
 * The part of the account a write belongs to.
 *
 * @param input.message - `METHOD route`, as the write register stores it.
 */
export const areaOfWrite = ({ message }: { readonly message: string }): AccountAccessArea =>
    AREA_BY_ROUTE.find(([pattern]) => pattern.test(message))?.[1] ?? 'OTHER';

/**
 * Groups writes by stay.
 *
 * @param input.writes - Distinct writes of several stays.
 * @returns The distinct parts each stay changed, by stay id.
 */
export const areasByStay = ({
    writes
}: {
    readonly writes: readonly {
        readonly accessSessionId: string | null;
        readonly message: string;
    }[];
}): ReadonlyMap<string, readonly AccountAccessArea[]> => {
    const byStay = new Map<string, Set<AccountAccessArea>>();
    for (const { accessSessionId, message } of writes) {
        if (!accessSessionId) continue;
        const areas = byStay.get(accessSessionId) ?? new Set<AccountAccessArea>();
        areas.add(areaOfWrite({ message }));
        byStay.set(accessSessionId, areas);
    }
    return new Map([...byStay].map(([id, areas]) => [id, [...areas].sort()]));
};
