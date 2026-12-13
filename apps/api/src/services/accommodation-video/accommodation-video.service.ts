/**
 * Own-MP4 upload of an accommodation: validation, slot reservation, provider upload,
 * post-upload verification, deletion and provider cleanup (HOS-2033).
 *
 * Ports are injected so every path is testable against a fake provider and a fake model;
 * the real Cloudinary service is never called from tests.
 *
 * Fail-closed rules, in order:
 * 1. The browser MIME and the provider report are not trusted: the container is read here
 *    (`inspectMp4`) BEFORE any provider cost.
 * 2. The slot is reserved BEFORE the provider is called (atomic, one live video).
 * 3. After the upload the provider's own duration/width/height are checked against the same
 *    limits; over, or missing, deletes the uploaded asset and rejects.
 * 4. Any failure after the reservation releases the slot and queues provider removal.
 *
 * @module services/accommodation-video
 */
import {
    ACCOMMODATION_VIDEO_MAX_BYTES,
    ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS,
    ACCOMMODATION_VIDEO_MAX_LONG_SIDE,
    ACCOMMODATION_VIDEO_MAX_SHORT_SIDE,
    ACCOMMODATION_VIDEO_MIME_TYPE
} from '@repo/media';
import type { ImageProvider, VideoDeliveryProvider } from '@repo/media/server';
import { inspectMp4 } from '@repo/media/server';
import type {
    AccommodationVideoAssetOwner,
    AccommodationVideoUploadErrorReason
} from '@repo/schemas';

/** A provider able to host and deliver video. */
export type VideoProvider = ImageProvider & VideoDeliveryProvider;

/** Row shape the service reads (a subset of the Drizzle row). */
export interface VideoAssetRow {
    readonly id: string;
    readonly accommodationId: string;
    readonly providerPublicId: string;
    readonly processingState: 'RESERVED' | 'READY' | 'FAILED';
    /** `PENDING` | `APPROVED` | `REJECTED` (the DB enum is typed as a string by Drizzle). */
    readonly moderationState: string;
    readonly bytes: number | null;
    readonly durationMs: number | null;
    readonly width: number | null;
    readonly height: number | null;
    readonly rejectionReason: string | null;
    readonly createdAt: Date;
    /** When the upload request ended; null while in flight or when a crash left it unknown. */
    readonly uploadEndedAt: Date | null;
    /** Set when the video was hidden (owner delete, purge, failure). */
    readonly deletedAt: Date | null;
    /** Set when provider removal was queued. */
    readonly providerDeletionPendingAt: Date | null;
}

/** Persistence port; implemented by `accommodationVideoAssetModel`. */
export interface VideoAssetStore {
    reserveSlot(input: {
        accommodationId: string;
        providerPublicId: string;
    }): Promise<VideoAssetRow | null>;
    markReady(input: {
        id: string;
        bytes: number;
        durationMs: number;
        width: number;
        height: number;
    }): Promise<VideoAssetRow | null>;
    /** Compare-and-set on RESERVED; returns the claimed row, or null when it already moved on. */
    markFailedAndQueueCleanup(input: { id: string }): Promise<VideoAssetRow | null>;
    softDeleteAndQueueCleanup(input: {
        id: string;
        accommodationId: string;
    }): Promise<VideoAssetRow | null>;
    markProviderDeleted(input: { id: string }): Promise<void>;
    listCleanupBatch(input: {
        limit: number;
        staleBefore: Date;
    }): Promise<readonly VideoAssetRow[]>;
    recordCleanupAttempt(input: { id: string; attemptedAt: Date }): Promise<void>;
    /** Compare-and-set claim of abandoned reservations; returns ONLY the ids it claimed. */
    queueStaleReservations(input: {
        ids: readonly string[];
        staleBefore: Date;
    }): Promise<readonly string[]>;
}

/** Typed refusal. `status` follows the API error contract. */
export interface VideoServiceFailure {
    readonly ok: false;
    readonly status: 400 | 404 | 409 | 413 | 422 | 502;
    readonly code: string;
    readonly reason: AccommodationVideoUploadErrorReason;
    readonly message: string;
}

/** Successful outcome carrying data. */
export interface VideoServiceSuccess<T> {
    readonly ok: true;
    readonly data: T;
}

const fail = (
    status: VideoServiceFailure['status'],
    code: string,
    reason: AccommodationVideoUploadErrorReason,
    message: string
): VideoServiceFailure => ({ ok: false, status, code, reason, message });

