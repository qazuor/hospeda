import type { Post } from '@repo/schemas';
import {
    ModerationStatusEnum,
    PermissionEnum,
    ServiceErrorCode,
    VisibilityEnum
} from '@repo/schemas';
import { type Actor, ServiceError } from '../../types';
import { hasPermission } from '../../utils/permission';
import { isAuthorEditLockedByModeration } from '../moderation/author-edit-lock';
import { isContentStateApproved } from '../moderation/public-read-floor';

/**
 * Checks if the actor has a specific permission.
 * @param actor - The actor to check.
 * @param permission - The required permission.
 * @throws ServiceError if forbidden
 */
const requirePermission = (actor: Actor, permission: PermissionEnum): void => {
    if (!actor || !actor.permissions?.includes(permission)) {
        throw new ServiceError(ServiceErrorCode.FORBIDDEN, `Forbidden: missing ${permission}`);
    }
};

/**
 * Checks if the actor can create a post.
 * @throws ServiceError if forbidden
 */
export function checkCanCreatePost(actor: Actor): void {
    requirePermission(actor, PermissionEnum.POST_CREATE);
}

/**
 * Checks if the actor can update a post.
 *
 * Two independent paths (HOS-374 §7.6.2):
 * - `POST_UPDATE` is the broad side: any post, any state.
 * - `POST_UPDATE_OWN` is the author side: only posts the actor authored, and
 *   only while the platform has not approved them — unless the actor also
 *   holds `POST_PUBLISH_OWN` (§7.6.3).
 *
 * Authorship alone no longer grants the update. Before HOS-374 any actor whose
 * id matched `authorId` could edit, with no permission at all.
 *
 * @throws ServiceError if forbidden
 */
export function checkCanUpdatePost(actor: Actor, post: Post): void {
    if (hasPermission(actor, PermissionEnum.POST_UPDATE)) {
        return;
    }
    if (actor.id === post.authorId && hasPermission(actor, PermissionEnum.POST_UPDATE_OWN)) {
        if (
            isAuthorEditLockedByModeration({
                moderationState: post.moderationState,
                canPublishOwn: hasPermission(actor, PermissionEnum.POST_PUBLISH_OWN)
            })
        ) {
            throw new ServiceError(
                ServiceErrorCode.FORBIDDEN,
                'Forbidden: cannot update a published post'
            );
        }
        return;
    }
    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: cannot update post');
}

/**
 * Checks if the actor can manage a post's gallery photos (HOS-390).
 *
 * Delegates to {@link checkCanUpdatePost} rather than introducing a dedicated
 * `POST_MEDIA_*` permission: a photo IS post content, so editing the gallery
 * cannot require less — nor more — than editing the post itself. Adding a
 * separate permission would let the two drift, producing an actor who can
 * rewrite a post's body but not replace its cover image (or vice versa).
 *
 * Exists as its own named function so the media helpers read against a
 * media-specific seam (mirroring `checkVenueCanEditMedia`), and so a future
 * divergence has one place to land instead of five call sites.
 *
 * @throws ServiceError if forbidden
 */
export function checkPostCanEditMedia(actor: Actor, post: Post): void {
    checkCanUpdatePost(actor, post);
}

/**
 * Checks if the actor can READ a post's gallery photos.
 *
 * Reading is deliberately wider than {@link checkPostCanEditMedia}: the moderation
 * lock takes the EDIT away from an author once the platform approves the
 * content, but the photos stay theirs to see. The rule is the one of the
 * protected `GET /posts/{id}`: the author, or staff holding `POST_VIEW_ALL`. The
 * broad `POST_UPDATE` grant also reads, since it can already rewrite the gallery.
 *
 * Everyone else gets NOT_FOUND, never FORBIDDEN: a 403 would confirm the id
 * exists. A soft-deleted post is likewise gone for its author.
 *
 * @throws ServiceError NOT_FOUND if the actor may not read the gallery
 */
