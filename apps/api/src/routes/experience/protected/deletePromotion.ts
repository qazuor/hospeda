/**
 * DELETE /api/v1/protected/experiences/:id/promotions/:promotionId
 *
 * Soft-deletes a promotion of the experience (HOS-2705). Always allowed to the owner, even
 * after a plan downgrade: it is the `delete` intent of the `promotions` section, which
 * the pipeline lets through without the entitlement, and it requests no limit.
 *
 * @module routes/experience/protected/deletePromotion
 */
import { PermissionEnum, SuccessSchema, VerticalEnum } from '@repo/schemas';
import { ExperiencePromotionService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';

import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import { PROMOTIONS_SECTION_ID } from './promotion-access';
import { experiencePromotionParams } from './putPromotion';

const experiencePromotionService = new ExperiencePromotionService({ logger: apiLogger });

/** Deletes the promotion. Exported standalone so the route test can call it directly. */
export async function handleDeleteExperiencePromotion(
    ctx: Context,
    params: Record<string, unknown>
) {
    const result = await experiencePromotionService.softDelete({
        actor: getActorFromContext(ctx),
        experienceId: params.id as string,
        promotionId: params.promotionId as string
    });
    if (result.error) throw new ServiceError(result.error.code, result.error.message);
    return { success: true };
}

/** DELETE /protected/experiences/{id}/promotions/{promotionId}: soft-deletes a promotion; always allowed to the owner. */
export const protectedDeleteExperiencePromotionRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{id}/promotions/{promotionId}',
    summary: 'Delete a promotion of an experience listing',
    description:
        'Soft-deletes a promotion of the experience. Owner-only; 404 when the promotion does not hang from this experience. Not gated on create_promotions: putting away what the owner loaded is never a paid capability.',
    requiredPermissions: [PermissionEnum.OWNER_PROMOTION_SOFT_DELETE_OWN],
    listingAccess: {
        operation: 'EDIT',
        vertical: VerticalEnum.EXPERIENCE,
        idParam: 'id',
        listingSection: { id: PROMOTIONS_SECTION_ID, intent: 'delete' }
    },
    tags: ['Experience', 'Experience Promotions'],
    protectedTag: false,
    requestParams: experiencePromotionParams,
    responseSchema: SuccessSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleDeleteExperiencePromotion(ctx, params)
});