/** Whether the pixel size is inside the bound (orientation independent). */
export function isWithinVideoDimensions(input: {
    readonly width: number;
    readonly height: number;
}): boolean {
    const long = Math.max(input.width, input.height);
    const short = Math.min(input.width, input.height);
    return long <= ACCOMMODATION_VIDEO_MAX_LONG_SIDE && short <= ACCOMMODATION_VIDEO_MAX_SHORT_SIDE;
}

/**
 * Grace after a recorded upload end before "not found" counts as absence: a request that
 * failed or timed out on our side may still land at the provider a little later.
 */
export const UPLOAD_ENDED_GRACE_MS = 5 * 60 * 1000;

/**
 * Hard ceiling for a row whose upload end was never recorded (a crash). No upload request can
 * still be in flight after this, so a destroy that finds nothing is final.
 */
export const UPLOAD_HARD_CEILING_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a provider destroy answer may be recorded as the removal acknowledgement.
 *
 * - `wasPresent: true`: the provider deleted it just now.
 * - A `READY` row: the provider confirmed the bytes at upload time.
 * - "not found" for any other row counts only when the upload is KNOWN to have ended
 *   (`uploadEndedAt` recorded and the grace elapsed), or the row is older than the hard ceiling.
 *   The age of the reservation alone is never proof: a slow upload can outlive any short age,
 *   so until then the row stays queued and every pass issues the destroy again.
 */
export function isRemovalAcknowledged(input: {
    readonly row: Pick<VideoAssetRow, 'processingState' | 'createdAt' | 'uploadEndedAt'>;
    readonly wasPresent: boolean;
    readonly now: Date;
    readonly endedGraceMs?: number;
    readonly hardCeilingMs?: number;
}): boolean {
    if (input.wasPresent) return true;
    if (input.row.processingState === 'READY') return true;
    const now = input.now.getTime();
    if (input.row.uploadEndedAt !== null) {
        return (
            now - input.row.uploadEndedAt.getTime() >= (input.endedGraceMs ?? UPLOAD_ENDED_GRACE_MS)
        );
    }
    return now - input.row.createdAt.getTime() >= (input.hardCeilingMs ?? UPLOAD_HARD_CEILING_MS);
}

/** Maps a stored row to the owner view, with private signed previews once ready. */
export function toOwnerView(input: {
    readonly row: VideoAssetRow;
    readonly provider: VideoProvider | null;
}): AccommodationVideoAssetOwner {
    const { row, provider } = input;
    const ready = row.processingState === 'READY' && provider !== null;
    const delivery = ready ? provider.buildVideoDelivery({ publicId: row.providerPublicId }) : null;
    return {
        id: row.id,
        processingState: row.processingState,
        moderationState: row.moderationState as AccommodationVideoAssetOwner['moderationState'],
        durationSeconds:
            row.durationMs === null ? null : Math.max(1, Math.round(row.durationMs / 1000)),
        width: row.width,
        height: row.height,
        bytes: row.bytes,
        rejectionReason: row.rejectionReason,
        createdAt: row.createdAt.toISOString(),
        previewUrl: delivery?.playbackUrl ?? null,
        posterUrl: delivery?.posterUrl ?? null
    };
}

/**
 * Validates, reserves, uploads and verifies one MP4.
 *
 * @param input.accommodationId - Target listing (already authorized by the route).
 * @param input.buffer - The whole file.
 * @param input.declaredType - MIME the client declared (never trusted alone).
 * @param input.folder - Provider folder of the listing.
 * @param input.newToken - Unique token for the public id.
 * @returns The persisted READY row (moderation PENDING) or a typed refusal.
 */
