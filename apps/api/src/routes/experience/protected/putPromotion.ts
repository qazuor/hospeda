/**
 * PUT /api/v1/protected/experiences/:id/promotions/:promotionId
 *
 * Edits a promotion of the experience (HOS-2705). The promotion must hang from THIS
 * experience: one of another experience, of an accommodation, or one that does not exist is a
 * 404, never a 403.
 *
 * Plan downgrades (HOS-2253 decision 6, owner decision 2026-11-18): what the owner
 * already loaded keeps running until it expires. Pausing (a body that is only
 * `{ lifecycleState }` other than ACTIVE) never needs the plan; creating, editing and
 * re-activating need `create_promotions` and, when the promotion ends up active, room
 * under `max_active_promotions`. A promotion that stays or becomes «Solo VIP» and
 * live also needs `vip_only_promotions` (HOS-2589 D-4, 403 ENTITLEMENT_REQUIRED).
 *
 * @module routes/experience/protected/putPromotion
 */
import { ownerPromotionModel } from '@repo/db';
import {
    ExperiencePromotionProtectedSchema,
    ExperiencePromotionUpdateRequestSchema,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import { ExperiencePromotionService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import { enforceVipOnlyPromotionGate } from '../../owner-promotion/vip-only-gate';
import { PROMOTIONS_SECTION_ID, promotionEditIntent, promotionEditLimit } from './promotion-access';

const experiencePromotionService = new ExperiencePromotionService({ logger: apiLogger });

/** Edits the promotion. Shared with PATCH and exported so tests can call it directly. */
export async function handleEditExperiencePromotion(
    ctx: Context,
    params: Record<string, unknown>,
    body: Record<string, unknown>
) {
    const actor = getActorFromContext(ctx);
    const experienceId = params.id as string;
    const promotionId = params.promotionId as string;
    // HOS-2589 D-4/D-8: a promotion that stays or becomes «Solo VIP» and live needs
    // `vip_only_promotions`. A promotion that is not this owner's experience's is left to
    // the service, which answers its 404 before any entitlement check.
    const existing = await ownerPromotionModel.findOneOfExperience({ promotionId, experienceId });
    const vipOnlyVerified =
        existing && existing.ownerId === actor.id
            ? await enforceVipOnlyPromotionGate({
                  userId: actor.id,
                  vertical: VerticalEnum.EXPERIENCE,
                  body,
                  existing
              })
            : false;
    const result = await experiencePromotionService.update({
        actor,
        experienceId,
        promotionId,
        // The route validated the body against `ExperiencePromotionUpdateRequestSchema`.
        request: body as never,
        vipOnlyVerified
    });
    if (result.error) throw new ServiceError(result.error.code, result.error.message);
    return result.data;
}

/** Path parameters shared by PUT, PATCH and DELETE. */
export const experiencePromotionParams = {
    id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
    promotionId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
};

/** PUT /protected/experiences/{id}/promotions/{promotionId}: edits a promotion of the experience. */
export const protectedPutExperiencePromotionRoute = createProtectedRoute({
    method: 'put',
    actAs: 'ALLOW',
    path: '/{id}/promotions/{promotionId}',
    summary: 'Edit a promotion of an experience listing',
    description:
        'Edits a promotion of the experience. Owner-only; the promotion must hang from this experience (404 otherwise). Needs create_promotions and, when the promotion ends up active, room under max_active_promotions. A body that is only a non-ACTIVE lifecycleState is a pause and needs neither.',
    requiredPermissions: [PermissionEnum.OWNER_PROMOTION_UPDATE_OWN],
    listingAccess: {
        operation: 'EDIT',
        vertical: VerticalEnum.EXPERIENCE,
        idParam: 'id',
        listingSection: ({ body }) => [
            { id: PROMOTIONS_SECTION_ID, intent: promotionEditIntent({ body }) }
        ],
        limit: ({ ctx, listingId, subjectId, body }) =>
            promotionEditLimit({
                promotionId: ctx.req.param('promotionId'),
                experienceId: listingId,
                subjectId,
                body
            })
    },
    tags: ['Experience', 'Experience Promotions'],
    protectedTag: false,
    requestParams: experiencePromotionParams,
    requestBody: ExperiencePromotionUpdateRequestSchema,
    responseSchema: ExperiencePromotionProtectedSchema,
    handler: async (ctx: Context, params: Record<string, unknown>, body: Record<string, unknown>) =>
        handleEditExperiencePromotion(ctx, params, body)
});
