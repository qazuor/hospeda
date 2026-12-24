/**
 * PATCH /api/v1/protected/posts/:id/media/:mediaId
 * Correct the text metadata of a post gallery photo (HOS-1036).
 *
 * The post twin of `accommodation/protected/updateMedia.ts` (HOS-388). Until this
 * route existed there was no way at all to write a photo's `alt` or `caption`
 * for a post: the editor never offered the fields, and the only "fix" was to
 * delete the photo and re-upload it — burning a second Cloudinary asset and
 * losing the photo's gallery position. A photo with no alt text is a photo a
 * screen reader cannot describe and a search engine cannot read.
 *
 * Pure TEXT metadata: `caption`, `description`, `alt`, `attribution`. It can
 * never touch `url`, `publicId`, `moderationState`, `state`, `isFeatured`,
 * `sortOrder` or `postId` — those columns are not reachable from
 * `PostMediaUpdatePayloadSchema` even if the client sends them (Zod strips
 * unknown keys on a plain object schema).
 *
 * All four fields are nullable: omit a field to leave it untouched, send `null`
 * to clear it, send a value to replace it. At least one field must be present —
 * an empty body is rejected as `VALIDATION_ERROR`, not a silent 200.
 *
 * The MEDIA row is what is protected against existence probing: a row belonging to
 * another post, a non-existent id, or a soft-deleted row all answer `NOT_FOUND` (404) —
 * never `FORBIDDEN` (403), so a foreign media id cannot be confirmed to exist (see
 * `apps/api/docs/error-contract.md`).
 *
 * The PARENT post is NOT protected that way, and that is deliberate. The gate
 * (`checkPostCanEditMedia`) answers `FORBIDDEN` (403) on a post the actor may not edit
 * and `NOT_FOUND` (404) on one that does not exist, so an actor whose grant is
 * ownership-scoped (`POST_UPDATE_OWN` without `POST_UPDATE`) can tell a stranger's post
 * id from an invented one. The sibling media helpers — add, remove, reorder,
 * setFeatured and the media read — all share that same gate, so closing the gap in
 * `update` alone would leave `update` at 404 while `remove` stays at 403 on the very
 * same parent. It belongs to a follow-up covering all six helpers across the four
 * entities at once.
 */
import {
    PostMediaSingleOutputSchema,
    type PostMediaUpdatePayload,
    PostMediaUpdatePayloadSchema
} from '@repo/schemas';
import { PostService, ServiceError, updatePostMedia } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';
import { getActorFromContext } from '../../../utils/actor';
import { apiLogger } from '../../../utils/logger';
import { createProtectedRoute } from '../../../utils/route-factory';

const postService = new PostService({ logger: apiLogger });

/**
 * Route handler — corrects a photo's text metadata on a post.
 *
 * Permission model: the service helper `updatePostMedia` gates on `checkPostCanEditMedia`, which delegates to `checkCanUpdatePost` — editing a post's photo text IS editing the post, so it cannot require less.
 */
export const protectedUpdatePostMediaRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{id}/media/{mediaId}',
    summary: 'Correct photo text metadata in post gallery',
    description:
        'Patch caption/description/alt/attribution on an existing media row. ' +
        'Each field is nullable: omit to leave unchanged, null to clear, a value ' +
        'to replace. At least one field must be present — an empty body is a ' +
        'VALIDATION_ERROR, not a silent 200. Requires the same permission as updating the post.',
    tags: ['Post', 'Post Media'],
    protectedTag: false,
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' }),
        mediaId: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: PostMediaUpdatePayloadSchema,
    responseSchema: PostMediaSingleOutputSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);
        const payload = body as PostMediaUpdatePayload;

        const result = await updatePostMedia(postService.model, actor, {
            postId: params.id as string,
            mediaId: params.mediaId as string,
            caption: payload.caption,
            description: payload.description,
            alt: payload.alt,
            attribution: payload.attribution
        });

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
