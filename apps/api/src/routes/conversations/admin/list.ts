/**
 * GET /api/v1/admin/conversations
 *
 * Returns a paginated list of conversations for admin actors.
 * `listForOwner` applies the all/own scope before the route enriches the page.
 */

import { MessageModel, readConversationListingNames, UserModel } from '@repo/db';
import {
    AdminConversationListItemSchema,
    ConversationAdminSearchSchema,
    conversationListingRef,
    PermissionEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { ConversationService } from '@repo/service-core';
import { getActorFromContext } from '../../../utils/actor';
import { createRouter } from '../../../utils/create-app';
import { env } from '../../../utils/env';
import { apiLogger } from '../../../utils/logger';
import { calculatePagination } from '../../../utils/pagination';
import {
    createErrorResponse,
    createPaginatedResponse,
    handleRouteError
} from '../../../utils/response-helpers';

const messageModel = new MessageModel();
const userModel = new UserModel();

const router = createRouter();

/**
 * GET /
 * Returns a paginated admin list of conversations.
 * Requires CONVERSATION_VIEW_OWN or CONVERSATION_VIEW_ALL.
 */
router.get('/', async (c) => {
    try {
        const actor = getActorFromContext(c);

        // Permission gate: require at least VIEW_OWN
        const hasViewOwn = actor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_OWN);
        const hasViewAll = actor.permissions.includes(PermissionEnum.CONVERSATION_VIEW_ALL);

        if (!hasViewOwn && !hasViewAll) {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.FORBIDDEN,
                    message: 'Permission denied: conversation view permission required'
                },
                c,
                403
            );
        }

        const rawQuery = Object.fromEntries(new URL(c.req.url).searchParams.entries());
        const parseResult = ConversationAdminSearchSchema.safeParse(rawQuery);

        if (!parseResult.success) {
            return createErrorResponse(
                {
                    code: ServiceErrorCode.VALIDATION_ERROR,
                    message: 'Invalid query parameters',
                    details: parseResult.error.issues.map((issue) => ({
                        field: issue.path.join('.'),
                        message: issue.message
                    }))
                },
                c,
                400
            );
        }

        const query = parseResult.data;

        const conversationSvc = new ConversationService(
            { logger: apiLogger },
            {
                authSecret: env.HOSPEDA_BETTER_AUTH_SECRET,
                siteUrl: env.HOSPEDA_SITE_URL
            }
        );

        const result = await conversationSvc.listForOwner(actor, {
            userId: actor.id,
            accommodationIds: [],
            listingScope: hasViewAll ? 'all' : 'own',
            page: query.page,
            pageSize: query.pageSize,
            status: query.conversationStatus,
            search: query.guestEmail ?? query.search,
            guestUserId: query.guestUserId,
            // Guest email search needs the scope that sees every conversation.
            // A VIEW_OWN actor on this route is host-inbox-shaped: it only
            // resolves its own accommodations, so letting it look guests up by
            // email would expose guest identities through the search box
            // without any panel-side gate (HOS-3951 round 3, I1; the panel
            // access control itself is HOS-4499). The host inbox route below
            // omits the flag entirely.
            searchGuestEmails: hasViewAll
        });

        if (result.error) {
            return createErrorResponse(
                {
                    code: result.error.code,
                    message: result.error.message
                },
                c,
                400
            );
        }

        const pagination = calculatePagination({
            page: result.data.page,
            pageSize: result.data.pageSize,
            total: result.data.total
        });

        // TYPE-WORKAROUND: listForOwner returns a generic item type that doesn't
        // surface accommodationId/userId/anonymousName at the TS level; the runtime
        // shape always carries these columns. Widening through unknown so we can
        // access them without losing other keys during enrichment.
        const itemsRaw = (result.data.items ?? []) as unknown as Array<{
            id: string;
            accommodationId: string | null;
            venueId?: string | null;
            experienceId?: string | null;
            userId: string | null;
            anonymousName: string | null;
            anonymousEmail: string | null;
            [k: string]: unknown;
        }>;

        // Batch-resolve registered user display names and emails (single findByIds call).
        const registeredUserIds = [
            ...new Set(itemsRaw.map((item) => item.userId).filter((id): id is string => !!id))
        ];
        const usersById = new Map<string, { name: string | null; email: string | null }>();
        if (registeredUserIds.length > 0) {
            const userRows = await userModel.findByIds(registeredUserIds);
            for (const u of userRows) {
                const userRow = u as {
                    id: string;
                    displayName?: string | null;
                    firstName?: string | null;
                    lastName?: string | null;
                    email?: string | null;
                };
                const name =
                    userRow.displayName?.trim() ||
                    [userRow.firstName, userRow.lastName].filter(Boolean).join(' ').trim() ||
                    null;
                usersById.set(userRow.id, { name: name || null, email: userRow.email ?? null });
            }
        }

        // Batch-fetch unread counts per conversation for the owner side (single round-trip).
        const conversationIds = itemsRaw.map((item) => item.id);
        const unreadMap =
            conversationIds.length > 0
                ? await messageModel.countUnreadForOwnerByConversation(conversationIds)
                : new Map<string, number>();

        // Read names only for the scoped page, at most once per listing table.
        const names = await readConversationListingNames({ items: itemsRaw });
        const items = itemsRaw.map((item) => {
            const ref = conversationListingRef(item);
            const userRecord = item.userId ? (usersById.get(item.userId) ?? null) : null;
            return {
                ...item,
                guest: {
                    anonName: item.anonymousName ?? null,
                    name: userRecord?.name ?? null,
                    email: item.anonymousEmail ?? userRecord?.email ?? null
                },
                accommodation: ref
                    ? {
                          id: ref.id,
                          vertical: ref.vertical,
                          name: names.get(`${ref.vertical}:${ref.id}`)?.name ?? null
                      }
                    : null,
                unreadCountByOwner: unreadMap.get(item.id) ?? 0
            };
        });

        return createPaginatedResponse(
            items as unknown[],
            pagination,
            c,
            200,
            AdminConversationListItemSchema
        );
    } catch (error) {
        return handleRouteError(error, c);
    }
});

export { router as listAdminConversationsRoute };
