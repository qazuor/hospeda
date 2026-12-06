/**
 * @repo/media — browser-safe entrypoint.
 *
 * Exposes only pure, dependency-free helpers that can run in any runtime
 * (Node, Vite, Astro, browser): URL builders, named transform presets, ID
 * generation, and Cloudinary URL parsing.
 *
 * Server-only concerns (Cloudinary SDK, file-magic validation, environment
 * resolution) live behind the `@repo/media/server` subpath. Consumers in
 * apps/admin and apps/web are forbidden from importing `/server` (enforced
 * by Biome's `noRestrictedImports` rule).
 *
 * See SPEC-078-GAPS T-017 + GAPs 126 / 162 / 172 / 177 / 183.
 */

export { extractPublicId } from './extract-public-id.js';
export type { GetMediaUrlOptions } from './get-media-url.js';
export { getMediaUrl, stripCloudinaryTransform } from './get-media-url.js';
export {
    DEFAULT_AVATAR_MAX_FILE_SIZE_MB,
    DEFAULT_ENTITY_MAX_FILE_SIZE_MB,
    MULTIPART_ENVELOPE_SLACK_BYTES,
    mbToBytes,
    PROVIDER_MAX_IMAGE_FILE_SIZE_MB
} from './limits.js';
export {
    isLocalMediaPlaceholderMode,
    isRemoteMediaUrl,
    LOCAL_MEDIA_PLACEHOLDER,
    LOCAL_MEDIA_PLACEHOLDERS_ENV_VAR,
    resolveLocalMediaPlaceholder
} from './local-media-placeholders.js';
export type { MediaPreset } from './presets.js';
export { MEDIA_PRESETS } from './presets.js';
export { generateGalleryId } from './utils/gallery-id.js';
export {
    ACCOMMODATION_VIDEO_MAX_BYTES,
    ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS,
    ACCOMMODATION_VIDEO_MAX_LONG_SIDE,
    ACCOMMODATION_VIDEO_MAX_PER_LISTING,
    ACCOMMODATION_VIDEO_MAX_SHORT_SIDE,
    ACCOMMODATION_VIDEO_MIME_TYPE,
    ACCOMMODATION_VIDEO_RENDITION_HEIGHT
} from './video-limits.js';
