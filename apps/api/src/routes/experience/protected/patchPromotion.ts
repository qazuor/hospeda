/**
 * PATCH /api/v1/protected/experiences/:id/promotions/:promotionId
 *
 * Partially edits a promotion of the experience, including the pause (`{ lifecycleState:
 * 'ARCHIVED' }`) and the re-activation (HOS-2705). Same contract, gate and errors as
 * the PUT: see {@link ./putPromotion}.
 *
 * @module routes/experience/protected/patchPromotion
 */
import {
    ExperiencePromotionProtectedSchema,
    ExperiencePromotionUpdateRequestSchema,
    PermissionEnum,
    VerticalEnum
} from '@repo/schemas';
import type { Context } from 'hono';

import { createProtectedRoute } from '../../../utils/route-factory';
import { PROMOTIONS_SECTION_ID, promotionEditIntent, promotionEditLimit } from './promotion-access';
import { experiencePromotionParams, handleEditExperiencePromotion } from './putPromotion';

/** PATCH /protected/experiences/{id}/promotions/{promotionId}: partial edit, pause and re-activate. */
export const protectedPatchExperiencePromotionRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}/promotions/{promotionId}',
    summary: 'Partially edit a promotion of an experience listing',
    description:
        'Partially edits a promotion of the experience; a body that is only a non-ACTIVE lifecycleState pauses it and needs neither create_promotions nor limit room. Re-activating, or any other change, needs create_promotions and room under max_active_promotions. Owner-only; 404 when the promotion does not hang from this experience.',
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
