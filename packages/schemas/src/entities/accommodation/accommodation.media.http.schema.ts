/**
 * Accommodation HTTP media write contracts (HOS-372, HOS-3160).
 *
 * Extracted from `accommodation.http.schema.ts` (which was already over the
 * 500-line ceiling) so the two media write boundaries live next to each other:
 *
 * - `HttpMediaUpdateSchema` — UPDATE / PATCH (HOS-372): photos REJECTED with
 *   `zodError.accommodation.media.photosNotUpdatable`.
 * - `HttpMediaCreateSchema` — CREATE (HOS-3160): photos REJECTED with
 *   `zodError.accommodation.media.photosNotCreatable`.
 *
 * Owner decision D17 (2026-12-19): a photo is born approved only if it went
 * through OUR upload endpoint, which stamps the per-entity Cloudinary folder
 * `buildEntityFolder(entityType, entityId)`. At CREATE there is no listing id
 * yet, so no URL can ever be inside the future listing's folder — therefore
 * NO photo can be accepted on create. Photos are added afterwards through the
 * granular media routes (`POST /{id}/media`, already guarded by
 * `resolveOwnedUploadMedia`).
 *
 * Both schemas keep the photo keys DECLARED with their real types and reject
 * them with a whole-object `superRefine` rather than per-field: rejecting
 * per-field would narrow each key's inferred type to `undefined`, rewriting the
 * exported `AccommodationCreateHttp` / `AccommodationUpdateHttp` types and
 * breaking every consumer that still names those fields — including the pure
 * `httpToDomainAccommodation*` converters' own tests. The runtime rejection is
 * what an HTTP boundary actually needs; its clients are not TypeScript.
 *
 * Videos stay writable on both paths, restricted by HOS-3168 to YouTube,
 * Vimeo and Dailymotion links with a server-set `moderationState`.
 *
 * @module accommodation/media-http-schema
 */

import { z } from 'zod';
import { mediaAssetUrl } from '../../common/media.schema.js';
import { ownerVideoUrl } from '../../common/owner-video-url.schema.js';

/**
 * HTTP-compatible image shape accepted from web clients.
 *
 * Client uploads return `{ url, publicId, width, height, moderationState }` but
 * only `url` is required. The converter applies `moderationState: 'APPROVED'`
 * when the client omits it (SPEC-208). Extra fields (publicId, width, height)
 * are stripped during domain conversion via the media normaliser.
 */
export const HttpImageSchema = z.object({
    url: mediaAssetUrl('zodError.common.media.image.url.invalid'),
    caption: z
        .string()
        .min(3, { message: 'zodError.common.media.image.caption.min' })
        .max(100, { message: 'zodError.common.media.image.caption.max' })
        .optional(),
    description: z
        .string()
        .min(10, { message: 'zodError.common.media.image.description.min' })
        .max(300, { message: 'zodError.common.media.image.description.max' })
        .optional(),
    alt: z
        .string()
        .min(1, { message: 'zodError.common.media.image.alt.min' })
        .max(200, { message: 'zodError.common.media.image.alt.max' })
        .optional(),
    /** Optional — converter defaults to APPROVED when absent (SPEC-208). */
    moderationState: z.string().optional(),
    /** Cloudinary public_id — stripped during domain conversion. */
    publicId: z.string().optional(),
    width: z.number().int().positive().optional(),
    height: z.number().int().positive().optional()
});

/**
 * Embedded video shape accepted from web clients (HOS-3168).
 *
 * The URL must be a YouTube, Vimeo or Dailymotion link. There is deliberately
 * NO `moderationState`: the caller never decides it. Zod drops the key if a
 * client still sends it and `normaliseHttpMedia` stamps `APPROVED` on the way
 * out, the same contract venues and experiences have (HOS-2258).
 */
export const HttpVideoSchema = z.object({
    url: ownerVideoUrl('zodError.common.media.video.url.invalid'),
    caption: z.string().optional(),
    description: z.string().optional()
});

