/**
 * POST /api/v1/protected/accommodations/:id/units/visibility (HOS-55)
 *
 * Publishes and hides several units of an owned complex or hotel in one request. It is an EDIT of
 * the listing; the cap of the family is checked inside the publication lock.
 *
 * @module routes/accommodation/protected/units/visibility
 */
import {
    AccommodationIdSchema,
    type OwnerUnitVisibility,
    OwnerUnitVisibilitySchema,
    type UnitVisibilityHttpBody,
    UnitVisibilityHttpBodySchema,
    VerticalEnum
} from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { changeUnitVisibility } from '../../../../services/listing-publication/unit-visibility.service';
import { getActorFromContext } from '../../../../utils/actor';
import { createProtectedRoute } from '../../../../utils/route-factory';
import { readOwnerUnits } from './getUnits';
import { type RunContentCall, runDirectly, unitReadService } from './unit-routes.shared';

/**
 * Publishes and hides units, and reads how the listing is left.
 *
 * @param input.actor - Who changes them
 * @param input.accommodationId - The complex or hotel
 * @param input.publish - Ids to publish
 * @param input.hide - Ids to send back to draft
 * @param input.runContentCall - How the write runs; as is by default
 * @returns The groups and the usage, as `GET /units`
 * @throws {ServiceError} The refusal of the change. Nothing was written
 */
export async function changeOwnerUnitVisibility({
    actor,
    accommodationId,
    publish,
    hide,
    runContentCall = runDirectly
}: {
    readonly actor: Actor;
    readonly accommodationId: string;
    readonly publish: readonly string[];
    readonly hide: readonly string[];
    readonly runContentCall?: RunContentCall;
}): Promise<OwnerUnitVisibility> {
    await runContentCall(() =>
        changeUnitVisibility({ actor, accommodationId, publish, hide, unitReadService })
    );
    const { groups, usage } = await readOwnerUnits({ actor, accommodationId });
    return { groups, usage };
}

/** Publishes and hides units of an owned complex or hotel. */
export const protectedUnitVisibilityRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/units/visibility',
    listingAccess: { vertical: VerticalEnum.ACCOMMODATION, operation: 'EDIT', idParam: 'id' },
    summary: 'Publish and hide units of an own complex or hotel',
    description:
        'Applies the whole request or nothing, and checks the final result, so one unit can take ' +
        'the place of another with the plan full. Publishing needs a published listing (409 ' +
        'LISTING_NOT_PUBLISHED), complete units (422 UNIT_INCOMPLETE) and room in the plan (403 ' +
        'LIMIT_REACHED). A published listing keeps a unit in service (409 LAST_OPERATIVE_UNIT). ' +
        'An unknown unit answers 404. Answers the groups and the usage, as GET /units.',
    tags: ['Accommodations'],
    requestParams: { id: AccommodationIdSchema },
    requestBody: UnitVisibilityHttpBodySchema,
    responseSchema: OwnerUnitVisibilitySchema,
    successStatusCode: 200,
    handler: async (ctx, params, body) =>
        changeOwnerUnitVisibility({
            ...(body as UnitVisibilityHttpBody),
            actor: getActorFromContext(ctx),
            accommodationId: params.id as string
        })
});
