/**
 * Protected create owner promotion endpoint
 * Requires authentication
 */

import {
    LifecycleStatusEnum,
    OwnerPromotionCreateRequestSchema,
    OwnerPromotionProtectedSchema,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import { OwnerPromotionService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

import { getActorFromContext } from '../../../utils/actor';
import { enforceUserGate } from '../../../utils/listing-access/user-gate';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import { enforceVipOnlyPromotionGate } from '../vip-only-gate';

const ownerPromotionService = new OwnerPromotionService({ logger: apiLogger });

/**
 * POST /api/v1/protected/owner-promotions
 * Create owner promotion - Protected endpoint
 */
export const protectedCreateOwnerPromotionRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/',
    summary: 'Create owner promotion',
    description: 'Creates a new owner promotion. Requires OWNER_PROMOTION_CREATE permission.',
    tags: ['Owner Promotions'],
    requiredPermissions: [PermissionEnum.OWNER_PROMOTION_CREATE],
    requestBody: OwnerPromotionCreateRequestSchema,
    responseSchema: OwnerPromotionProtectedSchema,
    handler: async (
        ctx: Context,
        _params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        await enforceUserGate({
            userId: actor.id,
            vertical: VerticalEnum.ACCOMMODATION,
            keys: ['create_promotions'],
            limit: async () => {
                const countResult = await ownerPromotionService.count(actor, {
                    lifecycleState: LifecycleStatusEnum.ACTIVE,
                    ownerId: actor.id
                } as never);
                if (countResult.error) {
                    throw new ServiceError(countResult.error.code, countResult.error.message);
                }
                return {
                    key: 'max_active_promotions',
                    requested: (countResult.data?.count ?? 0) + 1
                };
            }
        });
        // HOS-2589 D-4: «Solo VIP» needs `vip_only_promotions` in the owner's vertical.
        await enforceVipOnlyPromotionGate({
            userId: actor.id,
            vertical: VerticalEnum.ACCOMMODATION,
            body
        });
        // Inject ownerId from the authenticated session actor so the client
        // cannot supply or forge it. The body is validated against
        // OwnerPromotionCreateRequestSchema which omits ownerId entirely.
        const result = await ownerPromotionService.create(actor, {
            ...body,
            ownerId: actor.id
        } as never);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