/**
 * The media keys that carry photos, all managed relationally since HOS-372.
 *
 * Shared by the update (HOS-372, `photosNotUpdatable`) and create (HOS-3160,
 * `photosNotCreatable`) rejections, which refuse exactly the same key set.
 */
export const PHOTO_MEDIA_KEYS = ['featuredImage', 'gallery'] as const;

/**
 * Raw media object both write boundaries share, before their photo rejection.
 *
 * `.strict()` rejects undeclared keys (e.g. `archivedGallery`, which the
 * service also strips but this HTTP contract never declared) instead of
 * silently discarding them — the same lie HOS-372 killed for photos.
 */
const HttpMediaRawSchema = z
    .object({
        featuredImage: HttpImageSchema.optional().nullable(),
        gallery: z.array(HttpImageSchema).optional(),
        videos: z.array(HttpVideoSchema).optional()
    })
    .strict();

/**
 * Builds the whole-object `superRefine` that rejects every photo key.
 *
 * A photo key is rejected whenever it is DEFINED (`!== undefined`), which
 * includes the empty (`gallery: []`) and explicit-clear (`featuredImage: null`)
 * values: this boundary is not a media write at all, so there is no
 * "empty means no-op" reading to preserve. `media` itself stays nullable and
 * `media: {}` / `media: { videos: [...] }` keep parsing.
 *
 * @param messageKey - The `zodError.*` key each issue carries.
 * @returns The `superRefine` callback both media schemas reuse.
 */
const rejectPhotoKeys =
    (messageKey: string) =>
    (
        value: {
            featuredImage?: z.output<typeof HttpImageSchema> | null;
            gallery?: z.output<typeof HttpImageSchema>[];
            videos?: z.output<typeof HttpVideoSchema>[];
        },
        ctx: z.RefinementCtx
    ) => {
        for (const key of PHOTO_MEDIA_KEYS) {
            if (value[key] !== undefined) {
                ctx.addIssue({
                    code: z.ZodIssueCode.custom,
                    path: [key],
                    message: messageKey
                });
            }
        }
    };

/**
 * Media shape accepted on UPDATE / PATCH — videos only (HOS-372).
 *
 * Photos live in the relational `accommodation_media` table and are managed
 * exclusively through the granular media endpoints
 * (`POST|DELETE|PATCH /accommodations/{id}/media/...`). The bulk update path
 * never wrote them: `AccommodationService.update` strips `featuredImage`,
 * `gallery` and `archivedGallery` from the payload before touching the DB.
 *
 * Until HOS-372 that strip was SILENT — a client could send a full gallery,
 * receive HTTP 200, and have every photo discarded before the write. The
 * response claimed success for work that never happened. Rejecting at the edge
 * turns that lie into an explicit, actionable error.
 */
export const HttpMediaUpdateSchema = HttpMediaRawSchema.superRefine(
    rejectPhotoKeys('zodError.accommodation.media.photosNotUpdatable')
).nullable();

/**
 * Media shape accepted on CREATE — videos only (HOS-3160).
 *
 * Mirrors {@link HttpMediaUpdateSchema} exactly (same declared photo keys, same
 * `.strict()`, same `!== undefined` rejection) with the create-specific message
 * key. The web create flow never sends media on create: photos are added after
 * the draft exists, through the granular media routes, because only then does
 * the listing id exist for the per-entity Cloudinary folder the upload guard
 * checks. A create body that carries photos is therefore always an
 * out-of-band caller, and it gets a typed 400 instead of silently-blessed
 * approved rows (`AccommodationService._afterCreate` used to fan every photo
 * out into `accommodation_media` with an explicit or default-APPROVED state —
 * the moderation bypass HOS-3160 closes).
 */
export const HttpMediaCreateSchema = HttpMediaRawSchema.superRefine(
    rejectPhotoKeys('zodError.accommodation.media.photosNotCreatable')
).nullable();
