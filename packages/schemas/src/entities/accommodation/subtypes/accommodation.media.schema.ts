import { z } from 'zod';
import {
    PlanGalleryCapSchema,
    PreviousFeaturedOutcomeSchema
} from '../../../common/featured-media.schema.js';
import { AccommodationIdSchema, AccommodationMediaIdSchema } from '../../../common/id.schema.js';
import { ImageAttributionSchema, mediaAssetUrl } from '../../../common/media.schema.js';
import { ModerationStatusEnumSchema } from '../../../enums/index.js';

/**
 * Enum schema for the visibility state of a single accommodation media row.
 *
 * - `visible`  — photo is part of the active gallery (or is the featured image).
 * - `archived` — photo was moved out of the gallery (e.g. plan downgrade over-limit).
 *
 * Mirrors the `AccommodationMediaStatePgEnum` values defined in the DB layer
 * (`packages/db/src/schemas/accommodation/accommodation_media.dbschema.ts`).
 */
export const AccommodationMediaStateSchema = z.enum(['visible', 'archived'], {
    message: 'zodError.accommodation.media.state.invalid'
});
export type AccommodationMediaState = z.infer<typeof AccommodationMediaStateSchema>;

/**
 * Zod schema for a single row in the `accommodation_media` table.
 *
 * Mirrors `ImageSchema` fields from `packages/schemas/src/common/media.schema.ts`
 * EXACTLY, plus the relational + state columns added by SPEC-204.
 *
 * Key design notes (locked decisions):
 * - D1: this entity covers gallery + archived + featured photos only. Videos stay
 *       in the `accommodations.media` JSONB column.
 * - D2: visibility is `state` enum + `isFeatured` boolean (not a 3-way kind enum).
 * - `attribution` is stored as a nullable JSONB object in Postgres — modeled here
 *   as `ImageAttributionSchema.nullable()` to align with the DB column type.
 * - Audit columns (`createdAt`, `updatedAt`, `deletedAt`) use `z.coerce.date()` to
 *   accept both Date objects and ISO strings (pg driver may return either).
 * - `createdById`, `updatedById`, `deletedById` are NOT present — the
 *   `accommodation_media` table does not have those columns, unlike the parent
 *   `accommodations` table. Do NOT spread `BaseAuditFields` here.
 *
 * @see packages/db/src/schemas/accommodation/accommodation_media.dbschema.ts
 * @see packages/schemas/src/common/media.schema.ts — `ImageSchema` (the media-item shape)
 */
