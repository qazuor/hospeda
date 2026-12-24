/**
 * Owner reply to a experience review (HOS-2707): POST/PATCH/DELETE
 * `/api/v1/protected/experiences/:experienceId/reviews/:reviewId/reply` and the owner's
 * `GET /api/v1/protected/experiences/:experienceId/reviews/received`.
 *
 * Writing needs `EDIT` (a lapsed coverage stops it at step 5) plus the
 * `respond_reviews` entitlement, which the handlers check AFTER the review's
 * existence and ownership (404 before the 403 gate, `error-contract.md`).
 * Deleting and reading need no plan (`READ_OWN`). The service re-derives ownership and answers 404 for anything
 * that is not the caller's. The handlers are shared with the other vertical:
 * see `listing-review-reply/protected-routes.ts`.
 */
import {
    ListingReceivedReviewsQuerySchema,
    ListingReviewReplyBodySchema,
    ListingReviewReplyOwnerSchema,
    VerticalEnum
} from '@repo/schemas';
import { ExperienceReviewReplyService } from '@repo/service-core';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import {
    createListingReplyHandlers,
    DeletedReplySchema,
    RECEIVED_LIST_RATE_LIMIT,
    ReceivedReviewsResponseSchema,
    receivedRequestParams,
    replyRequestParams,
    replyWriteRateLimit
} from '../../listing-review-reply/protected-routes';

const handlers = createListingReplyHandlers({
    vertical: VerticalEnum.EXPERIENCE,
    idParam: 'experienceId',
    service: new ExperienceReviewReplyService({ logger: apiLogger })
});

const requestParams = replyRequestParams('experienceId');
const replyPath = '/{experienceId}/reviews/{reviewId}/reply';

/** POST: write the reply. */
export const protectedCreateExperienceReviewReplyRoute = createProtectedRoute({
    method: 'post',
    actAs: 'CONFIRM',
    path: replyPath,
    summary: 'Reply to a review of an own experience',
    description:
        'Publishes the owner reply at once; the automatic content filter may hold it as PENDING. One live reply per review. Requires the respond_reviews entitlement.',
    tags: ['Experience Reviews'],
    protectedTag: false,
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'EDIT',
        idParam: 'experienceId'
    },
    requestParams,
    requestBody: ListingReviewReplyBodySchema,
    responseSchema: ListingReviewReplyOwnerSchema,
    handler: handlers.create,
    options: { middlewares: [replyWriteRateLimit] }
});

/** PATCH: edit the live reply. */
export const protectedEditExperienceReviewReplyRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'CONFIRM',
    path: replyPath,
    summary: 'Edit the reply to a review of an own experience',
    description:
        'Rewrites the live reply, marks it as edited and passes it through the content filter again. Requires the respond_reviews entitlement.',
    tags: ['Experience Reviews'],
    protectedTag: false,
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'EDIT',
        idParam: 'experienceId'
    },
    requestParams,
    requestBody: ListingReviewReplyBodySchema,
    responseSchema: ListingReviewReplyOwnerSchema,
    handler: handlers.edit,
    options: { middlewares: [replyWriteRateLimit] }
});

/** DELETE: soft-delete the live reply. Needs no plan: a downgraded owner can still take it down. */
export const protectedDeleteExperienceReviewReplyRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'CONFIRM',
    path: replyPath,
    summary: 'Delete the reply to a review of an own experience',
    description:
        'Soft-deletes the live reply. The owner can answer the review again afterwards. Needs no plan entitlement.',
    tags: ['Experience Reviews'],
    protectedTag: false,
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'READ_OWN',
        idParam: 'experienceId'
    },
    requestParams,
    responseSchema: DeletedReplySchema,
    handler: handlers.remove,
    options: { middlewares: [replyWriteRateLimit] }
});

/** GET: the reviews received on one own experience, each with its live reply in any moderation state. */
export const protectedListReceivedExperienceReviewsRoute = createProtectedRoute({
    method: 'get',
    emailUnverifiedOperation: 'READ_OWN',
    path: '/{experienceId}/reviews/received',
    summary: 'List the reviews received on an own experience',
    description:
        'Paginated publicly visible reviews of one listing the caller owns, each with its live reply in any moderation state. Filter with unanswered=true. Needs no plan entitlement: canRespond tells whether the plan sells respond_reviews.',
    tags: ['Experience Reviews'],
    protectedTag: false,
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'READ_OWN',
        idParam: 'experienceId'
    },
    requestParams: receivedRequestParams('experienceId'),
    requestQuery: ListingReceivedReviewsQuerySchema.shape,
    responseSchema: ReceivedReviewsResponseSchema,
    handler: handlers.received,
    options: { customRateLimit: RECEIVED_LIST_RATE_LIMIT }
});
