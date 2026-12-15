/**
 * Admin moderation of owner replies to experience reviews (HOS-2707):
 * `GET /api/v1/admin/experiences/reviews/replies` and
 * `POST /api/v1/admin/experiences/reviews/replies/:id/moderate`.
 * @see ../../../listing-review-reply/admin-routes.ts
 */
import { PermissionEnum } from '@repo/schemas';
import {
    ExperienceReviewReplyAdminService,
    ExperienceReviewReplyService
} from '@repo/service-core';
import { apiLogger } from '../../../../utils/logger';
import { createListingReviewReplyAdminRoutes } from '../../../listing-review-reply/admin-routes';

const routes = createListingReviewReplyAdminRoutes({
    permission: PermissionEnum.EXPERIENCE_MODERATE_REVIEW,
    service: new ExperienceReviewReplyService({ logger: apiLogger }),
    queue: new ExperienceReviewReplyAdminService({ logger: apiLogger }),
    tag: 'Experience Reviews',
    label: 'experience'
});

export const adminListExperienceReviewRepliesRoute = routes.list;
export const adminModerateExperienceReviewReplyRoute = routes.moderate;