export const AccommodationMediaSchema = z.object({
    // ── Identity & ownership ──────────────────────────────────────────────────
    /** UUID primary key for this media row. */
    id: AccommodationMediaIdSchema,
    /** UUID of the parent accommodation (FK → accommodations.id). */
    accommodationId: AccommodationIdSchema,

    // ── Image fields (mirrors ImageSchema EXACTLY) ────────────────────────────
    /**
     * Full public URL of the photo (Cloudinary delivery URL or external CDN).
     * Required — every media row must have a URL.
     */
    url: mediaAssetUrl('zodError.common.media.image.url.invalid'),
    /**
     * Short display caption (max 100 chars in Zod).
     * Nullable/optional — not all uploads include a caption.
     */
    caption: z
        .string()
        .min(3, { message: 'zodError.common.media.image.caption.min' })
        .max(100, { message: 'zodError.common.media.image.caption.max' })
        .nullable()
        .optional(),
    /**
     * Longer description of photo content (max 300 chars).
     * Nullable/optional.
     */
    description: z
        .string()
        .min(10, { message: 'zodError.common.media.image.description.min' })
        .max(300, { message: 'zodError.common.media.image.description.max' })
        .nullable()
        .optional(),
    /**
     * Accessible alt text for `<img alt>` and screen readers.
     * Optional; falls back to caption / accommodation name at render time.
     */
    alt: z
        .string()
        .min(1, { message: 'zodError.common.media.image.alt.min' })
        .max(200, { message: 'zodError.common.media.image.alt.max' })
        .nullable()
        .optional(),
    /**
     * Cloudinary `public_id` (e.g. `hospeda/dev/abc123`).
     * Optional — historic payloads and external URLs do not carry a Cloudinary id.
     */
    publicId: z
        .string()
        .min(1, { message: 'zodError.common.media.image.publicId.min' })
        .nullable()
        .optional(),
    /**
     * Optional credits/source metadata (photographer, sourceUrl, license).
     * Nullable because the DB column is JSONB nullable.
     */
    attribution: ImageAttributionSchema.nullable().optional(),
    /**
     * Content moderation state: `PENDING` | `APPROVED` | `REJECTED`.
     * Reuses `ModerationStatusEnumSchema` from `@repo/schemas`.
     */
    moderationState: ModerationStatusEnumSchema,
    rejectionReason: z.string().nullable().optional(),

    // ── Media-row state ───────────────────────────────────────────────────────
    /**
     * Visibility state within the accommodation media collection.
     * `visible` = active gallery; `archived` = moved out on plan downgrade.
     */
    state: AccommodationMediaStateSchema,
    /**
     * When `true` this row is the featured / cover image for the accommodation.
     * At most one non-deleted row per accommodation can be featured (enforced by
     * a partial unique index in the DB extras carril, T-003).
     */
    isFeatured: z.boolean(),
    isCoverProposal: z.boolean().optional(),
    /**
     * 0-based display order within the active gallery. Lower = appears first.
     */
    sortOrder: z.number().int({ message: 'zodError.accommodation.media.sortOrder.int' }),
    /**
     * Timestamp set when the photo is moved to `state = 'archived'`.
     * Null while the photo is visible. Used for FIFO restore ordering.
     */
    archivedAt: z.coerce.date().nullable().optional(),

    // ── Audit columns (no *ById — this table omits them) ─────────────────────
    /** Row creation timestamp (set by the DB, coerced from pg driver output). */
    createdAt: z.coerce.date({ message: 'zodError.common.createdAt.required' }),
    /** Row last-update timestamp. */
    updatedAt: z.coerce.date({ message: 'zodError.common.updatedAt.required' }),
    /**
     * Soft-delete timestamp. Null while the row is active.
     * Rows with a non-null `deletedAt` are excluded from all finder queries.
     */
    deletedAt: z.coerce.date().nullable().optional()
});

/**
 * Type inferred from `AccommodationMediaSchema`.
 *
 * Structurally compatible with `SelectAccommodationMedia` (the Drizzle-inferred type)
 * so the model generic `BaseModelImpl<AccommodationMedia>` typechecks without casts.
 */
export type AccommodationMedia = z.infer<typeof AccommodationMediaSchema>;

// ----------------------------------------------------------------------------
// Command Input Schemas (SPEC-204 granular gallery endpoints)
// ----------------------------------------------------------------------------

/**
 * Input payload for adding a single photo to an accommodation gallery.
 *
 * This is a URL-receiver schema: the upload to Cloudinary has already happened
 * via `POST /api/v1/admin/media/upload`. This endpoint registers the already-
 * uploaded URL as a new `accommodation_media` row.
 *
 * Server-controlled fields are intentionally EXCLUDED from the input:
 * - `id`               — generated by the DB
 * - `accommodationId`  — comes from the URL param `/:id`
 * - `sortOrder`        — computed as max(visible sortOrder) + 1 (append to end)
 * - `isFeatured`       — never client-settable. This payload always produces a
 *                        gallery row; the cover is created by the dedicated
 *                        featured endpoint, which decides it server-side
 *                        (HOS-803), and promotion of an existing row is its own
 *                        endpoint again.
 * - `state`            — always `'visible'` on create
 * - `archivedAt`       — null on create (set when archiving)
 * - Audit timestamps   — set by the DB
 */
