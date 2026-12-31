/**
 * The owner's guide team (HOS-1040): `/api/v1/protected/experience-guides`.
 *
 * Every row is authorised by ownership and a foreign one answers 404.
 *
 * @module routes/experience-guide/protected
 */
import { generateGalleryId } from '@repo/media';
import {
    type ExperienceGuide,
    type ExperienceGuideCreate,
    ExperienceGuideCreateSchema,
    ExperienceGuideDeleteSchema,
    ExperienceGuideParamsSchema,
    type ExperienceGuidePatch,
    ExperienceGuidePatchSchema,
    ExperienceGuideSchema,
    ExperienceGuidesSchema
} from '@repo/schemas';
import {
    deleteUnusedMediaFile,
    type ExperienceGuideSideEffects,
    getRevalidationService
} from '@repo/service-core';
import type { Context } from 'hono';
import { createSlidingWindowPerUserRateLimit } from '../../middlewares/rate-limit';
import { getMediaProvider } from '../../services/media';
import {
    buildEntityFolder,
    uploadToProvider,
    validateContentLength,
    validateFile
} from '../../services/media/upload-helpers';
import { getActorFromContext } from '../../utils/actor';
import { createRouter } from '../../utils/create-app';
import { apiLogger } from '../../utils/logger';
import { createErrorResponse } from '../../utils/response-helpers';
import { createProtectedRoute } from '../../utils/route-factory';
import { departureResult, guideService } from '../experience/departure-service';

/** Formats a guide photo may use. */
const PHOTO_MIME_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

/** Deletes the replaced asset, unless something else shows it, and purges the pages that showed the guide. */
async function settle({
    experienceIds,
    stalePhotoPublicId
}: ExperienceGuideSideEffects): Promise<void> {
    try {
        for (const id of experienceIds) {
            getRevalidationService()?.scheduleRevalidation({ entityType: 'experience', id });
        }
        const provider = stalePhotoPublicId ? getMediaProvider() : null;
        if (provider && stalePhotoPublicId) {
            await deleteUnusedMediaFile({ provider, publicId: stalePhotoPublicId });
        }
    } catch (error) {
        apiLogger.warn({ error }, 'Guide cache purge or photo cleanup failed');
    }
}

/** Strips the side-effect fields after acting on them. */
async function settledGuide(
    data: ExperienceGuide & ExperienceGuideSideEffects
): Promise<ExperienceGuide> {
    const { experienceIds, stalePhotoPublicId, ...guide } = data;
    await settle({ experienceIds, stalePhotoPublicId });
    return guide;
}

const listRoute = createProtectedRoute({
    method: 'get',
    path: '/',
    summary: 'List own experience guides',
    description: 'Lists the guide team of the caller.',
    tags: ['Experience'],
    emailUnverifiedOperation: 'READ_OWN',
    responseSchema: ExperienceGuidesSchema,
    handler: async (ctx) =>
        departureResult(await guideService.listOwn({ actor: getActorFromContext(ctx) }))
});

const createRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/',
    summary: 'Add an experience guide',
    description:
        'Adds a guide to the caller team. Requires manage_experience_departures; at most 50 guides.',
    tags: ['Experience'],
    requestBody: ExperienceGuideCreateSchema,
    responseSchema: ExperienceGuideSchema,
    handler: async (ctx, _params, body) =>
        departureResult(
            await guideService.createOwn({
                actor: getActorFromContext(ctx),
                data: body as ExperienceGuideCreate
            })
        )
});

const patchRoute = createProtectedRoute({
    method: 'patch',
    actAs: 'ALLOW',
    path: '/{guideId}',
    summary: 'Edit an experience guide',
    description: 'Edits name or languages. Requires manage_experience_departures.',
    tags: ['Experience'],
    requestParams: ExperienceGuideParamsSchema.shape,
    requestBody: ExperienceGuidePatchSchema,
    responseSchema: ExperienceGuideSchema,
    handler: async (ctx, params, body) =>
        settledGuide(
            departureResult(
                await guideService.patchOwn({
                    actor: getActorFromContext(ctx),
                    guideId: params.guideId as string,
                    data: body as ExperienceGuidePatch
                })
            )
        )
});

const deleteRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{guideId}',
    summary: 'Delete an experience guide',
    description: 'Soft-deletes a guide; its departures are left without one. Always allowed.',
    tags: ['Experience'],
    requestParams: ExperienceGuideParamsSchema.shape,
    responseSchema: ExperienceGuideDeleteSchema,
    handler: async (ctx, params) => {
        const { deleted, ...effects } = departureResult(
            await guideService.deleteOwn({
                actor: getActorFromContext(ctx),
                guideId: params.guideId as string
            })
        );
        await settle(effects);
        return { deleted };
    }
});

