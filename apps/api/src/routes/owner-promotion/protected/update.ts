/**
 * Protected update owner promotion endpoint
 * Requires authentication
 */

import {
    OwnerPromotionIdSchema,
    OwnerPromotionProtectedSchema,
    OwnerPromotionUpdateInputSchema,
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
import { assertAccommodationPromotion } from './accommodation-door';
import { activationLimit } from './activation-limit';

const ownerPromotionService = new OwnerPromotionService({ logger: apiLogger });

/**
 * PUT /api/v1/protected/owner-promotions/:id
 * Update owner promotion - Protected endpoint
 */
export const protectedUpdateOwnerPromotionRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}',
    summary: 'Update owner promotion',
    description:
        'Updates an existing owner promotion. Requires OWNER_PROMOTION_UPDATE_OWN permission.',
    tags: ['Owner Promotions'],
    // Hosts hold the `_OWN` variant (mirrors get/list which use VIEW_OWN). The
    // generic OWNER_PROMOTION_UPDATE permission is not granted to any host role,
    // so requiring it here 403'd every owner edit. Ownership is enforced in the
    // service via checkCanUpdate (which also accepts UPDATE_ANY for admins).
    requiredPermissions: [PermissionEnum.OWNER_PROMOTION_UPDATE_OWN],
    requestParams: { id: OwnerPromotionIdSchema },
    requestBody: OwnerPromotionUpdateInputSchema,
    responseSchema: OwnerPromotionProtectedSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const id = params.id as string;
        const existing = await ownerPromotionService.getById(actor, id);
        if (existing.error) {
            throw new ServiceError(existing.error.code, existing.error.message);
        }
        // HOS-2270: a venue promotion is not reachable through the accommodation door.
        assertAccommodationPromotion(existing.data);
        await enforceUserGate({
            userId: actor.id,
            vertical: VerticalEnum.ACCOMMODATION,
            keys: ['create_promotions'],
            limit: activationLimit({
                service: ownerPromotionService,
                actor,
                existing: existing.data,
                body
            })
        });
        // HOS-2589 D-4/D-8: a promotion that stays or becomes «Solo VIP» and live
        // needs the OWNER's `vip_only_promotions` (a pause never does).
        const vipOnlyVerified = await enforceVipOnlyPromotionGate({
            userId: existing.data?.ownerId ?? actor.id,
            vertical: VerticalEnum.ACCOMMODATION,
            body,
            existing: existing.data ?? undefined
        });
        // Strip ownerId from the update body so a client cannot reassign ownership.
        // The service layer does not guard against this field, so we drop it at the
        // route boundary before it reaches the service.
        const { ownerId: _drop, ...safeBody } = body as Record<string, unknown> & {
            ownerId?: unknown;
        };
        const result = await ownerPromotionService.update(actor, id, safeBody as never, {
            hookState: { vipOnlyVerified }
        });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    },
    options: {}
});
