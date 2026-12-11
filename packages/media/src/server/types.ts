import type { UploadApiOptions } from 'cloudinary';

/**
 * Result of a successful image upload.
 */
export interface UploadResult {
    /** Base Cloudinary URL (HTTPS, no transforms). */
    readonly url: string;
    /** Cloudinary public ID for the asset. */
    readonly publicId: string;
    /** Image width in pixels. */
    readonly width: number;
    /** Image height in pixels. */
    readonly height: number;
    /**
     * Duration in seconds for video assets. Undefined for images.
     * Added for SPEC-254 social media pipeline (T-025).
     */
    readonly durationSeconds?: number;
}

/**
 * Options for uploading an image.
 */
export interface UploadOptions {
    /** Raw file buffer. */
    readonly file: Buffer;
    /** Cloudinary folder path (e.g., 'hospeda/prod/accommodations/abc-123'). */
    readonly folder: string;
    /** Custom public ID (filename without folder). If omitted, Cloudinary generates one. */
    readonly publicId?: string;
    /** Tags for the asset. */
    readonly tags?: readonly string[];
    /** Whether to overwrite existing asset at the same public ID. Default: true for signed uploads. */
    readonly overwrite?: boolean;
    /**
     * Optional Cloudinary transformation applied to the upload (e.g. a fixed
     * crop/aspect-ratio preset for Stories, size limits for videos).
     *
     * Typed via `UploadApiOptions['transformation']` so it stays in lockstep
     * with whatever shape the underlying `cloudinary` SDK's own `upload`/
     * `upload_stream` `transformation` param accepts (a string, a single
     * image/video transform object, or an array of either) — rather than
     * re-declaring a parallel type that can drift from the SDK.
     *
     * Purely additive: omitting it preserves current behavior exactly (HOS-65 T-016).
     */
    readonly transformation?: UploadApiOptions['transformation'];
    /**
     * Cloudinary `resource_type` for the upload. Controls whether Cloudinary
     * treats the bytes as an image, a video, or auto-detects the kind.
     *
     * Defaults to `'image'` when omitted, preserving the historical behavior
     * for every existing image caller (backward compatible). Video callers
     * (e.g. the social pipeline's `processVideo`) MUST pass `'video'` so that
     * Cloudinary processes the file as a video and reports video-only metadata
     * such as `duration` (HOS-65 — video upload fix).
     */
    readonly resourceType?: 'image' | 'video' | 'auto';
    /**
     * Optional per-call upload timeout in milliseconds, passed straight
     * through to the Cloudinary SDK's own `timeout` upload option.
     *
     * Omit this to preserve the historical behavior for every existing
     * caller (no explicit per-request timeout, matching the Cloudinary SDK
     * default). Interactive, user-facing upload paths (e.g. the protected
     * entity-upload route) SHOULD set a bounded value so a slow/hanging
     * Cloudinary response fails fast enough for the caller to surface a
     * clean typed JSON error before an upstream reverse-proxy timeout
     * intervenes and returns a non-JSON error body instead (BETA-134).
     *
     * @default undefined (no explicit timeout — Cloudinary SDK default applies)
     */
    readonly timeoutMs?: number;
    /**
     * Cloudinary delivery `type`. Defaults to the public `upload` type. `authenticated`
     * makes the ORIGINAL unreachable without a signed URL, which is how a pending or
     * rejected hosted video stays private (HOS-2033).
     */
    readonly deliveryType?: 'upload' | 'authenticated';
}

/**
 * Options for deleting a single image.
 */
export interface DeleteOptions {
    /** Cloudinary public ID of the asset to delete. */
    readonly publicId: string;
    /**
     * Cloudinary `resource_type` of the asset. Defaults to `'image'`. A video
     * asset is NOT removed unless `'video'` is passed (HOS-2033).
     */
    readonly resourceType?: 'image' | 'video';
    /** Delivery `type` the asset was uploaded with. Defaults to `'upload'` (HOS-2033). */
    readonly deliveryType?: 'upload' | 'authenticated';
}

/**
 * Result of a {@link ImageProvider.delete} call.
 *
 * `wasPresent` discriminates between an asset that existed at delete time
 * (Cloudinary returns `result === 'ok'`) and one that did not (`'not found'`).
 * The delete operation itself is idempotent — both outcomes resolve normally —
 * but callers (notably the admin DELETE route) need to surface the distinction
 * to the client so they can tell "deleted just now" from "already gone".
 *
 * SPEC-078-GAPS GAP-078-154.
 */
export interface DeleteResult {
    /**
     * `true` when the asset existed and was deleted by this call.
     * `false` when Cloudinary reported the asset did not exist (idempotent no-op).
     */
    readonly wasPresent: boolean;
}