export function checkPostCanViewMedia(actor: Actor, post: Post): void {
    const isStaff =
        hasPermission(actor, PermissionEnum.POST_VIEW_ALL) ||
        hasPermission(actor, PermissionEnum.POST_UPDATE);
    if (isStaff) return;
    const isAuthor = Boolean(actor?.id) && post.authorId === actor.id;
    if (isAuthor && !post.deletedAt) return;
    throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Post not found');
}

/**
 * Checks if the actor can delete a post.
 *
 * `POST_DELETE` deletes any post; `POST_DELETE_OWN` deletes only the actor's
 * own. Authorship alone is not enough — deleting own content is a trusted-editor
 * capability, not a plain editor one (HOS-374 §7.6.2).
 *
 * @throws ServiceError if forbidden
 */
export function checkCanDeletePost(actor: Actor, post: Post): void {
    if (hasPermission(actor, PermissionEnum.POST_DELETE)) {
        return;
    }
    if (actor.id === post.authorId && hasPermission(actor, PermissionEnum.POST_DELETE_OWN)) {
        return;
    }
    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: cannot delete post');
}

/**
 * Checks if the actor can change a post's moderation state.
 *
 * `POST_MODERATION_CHANGE` has existed and been seeded since long before
 * HOS-374, but gated nothing server-side: it only decided whether the admin
 * panel rendered a widget, while the write itself went through the generic
 * update behind plain `POST_UPDATE`. This is where it becomes load-bearing
 * (§7.6.4).
 *
 * Two independent paths (HOS-1037):
 * - `POST_MODERATION_CHANGE` is the platform side: any post, any target
 *   state. This is what the admin moderation queue uses, unchanged.
 * - The author side is narrower on purpose: `actor.id === post.authorId`,
 *   `POST_PUBLISH_OWN`, AND `moderationState === APPROVED`. A trusted editor
 *   may approve their own content — the toggle's whole promise — but may not
 *   self-reject or push it back to PENDING; those remain platform-only.
 *
 * @param actor - The actor requesting the change.
 * @param post - The post being moderated.
 * @param moderationState - The verdict being requested.
 * @throws ServiceError if forbidden
 */
export function checkCanModeratePost(
    actor: Actor,
    post: Post,
    moderationState: ModerationStatusEnum
): void {
    if (hasPermission(actor, PermissionEnum.POST_MODERATION_CHANGE)) {
        return;
    }
    if (
        actor.id === post.authorId &&
        hasPermission(actor, PermissionEnum.POST_PUBLISH_OWN) &&
        moderationState === ModerationStatusEnum.APPROVED
    ) {
        return;
    }
    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: cannot moderate post');
}

/**
 * Checks if the actor can raise or lower a post's publication.
 *
 * `POST_PUBLISH_TOGGLE` is the broad side (any post), `POST_PUBLISH_OWN` the
 * author side. Publish and unpublish are deliberately one permission: "may
 * publish but may not unpublish" pushes content live with no way to pull it
 * back (§7.6.2).
 *
 * @throws ServiceError if forbidden
 */
export function checkCanSetPostPublishState(actor: Actor, post: Post): void {
    if (hasPermission(actor, PermissionEnum.POST_PUBLISH_TOGGLE)) {
        return;
    }
    if (actor.id === post.authorId && hasPermission(actor, PermissionEnum.POST_PUBLISH_OWN)) {
        return;
    }
    throw new ServiceError(
        ServiceErrorCode.FORBIDDEN,
        'Forbidden: cannot change post publication state'
    );
}

/**
 * Checks if the actor can change a post's lifecycle state.
 *
 * Archiving is a platform-side action with no author counterpart, same shape as
 * moderation. `POST_LIFECYCLE_CHANGE` also stops being decorative here.
 *
 * @throws ServiceError if forbidden
 */
export function checkCanSetPostLifecycleState(actor: Actor): void {
    requirePermission(actor, PermissionEnum.POST_LIFECYCLE_CHANGE);
}