export const AccommodationMediaAddPayloadSchema = z.object({
    /**
     * Full public URL of the photo (Cloudinary delivery URL or external CDN).
     * Required — the upload endpoint returns this URL before this call is made.
     */
    url: mediaAssetUrl('zodError.common.media.image.url.invalid'),
    /**
     * Cloudinary `public_id` (e.g. `hospeda/dev/abc123`).
     * Optional — historic or external-URL payloads may not carry one.
     */
    publicId: z.string().min(1, { message: 'zodError.common.media.image.publicId.min' }).optional(),
    /**
     * Short display caption (max 100 chars).
     * Optional — not all photos include a caption.
     */
    caption: z
        .string()
        .min(3, { message: 'zodError.common.media.image.caption.min' })
        .max(100, { message: 'zodError.common.media.image.caption.max' })
        .optional(),
    /**
     * Longer description of photo content (max 300 chars).
     * Optional.
     */
    description: z
        .string()
        .min(10, { message: 'zodError.common.media.image.description.min' })
        .max(300, { message: 'zodError.common.media.image.description.max' })
        .optional(),
    /**
     * Accessible alt text for `<img alt>` and screen readers.
     * Optional; falls back to caption / accommodation name at render time.
     */
    alt: z
        .string()
        .min(1, { message: 'zodError.common.media.image.alt.min' })
        .max(200, { message: 'zodError.common.media.image.alt.max' })
        .optional(),
    /**
     * Optional credits/source metadata (photographer, sourceUrl, license).
     */
    attribution: ImageAttributionSchema.nullable().optional(),
    /**
     * Content moderation state.
     * HONORED ONLY on admin/internal paths. The owner (protected) media
     * routes IGNORE it (HOS-2597): the server decides — only a URL uploaded
     * through the platform's own upload flow into the listing's Cloudinary
     * folder is accepted, and the service default then yields `APPROVED`
     * (`PENDING` inside an ACC_15 scope).
     */
    moderationState: ModerationStatusEnumSchema.optional(),
    /** The common area of the complex or hotel the photo shows (HOS-55). */
    commonAreaId: z
        .uuid({ message: 'zodError.accommodation.media.commonAreaId.invalid' })
        .optional()
});

/**
 * Payload for adding a photo that is the cover from the start. It takes no common area: the
 * photo gets one afterwards, by editing it.
 */
export const AccommodationCoverAddPayloadSchema = AccommodationMediaAddPayloadSchema.omit({
    commonAreaId: true
});

/** Inferred type for the add-media payload. */
export type AccommodationMediaAddPayload = z.infer<typeof AccommodationMediaAddPayloadSchema>;

/**
 * Full service input for `AccommodationService.addMedia`.
 * Combines the URL param `accommodationId` with the photo payload.
 */
export const AccommodationMediaAddInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /** Photo payload received from the caller. */
    media: AccommodationMediaAddPayloadSchema
});

/** Inferred type for the full add-media service input. */
export type AccommodationMediaAddInput = z.infer<typeof AccommodationMediaAddInputSchema>;

// ----------------------------------------------------------------------------
// Born-featured cover upload (HOS-803)
// ----------------------------------------------------------------------------

/**
 * Full service input for `AccommodationService.addFeaturedMedia`.
 *
 * The photo payload is the SAME one `addMedia` accepts — a cover differs from a
 * gallery photo in what the server does with it, not in what the client sends.
 * Reusing the payload verbatim is what keeps `isFeatured` unreachable from a
 * request body: the caller never states the outcome, the endpoint does.
 *
 * `planGalleryCap` is the exception and is deliberately NOT part of the HTTP
 * body schema (`AccommodationMediaAddPayloadSchema`). It lives one level up,
 * where only the route can populate it from the entitlement context.
 */
export const AccommodationFeaturedMediaAddInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /** Photo payload received from the caller — identical to add-media. */
    media: AccommodationCoverAddPayloadSchema,
    /**
     * The owner's plan photo allowance, resolved server-side by the route.
     * Never client-supplied. Omitted for actors with no plan cap (staff).
     */
    planGalleryCap: PlanGalleryCapSchema
});

/** Inferred type for the featured-media service input. */
export type AccommodationFeaturedMediaAddInput = z.infer<
    typeof AccommodationFeaturedMediaAddInputSchema
>;

