/**
 * Shared helpers for the admin comment read routes (SPEC-165).
 */

import { type EntityRef, PermissionEnum } from '@repo/schemas';
import { resolveEntityRefs } from '@repo/service-core';

/** Row shape returned by admin reads (author relation loaded for `authorName`). */
export type AdminCommentRow = Record<string, unknown> & {
    entityType: string;
    entityId: string;
    author?: { displayName?: string | null } | null;
};

/** Name the authors and batch-resolve the posts and events staff may read. */
export async function nameAdminComments({
    comments,
    permissions
}: {
    readonly comments: readonly AdminCommentRow[];
    readonly permissions: readonly PermissionEnum[];
}) {
    const requests = comments.map(({ entityType, entityId }) => {
        if (entityType === 'POST')
            return {
                type: 'post' as const,
                id: entityId,
                allowed: permissions.includes(PermissionEnum.POST_VIEW_ALL)
            };
        if (entityType === 'EVENT')
            return {
                type: 'event' as const,
                id: entityId,
                allowed: permissions.includes(PermissionEnum.EVENT_VIEW_ALL)
            };
        return null;
    });
    const { refFor } = await resolveEntityRefs({
        refs: requests.flatMap((request) =>
            request?.allowed ? [{ type: request.type, id: request.id }] : []
        )
    });
    return comments.map((comment, index) => {
        const request = requests[index];
        const target: EntityRef | undefined = request
            ? request.allowed
                ? refFor(request)
                : {
                      type: request.type,
                      id: request.id,
                      status: 'forbidden',
                      name: null,
                      context: []
                  }
            : undefined;
        return {
            ...comment,
            authorName: comment.author?.displayName ?? '[Usuario eliminado]',
            target
        };
    });
}
