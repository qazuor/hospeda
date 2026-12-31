/**
 * GET /api/v1/protected/accommodations/:id/units (HOS-55)
 *
 * The groups and units of an owned complex or hotel, and how much of the plan they use. READ_OWN,
 * so an owner without a plan reads them too; another owner's listing is a 404.
 */
import {
    AccommodationIdSchema,
    isUnlimitedLimit,
    type OwnerUnits,
    OwnerUnitsSchema,
    VerticalEnum
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { UNIT_LIMIT_KEY_BY_FAMILY } from '../../../../../../../packages/verticals/src/publication/publication-types';
import { getActorFromContext } from '../../../../utils/actor';
import { readEffectiveLimit } from '../../../../utils/listing-access/user-gate';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { toOwnerListedUnitGroup, unitReadService, unitResult } from './unit-routes.shared';

/**
 * Reads what the owner is told about the units of a complex or hotel.
 *
 * @param input.actor - Who asks
 * @param input.accommodationId - The complex or hotel
 * @throws {ServiceError} The refusal of the read
 */
export async function readOwnerUnits(input: {
    readonly actor: Actor;
    readonly accommodationId: string;
}): Promise<OwnerUnits> {
    const { ownerId, family, unitNoun, plannedUnitCount, groups, publishedUnits } = unitResult(
        await unitReadService.list(input)
    );
    const limitKey = UNIT_LIMIT_KEY_BY_FAMILY[family];
    // The cap is the owner's, whoever reads.
    const max = await readEffectiveLimit({
        userId: ownerId,
        vertical: VerticalEnum.ACCOMMODATION,
        key: limitKey
    });
    return {
        unitNoun,
        plannedUnitCount,
        groups: groups.map(toOwnerListedUnitGroup),
        usage: {
            limitKey,
            published: publishedUnits,
            max: isUnlimitedLimit({ value: max }) ? null : max
        }
    };
}

/** Reads the units of an owned complex or hotel. */
export const protectedGetUnitsRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{id}/units',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'READ_OWN', idParam: 'id' },
    summary: 'List the units of an own complex or hotel',
    description:
        'Returns the word the owner uses for the units, the unit groups in order with their units, ' +
        'amenities, price in pesos, cover and what each one still needs, and how many units the owner publishes against the maximum ' +
        'of the plan (null when it has none). A common listing answers 422 FAMILY_HAS_NO_UNITS.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    responseSchema: OwnerUnitsSchema,
    handler: async (ctx, params) =>
        readOwnerUnits({ actor: getActorFromContext(ctx), accommodationId: params.id as string })
});