/**
 * Response shape for the born-featured cover endpoint.
 *
 * Carries `previousFeatured` alongside the created row because a cover upload
 * changes TWO rows: the one created, and the one it replaced, which is
 * soft-deleted in the same transaction. Naming the deleted id is what lets a
 * client holding that row learn it is gone instead of keeping it on screen.
 */
export const AccommodationFeaturedMediaAddOutputSchema = z.object({
    /** The newly created row, already featured. */
    media: AccommodationMediaSchema,
    /** The cover this one replaced and deleted, or `null` when there was none. */
    previousFeatured: PreviousFeaturedOutcomeSchema.nullable()
});

/** Inferred type for the featured-media response. */
export type AccommodationFeaturedMediaAddOutput = z.infer<
    typeof AccommodationFeaturedMediaAddOutputSchema
>;

// ----------------------------------------------------------------------------
// Command Output Schemas (SPEC-204 granular gallery endpoints)
// ----------------------------------------------------------------------------

/**
 * Single-row output schema for add-media / update-media / get-media-by-id responses.
 * Wraps the created/updated `AccommodationMedia` row in a `media` key, mirroring
 * the `{ faq: ... }` envelope used by FAQ endpoints.
 */
export const AccommodationMediaSingleOutputSchema = z.object({
    media: AccommodationMediaSchema
});

/** Inferred type for a single-media response. */
export type AccommodationMediaSingleOutput = z.infer<typeof AccommodationMediaSingleOutputSchema>;

/**
 * List output schema for `GET /:id/media` responses.
 * Wraps an ordered array of `AccommodationMedia` rows in a `media` key, mirroring
 * the `{ faqs: [...] }` envelope used by FAQ list endpoints.
 */
export const AccommodationMediaListOutputSchema = z.object({
    media: z.array(AccommodationMediaSchema)
});

/** Inferred type for a media list response. */
export type AccommodationMediaListOutput = z.infer<typeof AccommodationMediaListOutputSchema>;

// ----------------------------------------------------------------------------
// Remove Input Schema (SPEC-204 T-018)
// ----------------------------------------------------------------------------

/**
 * Service input schema for removing a single media row from an accommodation gallery.
 * The row is soft-deleted and the remaining visible rows are resequenced.
 */
export const AccommodationMediaRemoveInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /** UUID of the media row to remove (from URL param `/:mediaId`). */
    mediaId: AccommodationMediaIdSchema
});

/** Inferred type for the remove-media service input. */
export type AccommodationMediaRemoveInput = z.infer<typeof AccommodationMediaRemoveInputSchema>;

// ----------------------------------------------------------------------------
// Reorder Input Schema (SPEC-204 T-019)
// ----------------------------------------------------------------------------

/**
 * HTTP payload schema for `PATCH /:id/media/reorder`.
 * The caller supplies the full ordered list of visible media UUIDs; the service
 * validates that this set matches the current visible rows exactly and then
 * applies the new `sortOrder` positions.
 */
export const AccommodationMediaReorderPayloadSchema = z.object({
    /**
     * Ordered array of `accommodation_media` UUIDs.
     * Must contain exactly the same IDs as the current visible rows — no extras,
     * no missing entries. The service rejects any mismatch with `VALIDATION_ERROR`.
     */
    orderedIds: z
        .array(AccommodationMediaIdSchema, {
            message: 'zodError.accommodation.media.reorder.orderedIds.invalid'
        })
        .min(1, { message: 'zodError.accommodation.media.reorder.orderedIds.min' })
});

/** Inferred type for the reorder payload. */
export type AccommodationMediaReorderPayload = z.infer<
    typeof AccommodationMediaReorderPayloadSchema
>;

/**
 * Service input schema for reordering an accommodation's gallery (SPEC-204 T-019).
 * Combines the URL param `accommodationId` with the ordered-ids payload.
 */
export const AccommodationMediaReorderInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /** Ordered array of visible media UUIDs. */
    orderedIds: AccommodationMediaReorderPayloadSchema.shape.orderedIds
});

