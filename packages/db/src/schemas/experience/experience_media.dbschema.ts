import type { ImageAttribution } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    index,
    integer,
    jsonb,
    pgEnum,
    pgTable,
    text,
    timestamp,
    uniqueIndex,
    uuid
} from 'drizzle-orm/pg-core';
import { ModerationStatusPgEnum } from '../enums.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { experiences } from './experiences.dbschema.ts';

/**
 * PostgreSQL enum for the visibility state of a single experience media row.
 *
 * - `visible`  — photo is part of the active gallery (or is the featured image).
 * - `archived` — photo was moved out of the gallery and is waiting to be restored.
 *               `is_featured` MUST be false when state is `archived` (enforced by
 *               the extras-carril CHECK constraint).
 *
 * Mirrors `AccommodationMediaStatePgEnum` deliberately. No experience flow archives
 * photos today — the experience plan carries `limits: []`, so there is no
 * downgrade-over-limit remediation like the accommodation one (SPEC-167). The
 * state is modeled anyway so all three verticals share ONE table shape and can
 * therefore share one composition/service implementation instead of diverging
 * (HOS-372 owner decision, 2026-08-02).
 */
export const ExperienceMediaStatePgEnum = pgEnum('experience_media_state_enum', [
    'visible',
    'archived'
]);

/**
 * `experience_media` — relational table for experience listing gallery photos.
 *
 * Replaces the JSONB `experiences.media.gallery` / `media.featuredImage` sub-fields
 * with a proper per-row structure. Videos live in the dedicated `experiences.videos`
 * JSONB column, NOT here: a video is an external YouTube/Vimeo URL, not an uploaded
 * asset, so it cannot be orphaned and gains nothing from a relational row (HOS-372).
 *
 * Why this table exists at all: the upload endpoint persists the FILE immediately but
 * the association used to wait for the form's Save, so an owner who uploaded photos and
 * left without saving lost them while the asset kept billing in Cloudinary. A row per
 * photo is what lets every add/remove/set-featured call persist on its own.
 *
 * Structure mirrors `accommodation_media` exactly, including `state`/`archived_at`.
 *
 * @see packages/db/src/schemas/accommodation/accommodation_media.dbschema.ts
 * @see packages/schemas/src/common/media.schema.ts for the `ImageSchema` this mirrors
 */