/**
 * Options for deleting all images under a prefix.
 */
export interface DeleteByPrefixOptions {
    /** Folder prefix (e.g., 'hospeda/prod/accommodations/abc-123/'). */
    readonly prefix: string;
}

/**
 * Result of a {@link ImageProvider.healthCheck} call.
 *
 * `ok` is the discriminator: `true` means the provider's credentials are
 * valid and the upstream storage API responded successfully; `false` means
 * the check failed for any reason (bad creds, network error, 5xx upstream).
 *
 * `message` is an optional human-readable explanation surfaced to the
 * `/health/media` endpoint when `ok === false`. It MUST NOT include any
 * secret material — the implementation maps SDK errors to safe messages.
 *
 * SPEC-078-GAPS GAP-078-232.
 */
export interface HealthCheckResult {
    /** `true` when the provider successfully authenticated with its backend. */
    readonly ok: boolean;
    /** Optional human-readable description of the failure. Omitted on success. */
    readonly message?: string;
}

/**
 * Provider-agnostic interface for image storage operations.
 *
 * No app or package outside `packages/media` should interact with the
 * underlying storage SDK directly.
 */
export interface ImageProvider {
    upload(options: UploadOptions): Promise<UploadResult>;
    delete(options: DeleteOptions): Promise<DeleteResult>;
    deleteByPrefix(options: DeleteByPrefixOptions): Promise<void>;
    /**
     * Verifies the provider can authenticate with its upstream backend.
     *
     * Implementations MUST use a cheap, side-effect-free operation
     * (e.g. Cloudinary's `api.ping()`) and MUST NOT upload, list, or
     * mutate any asset. Errors are caught and surfaced as `{ok: false}`.
     */
    healthCheck(): Promise<HealthCheckResult>;
}

/**
 * Signed delivery URLs of one hosted video (HOS-2033).
 */
export interface VideoDelivery {
    /** The single hosted rendition (MP4, 720p at most). */
    readonly playbackUrl: string;
    /** Poster frame (JPEG) taken from the video. */
    readonly posterUrl: string;
}

/**
 * Optional capability of a provider that can host video: builds the signed delivery URLs
 * of an asset uploaded with `deliveryType: 'authenticated'`. Kept apart from
 * {@link ImageProvider} so image-only implementations are unaffected (HOS-2033).
 */
export interface VideoDeliveryProvider {
    /**
     * Builds the signed playback and poster URLs of a hosted video. Pure: no network call.
     *
     * @param input.publicId - Provider public id of the video.
     */
    buildVideoDelivery(input: { readonly publicId: string }): VideoDelivery;
}

/**
 * Account usage of the media provider, normalised to the credit model (HOS-2952).
 *
 * Cloudinary bills Free and Plus plans in credits over a rolling 30-day window; storage,
 * bandwidth and transformations all convert into the same credit pool, so the credit
 * figures are the single number that decides when the account hits its cap.
 */
export interface MediaUsageReport {
    /** Credits consumed in the current window. */
    readonly creditsUsed: number;
    /** Credits allowed by the plan. Always greater than zero. */
    readonly creditsLimit: number;
    /** `creditsUsed / creditsLimit * 100`, as reported by the provider when present. */
    readonly usedPercent: number;
    /** Plan name reported by the provider (e.g. `Free`), or `null` when absent. */
    readonly plan: string | null;
    /** When the provider last refreshed these figures (ISO string), or `null` when absent. */
    readonly providerUpdatedAt: string | null;
}

/**
 * Optional capability of a provider that can report its account usage (HOS-2952). Kept apart
 * from {@link ImageProvider} so test doubles and image-only implementations are unaffected.
 */
export interface UsageReportProvider {
    /**
     * Reads the account usage. Read-only: no asset is listed or mutated.
     *
     * @throws When the provider call fails or the response carries no credit figures.
     */
    getUsage(): Promise<MediaUsageReport>;
}

/**
 * Type guard for providers that can report their account usage.
 *
 * @param provider - Any provider.
 */
export function supportsUsageReport<T extends object>(
    provider: T
): provider is T & UsageReportProvider {
    return typeof (provider as Partial<UsageReportProvider>).getUsage === 'function';
}

/**
 * Type guard for providers that can build video delivery URLs.
 *
 * @param provider - Any provider.
 */
export function supportsVideoDelivery<T extends object>(
    provider: T
): provider is T & VideoDeliveryProvider {
    return typeof (provider as Partial<VideoDeliveryProvider>).buildVideoDelivery === 'function';
}
