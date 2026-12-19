/**
 * Owner-surface media registration guard (HOS-2597).
 *
 * The three owner (protected) media routes — `POST /{vertical}s/{id}/media` and
 * `POST /{vertical}s/{id}/media/featured` for accommodation, venue and
 * experience — are URL-receiver endpoints. Before this guard, a caller decided
 * the row's `moderationState` AND could name any `url` (external CDN, or a
 * Cloudinary asset of somebody else's folder). Since the service default for a
 * missing state is `APPROVED` (`resolveDefaultMediaModerationState()`), any
 * owner could register an arbitrary URL as a public, APPROVED photo and skip
 * image moderation entirely.
 *
 * Owner decision D17 (2026-12-19):
 * - the caller's `moderationState` is IGNORED and always stripped (the service
 *   default then applies: `APPROVED` outside an ACC_15 scope, `PENDING`
 *   inside one — an explicit state is never passed);
 * - the URL is accepted ONLY when it is an image uploaded through OUR upload
 *   endpoint (`POST /api/v1/protected/media/upload-entity`), which is
 *   recognized by its origin: `https://res.cloudinary.com/<our cloud name>/image/upload/...`
 *   with the public id inside the entity's own Cloudinary folder
 *   (`buildEntityFolder(entityType, entityId)`);
 * - any other URL (external, or Cloudinary we did not upload) is REJECTED with
 *   a 400 `VALIDATION_ERROR` — a safe default, never an approval.
 *
 * The check lives in the API layer, after the `listingAccess` middleware (a
 * non-owner still gets the route's 404/403 first) and before the service call.
 * It does NOT apply to admin routes (staff may legitimately register any URL)
 * and does not change the service-core contract shared with them.
 *
 * @module utils/media/owned-upload-media
 */

import { extractPublicId } from '@repo/media';
import type { ModerationStatusEnum } from '@repo/schemas';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '@repo/service-core';
import { buildEntityFolder } from '../../services/media/upload-helpers';
import { env } from '../env.js';

/** The exact Cloudinary delivery hostname an own upload can come from. */
const CLOUDINARY_HOSTNAME = 'res.cloudinary.com';

/** The only resource type an owner photo row may point at. */
const IMAGE_RESOURCE_TYPE = 'image';

/**
 * The three listing verticals whose owner media routes this helper guards.
 *
 * Narrower than the schema `MediaEntityType` union: content entities
 * (destination, event, post) are outside HOS-2597 and their add-media routes
 * are untouched.
 */
export type OwnedUploadVertical = 'experience' | 'venue' | 'accommodation';

/**
 * The part of a media add payload this helper inspects and rewrites.
 *
 * Structurally shared by `AccommodationMediaAddPayloadSchema`,
 * `VenueMediaAddPayloadSchema` and `ExperienceMediaAddPayloadSchema`; the
 * vertical-specific text fields ride along untouched via the generic below.
 */
export interface OwnedUploadMediaBase {
    /** Full public URL of the photo. */
    readonly url: string;
    /** Cloudinary public id, when the caller supplied one. */
    readonly publicId?: string;
    /** The caller's attempted moderation state — always stripped. */
    readonly moderationState?: ModerationStatusEnum;
    readonly [key: string]: unknown;
}

/** Input accepted by {@link resolveOwnedUploadMedia}. */
export interface OwnedUploadMediaInput<P extends OwnedUploadMediaBase> {
    /** The vertical of the route calling; picks the Cloudinary folder layout. */
    readonly entityType: OwnedUploadVertical;
    /** The listing UUID from the URL param. */
    readonly entityId: string;
    /** The validated media body the caller sent. */
    readonly media: P;
}

/** Rejection message for every URL that is not one of our own uploads. */
const NOT_OWN_UPLOAD_MESSAGE =
    'Only photos uploaded to this listing through the platform upload flow can be registered here.';

/** Rejection message when the body's `publicId` contradicts the URL's. */
const PUBLIC_ID_MISMATCH_MESSAGE =
    'The provided publicId does not match the photo URL. Register the URL without a publicId.';

/**
 * Whether a pathname smuggles a path traversal segment.
 *
 * Checks the RAW pathname for `..` and for the encoded forms the task pins
 * down (`%2f`, `%2e`, `%5c`, case-insensitive — WHATWG `URL.pathname` keeps the
 * percent-encoding as-is), plus the decoded pathname for `..`, so
 * `hospeda%2F..%2Fprod` and `%2E%2E` variants are caught even though
 * `decodeURIComponent` never runs on the stored public id itself.
 *
 * @param pathname - The raw `URL.pathname`.
 * @returns `true` when the pathname must be refused.
 */
