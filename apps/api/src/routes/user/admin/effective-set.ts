import { UserModel } from '@repo/db';
import {
    AdminEffectiveSetQuerySchema,
    AdminEffectiveSetResponseSchema,
    PermissionEnum,
    ServiceErrorCode,
    UserIdSchema,
    VerticalEnum
} from '@repo/schemas';
import { entityNotFoundError, hasPermission, ServiceError } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { toEffectiveSetView } from '../../../utils/listing-access/effective-set-view';
import { getListingAccessPorts } from '../../../utils/listing-access/ports';
import { createAdminRoute } from '../../../utils/route-factory';

const userModel = new UserModel();

/**
 * HOS-1638 AC:B13a:23 Coord-7: read V3's effective set for one admin subject.
 *
 * It carries no amounts. Whoever edits the listings of others reads it too (HOS-4498),
 * because the accommodation form opens the rich description, the video and the AI text
 * from it; they get the accommodation vertical only, and not whether the owner has a live
 * subscription, which stays behind `BILLING_SUBSCRIPTION_INSPECT`.
 */
export const adminGetUserEffectiveSetRoute = createAdminRoute({
    method: 'get',
    path: '/{id}/effective-set',
    summary: 'Get user effective set (admin)',
    description:
        'Reads V3 effective entitlements and limits for one user and vertical. Requires ' +
        'BILLING_SUBSCRIPTION_INSPECT or ACCOMMODATION_UPDATE_ANY; with only the latter it ' +
        'answers the accommodation vertical (403 for another) without hasLiveNonTrialTitle.',
    tags: ['Users'],
    anyOfPermissions: [
        [PermissionEnum.BILLING_SUBSCRIPTION_INSPECT, PermissionEnum.ACCOMMODATION_UPDATE_ANY]
    ],
    requestParams: { id: UserIdSchema },
    requestQuery: AdminEffectiveSetQuerySchema.shape,
    responseSchema: AdminEffectiveSetResponseSchema,
    handler: async (ctx, params, _body, query) => {
        const userId = params.id as string;
        const vertical = query?.vertical as VerticalEnum;
        const canInspect = hasPermission(
            getActorFromContext(ctx),
            PermissionEnum.BILLING_SUBSCRIPTION_INSPECT
        );
        if (!canInspect && vertical !== VerticalEnum.ACCOMMODATION) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'FORBIDDEN: Requires BILLING_SUBSCRIPTION_INSPECT for this vertical'
            );
        }
        if (!(await userModel.findById(userId))) {
            throw entityNotFoundError({ entityName: 'User' });
        }
        const effective = await getListingAccessPorts().effectiveSet({ userId, vertical });
        const { hasLiveNonTrialTitle, ...capabilities } = toEffectiveSetView({
            effective,
            userId,
            vertical
        });
        return canInspect ? { ...capabilities, hasLiveNonTrialTitle } : capabilities;
    }
});
