/**
 * POST /api/v1/protected/experiences/:id/media
 * Add a photo to an experience listing gallery (HOS-372).
 *
 * This is a URL-receiver endpoint: the caller has already uploaded the file to
 * Cloudinary via `POST /api/v1/admin/media/upload`. This endpoint registers the
 * returned URL + metadata as a new `experience_media` row.
 *
 * Gated on EXPERIENCE_EDIT_OWN (listing owner) or EXPERIENCE_EDIT_ALL (staff) —
 * enforced inside `addExperienceMedia` via `checkExperienceCanEditMedia`.
 */

import {
    type ExperienceMediaAddInput,
    type ExperienceMediaAddPayload,
    ExperienceMediaAddPayloadSchema,
    ExperienceMediaSingleOutputSchema,
    VerticalEnum
} from '@repo/schemas';
import { addExperienceMedia, ExperienceService, ServiceError } from '@repo/service-core';
import type { Context } from 'hono';
import { z } from 'zod';

import { getActorFromContext } from '../../../utils/actor';
import { listingGalleryPhotoLimit } from '../../../utils/listing-access/photo-limit';
import { apiLogger } from '../../../utils/logger';
import { resolveOwnedUploadMedia } from '../../../utils/media/owned-upload-media';
import { createProtectedRoute } from '../../../utils/route-factory';

const experienceService = new ExperienceService({ logger: apiLogger });

/**
 * Route handler — adds a photo to the specified experience listing's gallery.
 *
 * TYPE-WORKAROUND: accesses the internal `model` field from the service instance
 * to pass to the standalone media helper without requiring a public accessor.
 */
export const protectedAddExperienceMediaRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{id}/media',
    summary: 'Add photo to experience listing gallery',
    description:
        'Registers an already-uploaded URL as a new experience_media row. ' +
        'Requires EXPERIENCE_EDIT_OWN (listing owner) or EXPERIENCE_EDIT_ALL (staff).',
    listingAccess: {
        vertical: VerticalEnum.EXPERIENCE,
        operation: 'EDIT',
        idParam: 'id',
        limit: listingGalleryPhotoLimit({ vertical: VerticalEnum.EXPERIENCE })
    },
    tags: ['Experience', 'Experience Media'],
    protectedTag: false,
    requestParams: {
        id: z.string().uuid({ message: 'zodError.common.id.invalidUuid' })
    },
    requestBody: ExperienceMediaAddPayloadSchema,
    responseSchema: ExperienceMediaSingleOutputSchema,
    handler: async (
        ctx: Context,
        params: Record<string, unknown>,
        body: Record<string, unknown>
    ) => {
        const actor = getActorFromContext(ctx);

        // ── Owner media guard (HOS-2597) ─────────────────────────────────────
        // The server decides the moderation state, never the caller: only a
        // URL our own upload endpoint produced (this listing's Cloudinary
        // folder) is accepted, the caller's `moderationState` is stripped, and
        // `publicId` is filled from the URL. A foreign URL is a 400 thrown
        // here, after listing access — a non-owner still gets 404/403 first.
        const media = resolveOwnedUploadMedia({
            entityType: 'experience',
            entityId: params.id as string,
            media: body as ExperienceMediaAddPayload
        });

        const input: ExperienceMediaAddInput = {
            experienceId: params.id as string,
            media
        };

        // TYPE-WORKAROUND: access protected `model` via cast to avoid `any`
        const model = (
            experienceService as unknown as { model: Parameters<typeof addExperienceMedia>[0] }
        ).model;
        const result = await addExperienceMedia(model, actor, input);

        if (result.error) {
            throw new ServiceError(result.error.code, result.error.message);
        }

        return result.data;
    }
});
