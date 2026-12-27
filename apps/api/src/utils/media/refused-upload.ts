/**
 * Leaves no orphan file when a photo is refused (HOS-55).
 *
 * The client uploads the image first and registers the photo afterwards. When that second request
 * is refused, nothing points at the file, and nothing would ever delete it.
 *
 * It works in two parts because only the listing access chain knows whether the caller may write
 * the listing: the limit of the route takes note of the upload, and the middleware deletes it if
 * the answer is a refusal. A caller that may not write the listing deletes nothing.
 *
 * @module utils/media/refused-upload
 */
import {
    accommodationMedia,
    accommodations,
    and,
    eq,
    getDb,
    isNull,
    or,
    safeIlike
} from '@repo/db';
import type { Context, MiddlewareHandler } from 'hono';
import { getMediaProvider } from '../../services/media';
import { buildEntityFolder } from '../../services/media/upload-helpers';
import type { ListingAccessConfig } from '../../types/authorization';
import { apiLogger } from '../logger';
import { resolveOwnedUploadMedia } from './owned-upload-media';

type PhotoLimit = NonNullable<ListingAccessConfig['limit']>;

/** What a request wants to register, once its caller is known to be able to write the listing. */
interface NotedUpload {
    readonly accommodationId: string;
    readonly url: string;
    /** Whether the request names a common area, which a common listing does not have. */
    readonly namesCommonArea: boolean;
}

const notedUploads = new WeakMap<Context, NotedUpload>();

/**
 * Wraps the limit of a route that registers an uploaded photo, to take note of the upload.
 *
 * @param input.limit - The limit of the route
 * @returns The same limit
 */
export function notingUpload({ limit }: { readonly limit: PhotoLimit }): PhotoLimit {
    return async (args) => {
        const { url, commonAreaId } = args.body ?? {};
        if (typeof url === 'string')
            notedUploads.set(args.ctx, {
                accommodationId: args.listingId,
                url,
                namesCommonArea: commonAreaId !== undefined
            });
        return limit(args);
    };
}

/** The public id of an image of the listing's gallery folder, or `null` for any other URL. */
function galleryPublicId({ accommodationId, url }: NotedUpload): string | null {
    try {
        const { publicId } = resolveOwnedUploadMedia({
            entityType: 'accommodation',
            entityId: accommodationId,
            media: { url }
        });
        const gallery = `${buildEntityFolder('accommodation', accommodationId)}/gallery/`;
        return publicId.startsWith(gallery) ? publicId : null;
    } catch {
        return null;
    }
}

/** Whether a photo that was not deleted, of any listing, shows this image. */
async function isInUse({ publicId }: { readonly publicId: string }): Promise<boolean> {
    // The owner of the photo does not matter here: `unitGroupId` is read, not filtered.
    const [row] = await getDb()
        .select({ id: accommodationMedia.id, unitGroupId: accommodationMedia.unitGroupId })
        .from(accommodationMedia)
        .where(
            and(
                isNull(accommodationMedia.deletedAt),
                or(
                    eq(accommodationMedia.publicId, publicId),
                    safeIlike(accommodationMedia.url, publicId)
                )
            )
        )
        .limit(1);
    return row !== undefined;
}

/** A common listing keeps the behaviour it had: its refused uploads stay where they are. */
async function isCommonListing({
    accommodationId
}: {
    readonly accommodationId: string;
}): Promise<boolean> {
    const [listing] = await getDb()
        .select({ family: accommodations.family })
        .from(accommodations)
        .where(eq(accommodations.id, accommodationId))
        .limit(1);
    return listing?.family === 'SINGLE';
}

/**
 * Deletes the uploaded image when the photo was refused with a 4xx. A 5xx says nothing about what
 * was saved, so the file stays. A failure here is logged and never changes the answer.
 */
export const deleteRefusedUpload: MiddlewareHandler = async (ctx, next) => {
    await next();
    const upload = notedUploads.get(ctx);
    if (!upload || ctx.res.status < 400 || ctx.res.status >= 500) return;
    const publicId = galleryPublicId(upload);
    if (!publicId) return;
    try {
        if (!upload.namesCommonArea && (await isCommonListing(upload))) return;
        if (await isInUse({ publicId })) return;
        await getMediaProvider()?.delete({ publicId });
    } catch (error) {
        apiLogger.warn(
            { accommodationId: upload.accommodationId, publicId, error: String(error) },
            'Could not delete the image of a refused photo'
        );
    }
};