export async function uploadAccommodationVideo(input: {
    readonly accommodationId: string;
    readonly buffer: Buffer;
    readonly declaredType: string;
    readonly folder: string;
    readonly newToken: () => string;
    readonly provider: VideoProvider;
    readonly store: VideoAssetStore;
}): Promise<VideoServiceSuccess<VideoAssetRow> | VideoServiceFailure> {
    const { buffer, provider, store, accommodationId } = input;

    if (buffer.length === 0) {
        return fail(422, 'EMPTY_FILE', 'EMPTY_FILE', 'Uploaded file is empty');
    }
    if (buffer.length > ACCOMMODATION_VIDEO_MAX_BYTES) {
        return fail(413, 'PAYLOAD_TOO_LARGE', 'FILE_TOO_LARGE', 'Video exceeds the size limit');
    }
    if (input.declaredType !== ACCOMMODATION_VIDEO_MIME_TYPE) {
        return fail(422, 'INVALID_FILE_TYPE', 'INVALID_TYPE', 'Only MP4 videos are accepted');
    }

    const inspection = inspectMp4({ buffer });
    if (!inspection.ok) {
        if (inspection.reason === 'NOT_MP4') {
            return fail(422, 'INVALID_FILE_TYPE', 'INVALID_TYPE', 'The file is not an MP4 video');
        }
        if (inspection.reason === 'NO_DURATION') {
            return fail(422, 'INVALID_VIDEO', 'DURATION_UNKNOWN', 'The video duration is unknown');
        }
        if (inspection.reason === 'FRAGMENTED_MP4') {
            return fail(
                422,
                'INVALID_VIDEO',
                'FRAGMENTED_MP4',
                'Fragmented MP4 files are not supported'
            );
        }
        if (inspection.reason === 'MULTIPLE_VIDEO_TRACKS') {
            return fail(
                422,
                'INVALID_VIDEO',
                'MULTIPLE_VIDEO_TRACKS',
                'The video has more than one video track'
            );
        }
        return fail(422, 'INVALID_VIDEO', 'CORRUPT_FILE', 'The video file is corrupt');
    }
    if (inspection.durationMs > ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS * 1000) {
        return fail(422, 'INVALID_VIDEO', 'DURATION_TOO_LONG', 'The video is longer than allowed');
    }
    if (!isWithinVideoDimensions(inspection)) {
        return fail(
            422,
            'INVALID_VIDEO',
            'RESOLUTION_TOO_LARGE',
            'The video resolution is too large'
        );
    }

    const publicId = `video/${input.newToken()}`;
    const providerPublicId = `${input.folder}/${publicId}`;
    const row = await store.reserveSlot({ accommodationId, providerPublicId });
    if (row === null) {
        return fail(
            409,
            'VIDEO_QUOTA_REACHED',
            'VIDEO_QUOTA_REACHED',
            'This listing already has a video'
        );
    }

    let uploaded: Awaited<ReturnType<ImageProvider['upload']>>;
    try {
        uploaded = await provider.upload({
            file: buffer,
            folder: input.folder,
            publicId,
            resourceType: 'video',
            deliveryType: 'authenticated',
            overwrite: false,
            timeoutMs: 120_000
        });
    } catch {
        // No automatic retry: a second provider upload could duplicate the asset.
        await releaseAndQueue({ store, id: row.id });
        return fail(
            502,
            'UPSTREAM_ERROR',
            'PROVIDER_UPLOAD_FAILED',
            'The video could not be uploaded, try again'
        );
    }

    const { durationSeconds, width, height } = uploaded;
    const providerOk =
        typeof durationSeconds === 'number' &&
        Number.isFinite(durationSeconds) &&
        durationSeconds > 0 &&
        durationSeconds <= ACCOMMODATION_VIDEO_MAX_DURATION_SECONDS &&
        Number.isFinite(width) &&
        Number.isFinite(height) &&
        width > 0 &&
        height > 0 &&
        isWithinVideoDimensions({ width, height });
    if (!providerOk) {
        await removeFromProvider({ provider, store, row });
        return fail(
            422,
            'INVALID_VIDEO',
            'PROVIDER_VERIFICATION_FAILED',
            'The uploaded video could not be verified'
        );
    }

    let ready: VideoAssetRow | null;
    try {
        ready = await store.markReady({
            id: row.id,
            bytes: buffer.length,
            durationMs: Math.round((durationSeconds as number) * 1000),
            width,
            height
        });
    } catch {
        ready = null;
    }
    if (ready === null) {
        // Provider holds bytes but persistence failed: delete now, the cleanup job retries.
        await removeFromProvider({ provider, store, row });
        return fail(
            502,
            'UPSTREAM_ERROR',
            'PROVIDER_UPLOAD_FAILED',
            'The video could not be saved, try again'
        );
    }
    return { ok: true, data: ready };
}

/**
 * Durably releases the slot and queues the removal. Returns the claimed row, or `null` when
 * the row already moved on (READY, deleted) or the write failed. Never throws.
 */
async function releaseAndQueue(input: {
    store: VideoAssetStore;
    id: string;
}): Promise<VideoAssetRow | null> {
    try {
        return await input.store.markFailedAndQueueCleanup({ id: input.id });
    } catch {
        // Not claimed: the row stays RESERVED and the stale sweep of the cleanup job owns it.
        return null;
    }
}

/**
 * Removes the provider asset of an upload that failed AFTER the provider accepted it.
 *
 * The destroy runs ONLY after the durable queue write succeeded and returned the row. If the
 * write threw, the row stays RESERVED for the cleanup job and nothing is deleted. If the row
 * is already READY (a `markReady` that committed with a lost response) or deleted, it is a live
 * or already handled video and is left alone.
 */