/** Inferred type for the reorder service input. */
export type AccommodationMediaReorderInput = z.infer<typeof AccommodationMediaReorderInputSchema>;

// ----------------------------------------------------------------------------
// List Input Schema (SPEC-204 — GET /:id/media)
// ----------------------------------------------------------------------------

/**
 * Service input schema for listing an accommodation's media rows.
 * Supports an optional `state` filter (defaults to `'visible'`).
 */
export const AccommodationMediaListInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /**
     * Visibility state filter.
     * Defaults to `'visible'` (active gallery photos).
     * Pass `'archived'` to list photos moved out of the gallery.
     */
    state: AccommodationMediaStateSchema.optional()
});

/** Inferred type for the list-media service input. */
export type AccommodationMediaListInput = z.infer<typeof AccommodationMediaListInputSchema>;

// ----------------------------------------------------------------------------
// Set Featured Input Schema (SPEC-204 T-020)
// ----------------------------------------------------------------------------

/**
 * Service input schema for setting the featured photo of an accommodation.
 *
 * Targets a specific `accommodation_media` row by ID and promotes it to
 * `is_featured = true`. The previous featured row (if any) is cleared in the
 * same transaction.
 *
 * DB invariants enforced (018-accommodation-media.constraints.sql):
 * - At most ONE featured row per accommodation (partial unique index).
 * - A featured photo can never be `state = 'archived'` (CHECK constraint).
 * The service validates that the target row is `state = 'visible'` before
 * writing to avoid tripping the CHECK constraint.
 */
export const AccommodationMediaSetFeaturedInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /** UUID of the media row to promote as featured (from URL param `/:mediaId`). */
    mediaId: AccommodationMediaIdSchema
});

/** Inferred type for the set-featured service input. */
export type AccommodationMediaSetFeaturedInput = z.infer<
    typeof AccommodationMediaSetFeaturedInputSchema
>;

// ----------------------------------------------------------------------------
// Archive Photo Input Schema (SPEC-204 T-021a)
// ----------------------------------------------------------------------------

/**
 * Service input schema for archiving a single accommodation photo.
 *
 * Flips `state = 'archived'` and sets `archivedAt = NOW()` on the target row.
 * A FEATURED photo cannot be archived — the DB CHECK constraint enforces
 * `NOT (is_featured AND state = 'archived')`. The service rejects the request
 * before reaching the DB when `isFeatured = true`.
 */
export const AccommodationMediaArchiveInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /** UUID of the media row to archive (from URL param `/:mediaId`). */
    mediaId: AccommodationMediaIdSchema
});

/** Inferred type for the archive-media service input. */
export type AccommodationMediaArchiveInput = z.infer<typeof AccommodationMediaArchiveInputSchema>;

// ----------------------------------------------------------------------------
// Restore Photo Input Schema (SPEC-204 T-021b)
// ----------------------------------------------------------------------------

/**
 * Service input schema for restoring an archived accommodation photo.
 *
 * Flips `state = 'visible'`, clears `archivedAt = NULL`, and appends the row at
 * the END of the current visible gallery (`sortOrder = max visible + 1`).
 */
export const AccommodationMediaRestoreInputSchema = z.object({
    /** UUID of the parent accommodation (from URL param `/:id`). */
    accommodationId: AccommodationIdSchema,
    /** UUID of the archived media row to restore (from URL param `/:mediaId`). */
    mediaId: AccommodationMediaIdSchema
});

/** Inferred type for the restore-media service input. */
export type AccommodationMediaRestoreInput = z.infer<typeof AccommodationMediaRestoreInputSchema>;

// ----------------------------------------------------------------------------
// Update Text Metadata Input Schema (HOS-388 — PATCH /:id/media/:mediaId)
// ----------------------------------------------------------------------------

