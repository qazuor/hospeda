/**
 * Canonical limits of an own MP4 uploaded to an accommodation (HOS-2033).
 *
 * Single source of truth for the server (which enforces them) and the editor (which only
 * uses them to fail fast). Owner decisions: 1 video per listing, 60 seconds, served at
 * 720p, 50 MiB per upload.
 *
 * @module video-limits
 */

/** Maximum size of one uploaded video, in bytes (50 MiB). */
export const ACCOMMODATION_VIDEO_MAX_BYTES = 50 * 1024 * 1024;

/** Maximum duration of one uploaded video, in seconds. */
export const ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS = 60;

/** The only accepted MIME type. */
export const ACCOMMODATION_VIDEO_MIME_TYPE = 'video/mp4';

/** Longest side, in pixels, an uploaded video may have (bounds the decode cost). */
export const ACCOMMODATION_VIDEO_MAX_LONG_SIDE = 1920;

/** Shortest side, in pixels, an uploaded video may have. */
export const ACCOMMODATION_VIDEO_MAX_SHORT_SIDE = 1080;

/** Height, in pixels, of the one hosted rendition that is served (720p). */
export const ACCOMMODATION_VIDEO_RENDITION_HEIGHT = 720;

/** How many hosted videos one accommodation may hold. */
export const ACCOMMODATION_VIDEO_MAX_PER_LISTING = 1;
