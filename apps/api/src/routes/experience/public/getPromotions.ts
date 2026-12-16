/**
 * Public read of an experience's current PLUS promotions (HOS-2705). Since HOS-2589
 * (AC-10) a non-VIP reader gets at most the free quota in full, so the answer is
 * per-actor and the experience detail page reads `/public/owner-promotions/visible`.
 */
import { ownerPromotionModel } from '@repo/db';
import { ExperiencePromotionPublicListSchema, ServiceErrorCode } from '@repo/schemas';
import { ExperienceService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createPublicRoute } from '../../../utils/route-factory';
import { markPerActorResponse } from '../../owner-promotion/public/promotion-visibility';
import { keepOnlyFreelyVisible } from '../../owner-promotion/tourist-promotion-access';

const experienceService = new ExperienceService({ logger: apiLogger });

/** GET /api/v1/public/experiences/{experienceId}/promotions. */
export const publicGetExperiencePromotionsRoute = createPublicRoute({
    method: 'get',
    path: '/{experienceId}/promotions',
    summary: 'List active public promotions for an experience',
    description:
        'Returns current PLUS promotions for a published experience without session-specific data.',
    tags: ['Experience', 'Experience promotions'],
    requestParams: {
        experienceId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    responseSchema: ExperiencePromotionPublicListSchema,
    handler: async (ctx: Context, params: Record<string, unknown>) => {
        const actor = getActorFromContext(ctx);
        markPerActorResponse({ ctx });
        const experienceResult = await experienceService.getById(
            actor,
            params.experienceId as string
        );
        if (experienceResult.error)
            throw new ServiceError(experienceResult.error.code, experienceResult.error.message);
        if (experienceResult.data?.publicationStatus !== 'PUBLISHED') {
            throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Experience not found');
        }
        // HOS-2589 AC-10: a non-VIP reader gets only what the free policy shows in full.
        const items = await keepOnlyFreelyVisible({
            actor,
            items: await ownerPromotionModel.findActiveForExperience({
                experienceId: params.experienceId as string
            })
        });
        return {
            items: items.map(
                ({
                    id,
                    title,
                    description,
                    discountType,
                    discountValue,
                    validFrom,
                    validUntil
                }) => ({
                    id,
                    title,
                    description,
                    discountType,
                    discountValue,
                    validFrom,
                    validUntil
                })
            )
        };
    },
    options: { customRateLimit: { requests: 200, windowMs: 60000 } }
});