/** Multipart photo upload. Exported so it is testable against a mocked context. */
export async function handleUploadGuidePhoto(ctx: Context, guideId: string) {
    ctx.header('Cache-Control', 'no-store');
    const actor = getActorFromContext(ctx);

    const lengthError = validateContentLength(Number(ctx.req.header('content-length') ?? 0));
    if (lengthError) return createErrorResponse(lengthError, ctx, lengthError.status);

    let formData: FormData;
    try {
        formData = await ctx.req.formData();
    } catch {
        return createErrorResponse(
            { code: 'VALIDATION_ERROR', message: 'Invalid multipart form data' },
            ctx,
            400
        );
    }
    const file = formData.get('file');
    if (!(file instanceof File)) {
        return createErrorResponse(
            { code: 'VALIDATION_ERROR', message: 'Missing required "file" field' },
            ctx,
            400
        );
    }
    if (file.size === 0) {
        return createErrorResponse(
            { code: 'EMPTY_FILE', message: 'Uploaded file is empty' },
            ctx,
            422
        );
    }
    if (!PHOTO_MIME_TYPES.includes(file.type)) {
        return createErrorResponse(
            { code: 'UNPROCESSABLE_ENTITY', message: 'File validation failed: INVALID_FILE_TYPE' },
            ctx,
            422
        );
    }
    const buffer = Buffer.from(await file.arrayBuffer());
    const fileError = validateFile(buffer, file.type);
    if (fileError) return createErrorResponse(fileError, ctx, fileError.status);

    // Ownership (404) and plan before a single byte reaches the provider.
    departureResult(await guideService.assertCanEdit({ actor, guideId }));

    const provider = getMediaProvider();
    if (!provider) {
        return createErrorResponse(
            {
                code: 'CLOUDINARY_NOT_CONFIGURED',
                message: 'Media upload service is not configured'
            },
            ctx,
            503
        );
    }
    // The folder lands in the public photo URL, so it names the guide and never
    // the owner: public reads expose no user ids (HOS-1040 spec 7.2).
    const uploaded = await uploadToProvider(provider, {
        buffer,
        folder: buildEntityFolder('experience', `guide-${guideId}`),
        publicId: `guide/${generateGalleryId()}`,
        overwrite: false,
        entityType: 'experienceGuide',
        entityId: guideId,
        actorId: actor.id
    });
    if ('code' in uploaded) return createErrorResponse(uploaded, ctx, uploaded.status);

    return settledGuide(
        departureResult(
            await guideService.setPhoto({
                actor,
                guideId,
                url: uploaded.url,
                publicId: uploaded.publicId
            })
        )
    );
}

const uploadPhotoRoute = createProtectedRoute({
    method: 'post',
    actAs: 'ALLOW',
    path: '/{guideId}/photo',
    summary: 'Upload a guide photo',
    description:
        'Uploads a JPEG, PNG or WebP photo of a guide and replaces the previous one. Does not use the listing photo allowance.',
    tags: ['Experience'],
    requestParams: ExperienceGuideParamsSchema.shape,
    responseSchema: ExperienceGuideSchema,
    successStatusCode: 200,
    handler: async (ctx: Context, params: Record<string, unknown>) =>
        handleUploadGuidePhoto(ctx, params.guideId as string),
    options: {
        middlewares: [
            createSlidingWindowPerUserRateLimit({
                windowMs: 60_000,
                max: 10,
                keyPrefix: 'upload:experience-guide-photo'
            })
        ]
    }
});

const deletePhotoRoute = createProtectedRoute({
    method: 'delete',
    actAs: 'ALLOW',
    path: '/{guideId}/photo',
    summary: 'Remove a guide photo',
    description: 'Clears the photo and deletes the stored asset. Always allowed to the owner.',
    tags: ['Experience'],
    requestParams: ExperienceGuideParamsSchema.shape,
    responseSchema: ExperienceGuideSchema,
    handler: async (ctx, params) =>
        settledGuide(
            departureResult(
                await guideService.removePhoto({
                    actor: getActorFromContext(ctx),
                    guideId: params.guideId as string
                })
            )
        )
});

const app = createRouter();
app.route('/', listRoute);
app.route('/', createRoute);
app.route('/', patchRoute);
app.route('/', deleteRoute);
app.route('/', uploadPhotoRoute);
app.route('/', deletePhotoRoute);

/** Router mounted at `/api/v1/protected/experience-guides`. */
export const protectedExperienceGuideRoutes = app;