/**
 * Checks if the actor can restore a post.
 * @throws ServiceError if forbidden
 */
export function checkCanRestorePost(actor: Actor): void {
    requirePermission(actor, PermissionEnum.POST_RESTORE);
}

/**
 * Checks if the actor can hard delete a post.
 * @throws ServiceError if forbidden
 */
export function checkCanHardDeletePost(actor: Actor): void {
    requirePermission(actor, PermissionEnum.POST_HARD_DELETE);
}

/**
 * Checks if the actor can view a post, considering visibility and permissions.
 * @throws ServiceError if forbidden
 */
export function checkCanViewPost(actor: Actor, post: Post): void {
    // Soft-deleted posts existed but are permanently gone. findOneWithRelations
    // does not filter deleted_at IS NULL, so enforce it here. Only posts that
    // were PUBLIC (indexable) surface as GONE (410) so crawlers/LLM fetchers
    // deindex the URL fast; a deleted PRIVATE post that was never public returns
    // NOT_FOUND (404, uniform) to preserve the anti-enumeration contract
    // (SPEC-092 T-087). The author and staff with POST_VIEW_ALL may still view a
    // deleted post for management. Without this guard, a soft-deleted PUBLIC post
    // leaked a full 200. HOS-117 T-022.
    if (
        post.deletedAt !== null &&
        post.deletedAt !== undefined &&
        actor.id !== post.authorId &&
        !hasPermission(actor, PermissionEnum.POST_VIEW_ALL)
    ) {
        if (post.visibility === VisibilityEnum.PUBLIC) {
            throw new ServiceError(ServiceErrorCode.GONE, 'Post is gone');
        }
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Post not found');
    }

    // Public read floor, platform half (HOS-374 §5.1.1 / §7.6.5): content the
    // platform has not approved, or that has been archived, is not readable —
    // regardless of how public its `visibility` says it is. The author still
    // reads their own drafts, and so do the elevated view permissions;
    // otherwise an editor could not review what they just wrote. NOT_FOUND, not
    // FORBIDDEN, so an unapproved post is indistinguishable from a missing one.
    if (
        !isContentStateApproved(post) &&
        actor.id !== post.authorId &&
        !hasPermission(actor, PermissionEnum.POST_VIEW_ALL) &&
        !hasPermission(actor, PermissionEnum.POST_VIEW_PRIVATE) &&
        !hasPermission(actor, PermissionEnum.POST_VIEW_DRAFT)
    ) {
        throw new ServiceError(ServiceErrorCode.NOT_FOUND, 'Post not found');
    }

    if (post.visibility === VisibilityEnum.PUBLIC) return;
    if (
        post.visibility === VisibilityEnum.PRIVATE &&
        (actor.id === post.authorId || actor.permissions.includes(PermissionEnum.POST_VIEW_PRIVATE))
    ) {
        return;
    }
    throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: cannot view post');
}

/**
 * Checks if the actor can like a post.
 * @throws ServiceError if forbidden
 */
export function checkCanLikePost(actor: Actor): void {
    // Any authenticated user can like
    if (!actor || !actor.id) {
        throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: cannot like post');
    }
}

/**
 * Checks if the actor can comment on a post.
 * @throws ServiceError if forbidden
 */
export function checkCanCommentPost(actor: Actor): void {
    // Any authenticated user can comment
    if (!actor || !actor.id) {
        throw new ServiceError(ServiceErrorCode.FORBIDDEN, 'Forbidden: cannot comment on post');
    }
}

/**
 * Checks if an actor has permission to admin-list this entity type.
 * @throws {ServiceError} If the permission check fails.
 */
export function checkCanAdminList(actor: Actor): void {
    if (!actor || !actor.id || !hasPermission(actor, PermissionEnum.POST_VIEW_ALL)) {
        throw new ServiceError(
            ServiceErrorCode.FORBIDDEN,
            'Permission denied: POST_VIEW_ALL required for admin list'
        );
    }
}
