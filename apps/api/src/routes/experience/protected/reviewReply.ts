/**
 * Owner reply to a experience review (HOS-2707): POST/PATCH/DELETE
 * `/api/v1/protected/experiences/:experienceId/reviews/:reviewId/reply` and the owner's
 * `GET /api/v1/protected/experiences/:experienceId/reviews/received`.
 * @see ../../listing-review-reply/protected-routes.ts
 */
import { VerticalEnum } from '@repo/schemas';
import { ExperienceReviewReplyService } from '@repo/service-core';
import { apiLogger } from '../../../utils/logger';
import { createListingReviewReplyRoutes } from '../../listing-review-reply/protected-routes';

const routes = createListingReviewReplyRoutes({
    vertical: VerticalEnum.EXPERIENCE,
    idParam: 'experienceId',
    service: new ExperienceReviewReplyService({ logger: apiLogger }),
    tag: 'Experience Reviews'
});

export const protectedCreateExperienceReviewReplyRoute = routes.create;
export const protectedEditExperienceReviewReplyRoute = routes.edit;
export const protectedDeleteExperienceReviewReplyRoute = routes.remove;
export const protectedListReceivedExperienceReviewsRoute = routes.received;