async function removeFromProvider(input: {
    provider: VideoProvider;
    store: VideoAssetStore;
    row: VideoAssetRow;
}): Promise<void> {
    const claimed = await releaseAndQueue({ store: input.store, id: input.row.id });
    if (claimed === null) return;
    try {
        await input.provider.delete({
            publicId: input.row.providerPublicId,
            resourceType: 'video',
            deliveryType: 'authenticated'
        });
        await input.store.markProviderDeleted({ id: input.row.id });
    } catch {
        // Left queued: the cleanup job retries and reports.
    }
}

/**
 * Deletes a video: hidden at once, provider removal attempted now and retried by the job.
 *
 * @returns `deleted` after the hide; `providerRemoved` tells whether the provider already
 *   acknowledged. `NOT_FOUND` when the asset is not live on that listing.
 */
export async function deleteAccommodationVideo(input: {
    readonly accommodationId: string;
    readonly assetId: string;
    readonly provider: VideoProvider | null;
    readonly store: VideoAssetStore;
    readonly now?: Date;
}): Promise<
    | VideoServiceSuccess<{ readonly deleted: true; readonly providerRemoved: boolean }>
    | { readonly ok: false; readonly status: 404 }
> {
    const row = await input.store.softDeleteAndQueueCleanup({
        id: input.assetId,
        accommodationId: input.accommodationId
    });
    if (row === null) return { ok: false, status: 404 };
    let providerRemoved = false;
    if (input.provider !== null) {
        try {
            const result = await input.provider.delete({
                publicId: row.providerPublicId,
                resourceType: 'video',
                deliveryType: 'authenticated'
            });
            if (
                isRemovalAcknowledged({
                    row,
                    wasPresent: result.wasPresent,
                    now: input.now ?? new Date()
                })
            ) {
                await input.store.markProviderDeleted({ id: row.id });
                providerRemoved = true;
            }
        } catch {
            // Hidden already; the cleanup job completes the removal.
        }
    }
    return { ok: true, data: { deleted: true, providerRemoved } };
}

/** Counters of one cleanup pass. */
export interface VideoCleanupSummary {
    readonly inspected: number;
    readonly removed: number;
    /** Rows the provider reported absent while their upload may still be in flight. */
    readonly deferred: number;
    readonly failed: number;
}

/**
 * One cleanup pass: queues abandoned reservations, then removes every queued asset at the
 * provider. A row leaves the queue only on the provider's acknowledgement (an already absent
 * asset counts). Each row only ever touches its OWN public id.
 */
export async function runVideoCleanup(input: {
    readonly provider: VideoProvider;
    readonly store: VideoAssetStore;
    readonly now: Date;
    readonly staleAfterMs: number;
    readonly batchSize: number;
    readonly endedGraceMs?: number;
    readonly hardCeilingMs?: number;
}): Promise<VideoCleanupSummary> {
    const batch = await input.store.listCleanupBatch({
        limit: input.batchSize,
        staleBefore: new Date(input.now.getTime() - input.staleAfterMs)
    });
    // Claim abandoned reservations with a compare-and-set. Only the rows this call actually
    // claimed may be destroyed: one that became READY meanwhile is a live upload, not an orphan.
    // Only a reservation nobody has hidden or queued yet is a CANDIDATE for the claim. A
    // RESERVED row already deleted or queued for removal is plain cleanup work.
    const stale = batch.filter(
        (row) =>
            row.processingState === 'RESERVED' &&
            row.deletedAt === null &&
            row.providerDeletionPendingAt === null
    );
    const claimed = new Set(
        await input.store.queueStaleReservations({
            ids: stale.map((row) => row.id),
            staleBefore: new Date(input.now.getTime() - input.staleAfterMs)
        })
    );
    // A candidate the compare-and-set did not claim moved on (it became READY): leave it alone.
    const lostClaim = new Set(stale.filter((row) => !claimed.has(row.id)).map((row) => row.id));
    const work = batch.filter((row) => !lostClaim.has(row.id));
    let removed = 0;
    let deferred = 0;
    let failed = 0;
    for (const row of work) {
        try {
            // Rotate attempted rows even if the provider throws or still reports them absent.
            await input.store.recordCleanupAttempt({ id: row.id, attemptedAt: input.now });
            const result = await input.provider.delete({
                publicId: row.providerPublicId,
                resourceType: 'video',
                deliveryType: 'authenticated'
            });
            if (
                isRemovalAcknowledged({
                    row,
                    wasPresent: result.wasPresent,
                    now: input.now,
                    endedGraceMs: input.endedGraceMs,
                    hardCeilingMs: input.hardCeilingMs
                })
            ) {
                await input.store.markProviderDeleted({ id: row.id });
                removed += 1;
            } else {
                deferred += 1;
            }
        } catch {
            failed += 1;
        }
    }
    return { inspected: work.length, removed, deferred, failed };
}
