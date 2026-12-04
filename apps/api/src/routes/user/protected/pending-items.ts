import {
    PendingItemsResponseSchema,
    PermissionEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import {
    AccommodationReviewReplyService,
    ConversationService,
    createPendingSources,
    createSystemActor,
    HostTradeUsageService,
    PendingItemsService,
    ServiceError
} from '@repo/service-core';
import { getActorFromContext, isGuestActor } from '../../../utils/actor';
import { env } from '../../../utils/env';
import { readEffectiveKeys } from '../../../utils/listing-access/user-gate';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';
import { listOwnerInboxAccommodationIds } from '../../conversations/protected/owner/owner-inbox-accommodation-ids';

/**
 * System actor the conversation unread counts run as. Same grants as the two
 * existing count routes; every query is scoped to the caller's own id.
 */
const CONVERSATION_COUNT_ACTOR = createSystemActor({
    jobId: 'user.protected.pending-items',
    permissions: [PermissionEnum.CONVERSATION_VIEW_OWN, PermissionEnum.CONVERSATION_VIEW_ANY]
});

let cachedService: PendingItemsService | undefined;

/**
 * Builds (once) the pending-items service with its sources wired to the real
 * services. Lazy so that importing the route reads no environment variable.
 */
function getPendingItemsService(): PendingItemsService {
    if (cachedService) return cachedService;
    const conversations = new ConversationService(
        { logger: apiLogger },
        { authSecret: env.HOSPEDA_BETTER_AUTH_SECRET, siteUrl: env.HOSPEDA_SITE_URL }
    );
    const usages = new HostTradeUsageService({ logger: apiLogger });
    const reviews = new AccommodationReviewReplyService({ logger: apiLogger });
    cachedService = new PendingItemsService({
        sources: createPendingSources({
            conversations: {
                getUnreadCount: (input) =>
                    conversations.getUnreadCount(CONVERSATION_COUNT_ACTOR, input)
            },
            accommodations: {
                findInboxAccommodationIds: (ownerId) => listOwnerInboxAccommodationIds(ownerId)
            },
            benefitUsages: { countPendingForHost: (actor) => usages.countPendingForHost(actor) },
            reviews: { countUnansweredReceived: (input) => reviews.countUnansweredReceived(input) },
            // A failed effective-set read grants nothing (readEffectiveKeys swallows it).
            canRespondToReviews: async ({ userId }) =>
                (
                    await readEffectiveKeys({
                        userId,
                        vertical: VerticalEnum.ACCOMMODATION,
                        keys: ['respond_reviews']
                    })
                ).respond_reviews === true
        }),
        logger: apiLogger
    });
    return cachedService;
}

/**
 * GET /api/v1/protected/users/me/pending
 *
 * Everything waiting on the signed-in user (unread messages, benefit usages to
 * confirm, reviews to answer), in one call (HOS-2756). It feeds the mobile
 * Menú counter and the Inicio "Para atender" block.
 *
 * Declares no `PermissionEnum`: it reads only the caller's own data and each
 * source decides by itself whether it applies. A source that fails or times out
 * is logged and skipped (`partial: true`); the route never answers 5xx for it.
 */
export const protectedGetMyPendingItemsRoute = createProtectedRoute({
    method: 'get',
    path: '/me/pending',
    summary: 'Get own pending items',
    description:
        'Counts the things waiting on the authenticated user, grouped by kind and ordered by severity. Zero counts are omitted; partial is true when a source failed.',
    tags: ['Users'],
    emailUnverifiedOperation: 'READ_OWN',
    responseSchema: PendingItemsResponseSchema,
    handler: async (ctx) => {
        const actor = getActorFromContext(ctx);
        if (isGuestActor(actor)) {
            throw new ServiceError(ServiceErrorCode.UNAUTHORIZED, 'Authentication required');
        }
        // Per-actor body: a cached counter is a wrong counter, so never store it.
        ctx.header('Cache-Control', 'private, no-store');
        return getPendingItemsService().listForActor({ actor });
    }
});
