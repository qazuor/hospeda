/**
 * Turns the units a guest picked into what the inquiry stores (HOS-55).
 *
 * @module services/conversation/requested-units
 */
import { AccommodationUnitGroupModel, type DrizzleClient } from '@repo/db';
import {
    type ConversationRequestedUnit,
    INQUIRY_MAX_REQUESTED_UNITS,
    mergeRequestedUnits,
    type RequestedUnitInput,
    ServiceErrorCode
} from '@repo/schemas';
import { ServiceError } from '../../types/index.js';

/**
 * Checks that every group belongs to the listing and copies its name.
 *
 * Any group that was not deleted counts, published or not and in service or not: a unit
 * that stopped being visible while the guest was writing must not lose the inquiry
 * (AC-10.4). A foreign, unknown or deleted group gets one single answer, so the error says
 * nothing about another listing. The number of people is never checked here (AC-10.6).
 *
 * A general inquiry costs no query, and neither does a listing without units.
 *
 * @param input.requestedUnits - The lines sent by the guest, already validated.
 * @param input.unitListingId - The complex or hotel, or `null` when the listing has no units.
 * @param input.tx - Optional transaction client.
 * @param input.unitGroupModel - Optional model, for tests.
 * @returns The lines to store, or `null` for a general inquiry.
 * @throws {ServiceError} UNIT_GROUP_NOT_IN_LISTING when a group is not a live one of the listing.
 *
 * @example
 * ```ts
 * const units = await resolveRequestedUnits({ requestedUnits, unitListingId: listing.id });
 * // [{ unitGroupId, name: 'Cabaña Coral', count: 2 }]
 * ```
 */
export async function resolveRequestedUnits({
    requestedUnits,
    unitListingId,
    tx,
    unitGroupModel
}: {
    readonly requestedUnits: readonly RequestedUnitInput[] | undefined;
    readonly unitListingId: string | null;
    readonly tx?: DrizzleClient;
    readonly unitGroupModel?: Pick<AccommodationUnitGroupModel, 'findByAccommodation'>;
}): Promise<ConversationRequestedUnit[] | null> {
    if (!requestedUnits || requestedUnits.length === 0) return null;

    const groups = unitListingId
        ? await (unitGroupModel ?? new AccommodationUnitGroupModel()).findByAccommodation({
              accommodationId: unitListingId,
              tx
          })
        : [];
    const names = new Map(groups.map(({ id, name }) => [id, name]));

    return mergeRequestedUnits({ requestedUnits }).map(({ unitGroupId, count }) => {
        const name = names.get(unitGroupId);
        if (name === undefined) {
            throw new ServiceError(
                ServiceErrorCode.UNIT_GROUP_NOT_IN_LISTING,
                'A requested unit group does not belong to this listing'
            );
        }
        return { unitGroupId, name, count };
    });
}

/**
 * Joins the units of several inquiries of one person, without repeating a group. The first lists
 * come first, so when there are more than an inquiry admits it is the last ones that are left out.
 *
 * @param input.lists - The units of each inquiry, as stored
 * @returns The lines to store, or `null` when there is none
 */
export function joinRequestedUnits({
    lists
}: {
    readonly lists: readonly (readonly ConversationRequestedUnit[] | null)[];
}): ConversationRequestedUnit[] | null {
    const lines = new Map<string, ConversationRequestedUnit>();
    for (const line of lists.flatMap((list) => list ?? [])) {
        const known = lines.get(line.unitGroupId);
        // The same group asked twice is one request: the greater number covers both.
        if (known) {
            lines.set(line.unitGroupId, {
                ...known,
                count: Math.max(known.count, line.count)
            });
        } else if (lines.size < INQUIRY_MAX_REQUESTED_UNITS) {
            lines.set(line.unitGroupId, line);
        }
    }
    return lines.size > 0 ? [...lines.values()] : null;
}