export const experienceMedia = pgTable(
    'experience_media',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /**
         * FK to the owning experience listing. ON DELETE CASCADE ensures photo rows are
         * removed by the DATABASE when the listing is hard-deleted — integrity guaranteed
         * by the schema rather than by a check someone has to remember to write.
         */
        experienceId: uuid('experience_id')
            .notNull()
            .references(() => experiences.id, { onDelete: 'cascade' }),
        /**
         * Full public URL of the photo (e.g. a Cloudinary delivery URL or an external
         * CDN URL). Mirrors `ImageSchema.url`. Required — every media row must have a URL.
         */
        url: text('url').notNull(),
        /**
         * Short display caption for the photo (max 100 chars in Zod).
         * Mirrors `ImageSchema.caption`. Nullable because not all uploads include one.
         */
        caption: text('caption'),
        /**
         * Longer description of the photo content (max 300 chars in Zod).
         * Mirrors `ImageSchema.description`. Nullable.
         */
        description: text('description'),
        /**
         * Accessible alt text for `<img alt>` and screen readers.
         * Mirrors `ImageSchema.alt`. Nullable; falls back to caption / listing name.
         */
        alt: text('alt'),
        /**
         * Cloudinary `public_id` for the uploaded asset (e.g. `hospeda/dev/abc123`).
         * Nullable because historic payloads and external URLs (Unsplash, Pexels) do
         * not carry a Cloudinary identifier. Mirrors `ImageSchema.publicId`.
         */
        publicId: text('public_id'),
        /**
         * Optional credits / source metadata (photographer, source URL, license).
         * Stored as JSONB because the attribution object has three optional sub-fields
         * and a relational breakdown would add tables for minimal gain.
         *
         * @see ImageAttributionSchema in packages/schemas/src/common/media.schema.ts
         */
        attribution: jsonb('attribution').$type<ImageAttribution>(),
        /**
         * Content moderation state of the photo.
         * Reuses the existing `ModerationStatusPgEnum` (`PENDING` | `APPROVED` | `REJECTED`).
         * Mirrors `ImageSchema.moderationState`.
         */
        moderationState: ModerationStatusPgEnum('moderation_state').notNull().default('PENDING'),
        /**
         * Visibility state within the listing's media collection.
         * `visible`  → in the active gallery (or is the featured image).
         * `archived` → moved out of the gallery. No experience flow writes this today.
         */
        state: ExperienceMediaStatePgEnum('state').notNull().default('visible'),
        /**
         * When `true` this row is the featured / cover image for the listing.
         * A partial unique index (extras carril) enforces at most one featured row per
         * listing. `is_featured` MUST be false when `state = 'archived'` (enforced by
         * an extras CHECK constraint, not here).
         */
        isFeatured: boolean('is_featured').notNull().default(false),
        /** A replacement awaiting a review, separate from the published cover. */
        isCoverProposal: boolean('is_cover_proposal').notNull().default(false),
        /**
         * 0-based display order within the active gallery.
         * Higher values appear later. The service layer keeps these dense and
         * consistent after inserts / deletions.
         */
        sortOrder: integer('sort_order').notNull(),
        /**
         * Timestamp set when the photo is moved to `state = 'archived'`.
         * Null while the photo is `visible`.
         */
        archivedAt: timestamp('archived_at', { withTimezone: true }),
        /**
         * User who loaded the photo (HOS-4145). Null for photos loaded before the column
         * existed ("no data"), or when that user was deleted. Internal: never public.
         */
        uploadedById: uuid('uploaded_by_id').references(() => users.id, { onDelete: 'set null' }),
        /** Staff member who last approved or rejected the photo. Internal: never public. */
        reviewedById: uuid('reviewed_by_id').references(() => users.id, { onDelete: 'set null' }),
        /** Instant of the last review decision. Internal: never public. */
        reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
        /** Why the photo was rejected. Internal: never public. */
        rejectionReason: text('rejection_reason'),
        // -------------------------------------------------------------------------
        // Standard audit / lifecycle columns
        // -------------------------------------------------------------------------
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        /** Set by PB12 (and PB9) in the purge transaction: the remote copy (storage asset / provider grant) is deleted after the commit and the row is removed once the remote side confirms; a marked row is never shown (its listing is PURGED). Retried daily by the V6.6 run (AC:V6:30). */
        remoteDeletionPendingAt: timestamp('remote_deletion_pending_at', { withTimezone: true })
    },
    (table) => ({
        coverProposal: uniqueIndex('experience_media_cover_proposal_idx')
            .on(table.experienceId)
            .where(sql`is_cover_proposal AND moderation_state = 'PENDING' AND deleted_at IS NULL`),
        /** Index for fetching all media belonging to one listing (the dominant query). */
        experienceMedia_experienceId_idx: index('experienceMedia_experienceId_idx').on(
            table.experienceId
        ),
        /** Index to filter quickly by state (visible vs archived gallery reads). */
        experienceMedia_state_idx: index('experienceMedia_state_idx').on(table.state),
        /** Index to quickly locate the featured photo for a given listing. */
        experienceMedia_isFeatured_idx: index('experienceMedia_isFeatured_idx').on(
            table.isFeatured
        ),
        /** Composite index for the canonical gallery-read query: listing + state + order. */
        experienceMedia_experienceId_state_sortOrder_idx: index(
            'experienceMedia_experienceId_state_sortOrder_idx'
        ).on(table.experienceId, table.state, table.sortOrder),
        /** Soft-delete filter index. */
        experienceMedia_deletedAt_idx: index('experienceMedia_deletedAt_idx').on(table.deletedAt),
        /** Partial index of the photo review queue: visible, live, PENDING rows by age (HOS-4145). */
        experienceMedia_pendingReview_idx: index('experienceMedia_pendingReview_idx')
            .on(table.createdAt)
            .where(sql`moderation_state = 'PENDING' AND deleted_at IS NULL AND state = 'visible'`)
    })
);

/**
 * Drizzle relations for `experience_media`.
 *
 * Each media row belongs to exactly one experience listing.
 */
export const experienceMediaRelations = relations(experienceMedia, ({ one }) => ({
    experience: one(experiences, {
        fields: [experienceMedia.experienceId],
        references: [experiences.id]
    })
}));

/**
 * Type inferred from the Drizzle table definition for SELECT queries.
 * Use this instead of a manual interface — it always stays in sync with the schema.
 */
export type SelectExperienceMedia = typeof experienceMedia.$inferSelect;

/**
 * Type inferred from the Drizzle table definition for INSERT queries.
 * Use this instead of a manual interface — it always stays in sync with the schema.
 */
export type InsertExperienceMedia = typeof experienceMedia.$inferInsert;