/**
 * HTTP payload schema for `PATCH /:id/media/:mediaId`.
 *
 * Lets an owner correct the text metadata of an already-uploaded photo without
 * deleting and re-uploading it (burns a second Cloudinary asset, loses the
 * photo's gallery position — previously the ONLY way to fix an `alt` typo).
 * Only these four text fields and the common area are editable — `url`, `publicId`,
 * `moderationState`, `state`, `isFeatured`, `sortOrder`, and `accommodationId`
 * are server-controlled and intentionally absent, so extra keys in the body
 * cannot smuggle them through (Zod strips unknown keys on a plain `z.object()`).
 *
 * All of them are NULLABLE as well as optional:
 * - omitted (`undefined`) → leave the existing column value untouched.
 * - `null` → explicitly CLEAR the column (half of "correct a mistake").
 * - a value → replace the column (same min/max as `AccommodationMediaAddPayloadSchema`).
 *
 * NO `.refine()` here on purpose (Zod 4 gotcha): `.refine()` returns a
 * `ZodEffects` wrapper whose `.shape` is inaccessible, so it can never again be
 * `.pick()`/`.omit()`/`.partial()`'d — and `AccommodationMediaUpdateInputSchema`
 * below needs this object's `.shape` to build the combined service input. The
 * "at least one field present" rule is refined on that INPUT schema instead.
 */
export const AccommodationMediaUpdatePayloadSchema = z.object({
    /** Short display caption (max 100 chars). `null` clears it; omit to leave unchanged. */
    caption: z
        .string()
        .min(3, { message: 'zodError.common.media.image.caption.min' })
        .max(100, { message: 'zodError.common.media.image.caption.max' })
        .nullable()
        .optional(),
    /** Longer photo description (max 300 chars). `null` clears it; omit to leave unchanged. */
    description: z
        .string()
        .min(10, { message: 'zodError.common.media.image.description.min' })
        .max(300, { message: 'zodError.common.media.image.description.max' })
        .nullable()
        .optional(),
    /** Accessible alt text. `null` clears it; omit to leave unchanged. */
    alt: z
        .string()
        .min(1, { message: 'zodError.common.media.image.alt.min' })
        .max(200, { message: 'zodError.common.media.image.alt.max' })
        .nullable()
        .optional(),
    /** Optional credits/source metadata. `null` clears it; omit to leave unchanged. */
    attribution: ImageAttributionSchema.nullable().optional(),
    /** The common area the photo shows (HOS-55). `null` takes it off; omit to leave unchanged. */
    commonAreaId: z
        .uuid({ message: 'zodError.accommodation.media.commonAreaId.invalid' })
        .nullable()
        .optional()
});

/** Inferred type for the update-media HTTP payload. */
export type AccommodationMediaUpdatePayload = z.infer<typeof AccommodationMediaUpdatePayloadSchema>;

/**
 * Service input schema for `AccommodationService.updateMedia`.
 *
 * Combines the URL params (`accommodationId`, `mediaId`) with the payload
 * fields spread from `AccommodationMediaUpdatePayloadSchema.shape`, then adds
 * the cross-field rule the flat payload schema cannot express alone: at least
 * one of them must be present (`!== undefined` — `null` counts
 * as present, since clearing a field is a real edit). A body with all the
 * fields omitted is a no-op PATCH, rejected as `VALIDATION_ERROR` instead of
 * silently returning 200. This is the "refined, exported separately" schema
 * referenced in the payload schema's JSDoc above — refine lives HERE so the
 * reusable base payload schema stays un-refined.
 */
export const AccommodationMediaUpdateInputSchema = z
    .object({
        /** UUID of the parent accommodation (from URL param `/:id`). */
        accommodationId: AccommodationIdSchema,
        /** UUID of the media row to update (from URL param `/:mediaId`). */
        mediaId: AccommodationMediaIdSchema,
        ...AccommodationMediaUpdatePayloadSchema.shape
    })
    .refine(
        (data) =>
            data.caption !== undefined ||
            data.description !== undefined ||
            data.alt !== undefined ||
            data.attribution !== undefined ||
            data.commonAreaId !== undefined,
        { message: 'zodError.accommodation.media.update.atLeastOneField' }
    );

/** Inferred type for the update-media service input. */
export type AccommodationMediaUpdateInput = z.infer<typeof AccommodationMediaUpdateInputSchema>;