const pathnameHasTraversal = (pathname: string): boolean => {
    const raw = pathname.toLowerCase();
    let decoded: string;
    try {
        decoded = decodeURIComponent(pathname).toLowerCase();
    } catch {
        // Malformed sequence: treat the raw form as the decoded one.
        decoded = raw;
    }
    return (
        raw.includes('..') ||
        decoded.includes('..') ||
        raw.includes('%2f') ||
        raw.includes('%2e') ||
        raw.includes('%5c')
    );
};

/**
 * Resolve the media payload an OWNER media route must hand its service.
 *
 * Validates that `media.url` is an image OUR upload endpoint uploaded into the
 * entity's own Cloudinary folder, fills `publicId` from the URL when the body
 * omitted it (rejecting a contradicting one — a forged `publicId` could later
 * make a removal delete somebody else's Cloudinary asset), and ALWAYS strips
 * the caller's `moderationState` so the service default decides
 * (`APPROVED`, or `PENDING` inside an ACC_15 scope).
 *
 * Every violation throws a `ServiceError` with `ServiceErrorCode.VALIDATION_ERROR`,
 * which the route factories map to HTTP 400 (a 4xx is never `INTERNAL_ERROR`).
 * The error message names no id and no permission.
 *
 * The Cloudinary cloud name is read lazily at call time rather than captured at
 * module load: `env` is only populated once `validateApiEnv()` has run at
 * startup (same rationale as `getEntityMaxFileSizeMb()`). An unset
 * `HOSPEDA_CLOUDINARY_CLOUD_NAME` FAILS CLOSED: with no cloud name to compare
 * against, no URL can prove it is ours, so every registration is refused.
 *
 * @typeParam P - The vertical's validated media payload type.
 * @param input - The vertical, the listing id, and the caller's payload.
 * @returns The payload to pass to the service: `publicId` guaranteed, `moderationState` gone.
 * @throws {ServiceError} `VALIDATION_ERROR` for every rejected URL or `publicId`.
 */
export function resolveOwnedUploadMedia<P extends OwnedUploadMediaBase>(input: {
    readonly entityType: OwnedUploadVertical;
    readonly entityId: string;
    readonly media: P;
}): Omit<P, 'moderationState' | 'publicId'> & { readonly publicId: string } {
    const { entityType, entityId, media } = input;

    const cloudName = env?.HOSPEDA_CLOUDINARY_CLOUD_NAME;
    if (!cloudName) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, NOT_OWN_UPLOAD_MESSAGE);
    }

    let parsed: URL;
    try {
        parsed = new URL(media.url);
    } catch {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, NOT_OWN_UPLOAD_MESSAGE);
    }

    if (
        parsed.protocol !== 'https:' ||
        parsed.hostname !== CLOUDINARY_HOSTNAME ||
        pathnameHasTraversal(parsed.pathname)
    ) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, NOT_OWN_UPLOAD_MESSAGE);
    }

    // Delivery path shape: /<cloud>/<resourceType>/upload/<publicId...>.
    const segments = parsed.pathname.split('/').filter((segment) => segment.length > 0);
    const [urlCloudName, resourceType, uploadMarker] = segments;
    if (urlCloudName !== cloudName) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, NOT_OWN_UPLOAD_MESSAGE);
    }
    if (resourceType !== IMAGE_RESOURCE_TYPE || uploadMarker !== 'upload') {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, NOT_OWN_UPLOAD_MESSAGE);
    }

    const extractedPublicId = extractPublicId(media.url);
    if (!extractedPublicId) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, NOT_OWN_UPLOAD_MESSAGE);
    }

    // Own upload = a public id INSIDE the entity's own folder. `startsWith`
    // requires the separator after the folder, so a sibling entity id sharing
    // the prefix (`<id>2/...`) can never pass as `<id>/...`.
    const folder = buildEntityFolder(entityType, entityId);
    if (!extractedPublicId.startsWith(`${folder}/`)) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, NOT_OWN_UPLOAD_MESSAGE);
    }

    const { moderationState: _callerModerationState, publicId: callerPublicId, ...rest } = media;
    if (callerPublicId !== undefined && callerPublicId !== extractedPublicId) {
        throw new ServiceError(ServiceErrorCode.VALIDATION_ERROR, PUBLIC_ID_MISMATCH_MESSAGE);
    }

    return { ...rest, publicId: extractedPublicId };
}
