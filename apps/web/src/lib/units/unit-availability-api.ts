/**
 * @file unit-availability-api.ts
 * @description Reads how many units of each group are free for a stay (HOS-55), apart from the
 * page because the page is cached and this never is.
 */

import { z } from 'zod';
import { apiClient } from '../api/client';
import type { UnitStay } from './search-carryover';

const answerSchema = z.object({
    groups: z.array(z.object({ id: z.string(), freeCount: z.number().int().min(0) }))
});

/** Units free every night of a stay, by group id. A group that is not there has none. */
export type FreeUnitCounts = ReadonlyMap<string, number>;

/**
 * Asks for the free units of a complex or hotel.
 *
 * @param input.accommodationId - The listing.
 * @param input.stay - The stay. The night of `checkOut` does not count.
 * @returns The counts, or `null` when they could not be read: never an empty answer.
 */
export async function readFreeUnitCounts({
    accommodationId,
    stay: { checkIn, checkOut }
}: {
    readonly accommodationId: string;
    readonly stay: UnitStay;
}): Promise<FreeUnitCounts | null> {
    const result = await apiClient.get<unknown>({
        path: `/api/v1/public/accommodations/${encodeURIComponent(accommodationId)}/unit-availability`,
        params: { checkIn, checkOut }
    });
    const answer = answerSchema.safeParse(result.ok ? result.data : undefined).data;
    return answer ? new Map(answer.groups.map(({ id, freeCount }) => [id, freeCount])) : null;
}
