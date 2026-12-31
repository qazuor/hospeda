import type { ImageAttribution } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    check,
    foreignKey,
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
import { accommodations } from './accommodation.dbschema.ts';
import { accommodationCommonAreas } from './accommodation_common_area.dbschema.ts';
import { accommodationUnitGroups } from './accommodation_unit_group.dbschema.ts';

/**
 * PostgreSQL enum for the visibility state of a single accommodation media row.
 *
 * - `visible`  — photo is part of the active gallery (or is the featured image).
 * - `archived` — photo was moved out of the gallery (e.g. plan downgrade over-limit)
 *               and is waiting to be restored. `is_featured` MUST be false when
 *               state is `archived` (enforced by extras T-003 CHECK constraint).
 *
 * Defined as a literal tuple (not backed by a TypeScript enum in @repo/schemas)
 * because these values are internal to the DB layer and the media-state concept
 * does not need to be exposed via Zod nativeEnum. Follows the same pattern as
 * `ExternalReputationFetchStatusPgEnum` in enums.dbschema.ts.
 */
export const AccommodationMediaStatePgEnum = pgEnum('accommodation_media_state_enum', [
    'visible',
    'archived'
]);

/**
 * `accommodation_media` — relational table for accommodation gallery photos.
 *
 * Replaces the JSONB `accommodations.media.gallery`, `media.featuredImage`, and
 * `media.archivedGallery` sub-fields with a proper per-row structure. Videos
 * remain in the existing `accommodations.media` JSONB column (D1 decision).
 *
 * Key design decisions (locked, see SPEC-204):
 * - D1: this table holds gallery + archived + featured only. Videos stay in JSONB.
 * - D2: state is modeled as `state` enum + `is_featured` boolean, not a 3-way enum.
 * - D3: uuid PK per photo; `sort_order` tracks gallery order; `archived_at` enables
 *       FIFO restore when a host re-upgrades above the photo cap.
 * - The partial unique index on `is_featured` and the CHECK(`is_featured ⇒ NOT archived`)
 *   are added via the extras carril (T-003) — they are NOT defined here.
 *
 * @see packages/db/src/migrations/extras/ for T-003 DB-level invariants
 * @see packages/schemas/src/common/media.schema.ts for the `ImageSchema` this mirrors
 */
export const accommodationMedia = pgTable(
    'accommodation_media',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        /**
         * FK to the owning accommodation. ON DELETE CASCADE ensures photo rows are
         * removed automatically when the accommodation is hard-deleted.
         */
        accommodationId: uuid('accommodation_id')
            .notNull()
            .references(() => accommodations.id, { onDelete: 'cascade' }),
        /**
         * HOS-55: the unit group the photo belongs to, or NULL. With both owner columns
         * NULL the photo is of the listing itself, which is every photo of a common one.
         * Its FK is `NO ACTION`: a cascade would delete the row before the remote copy.
         */
        unitGroupId: uuid('unit_group_id'),
        /** HOS-55: the common area the photo belongs to, or NULL. Same FK rule. */
        commonAreaId: uuid('common_area_id'),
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
         * Mirrors `ImageSchema.alt`. Nullable; falls back to caption / accommodation name.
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
         * (`photographer`, `sourceUrl`, `license`) and a relational breakdown would add
         * tables for minimal gain. Mirrors `ImageSchema.attribution`.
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
         * Visibility state within the accommodation's media collection.
         * `visible`  → in the active gallery (or is the featured image).
         * `archived` → moved out of the gallery (downgrade over-limit); restored on upgrade.
         */
        state: AccommodationMediaStatePgEnum('state').notNull().default('visible'),
        /**
         * When `true` this row is the featured / cover image for the accommodation.
         * A partial unique index (T-003 extras) enforces at most one featured row per
         * accommodation. `is_featured` MUST be false when `state = 'archived'` (enforced
         * by a T-003 CHECK constraint, not here).
         */
        isFeatured: boolean('is_featured').notNull().default(false),
        /** A replacement awaiting a review, separate from the published cover. */
        isCoverProposal: boolean('is_cover_proposal').notNull().default(false),
        /**
         * 0-based display order within the active gallery.
         * Higher values appear later. The model layer is responsible for keeping
         * sort_order values dense and consistent after inserts / deletions.
         */
        sortOrder: integer('sort_order').notNull(),
        /**
         * Timestamp set when the photo is moved to `state = 'archived'`.
         * Used for FIFO ordering when restoring photos on plan re-upgrade.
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
        // Standard audit / lifecycle columns (matches accommodation_faq pattern)
        // -------------------------------------------------------------------------
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        /** Set by PB12 (and PB9) in the purge transaction: the remote copy (storage asset / provider grant) is deleted after the commit and the row is removed once the remote side confirms; a marked row is never shown (its listing is PURGED). Retried daily by the V6.6 run (AC:V6:30). */
        remoteDeletionPendingAt: timestamp('remote_deletion_pending_at', { withTimezone: true })
    },
    (table) => ({
        coverProposal: uniqueIndex('accommodation_media_cover_proposal_idx')
            .on(table.accommodationId)
            .where(sql`is_cover_proposal AND moderation_state = 'PENDING' AND deleted_at IS NULL`),
        accommodationMedia_unitGroupId_accommodationId_fk: foreignKey({
            name: 'accommodationMedia_unitGroupId_accommodationId_fk',
            columns: [table.unitGroupId, table.accommodationId],
            foreignColumns: [accommodationUnitGroups.id, accommodationUnitGroups.accommodationId]
        }).onDelete('no action'),
        accommodationMedia_commonAreaId_accommodationId_fk: foreignKey({
            name: 'accommodationMedia_commonAreaId_accommodationId_fk',
            columns: [table.commonAreaId, table.accommodationId],
            foreignColumns: [accommodationCommonAreas.id, accommodationCommonAreas.accommodationId]
        }).onDelete('no action'),
        accommodation_media_single_owner: check(
            'accommodation_media_single_owner',
            sql`num_nonnulls(${table.unitGroupId}, ${table.commonAreaId}) <= 1`
        ),
        /** The cover of a listing never shows a single unit group (AC-3.6). */
        accommodation_media_group_not_cover: check(
            'accommodation_media_group_not_cover',
            sql`NOT (${table.isFeatured} AND ${table.unitGroupId} IS NOT NULL)`
        ),
        /** Index for fetching all media belonging to one accommodation (the dominant query). */
        accommodationMedia_accommodationId_idx: index('accommodationMedia_accommodationId_idx').on(
            table.accommodationId
        ),
        /** Index to filter quickly by state (visible vs archived gallery reads). */
        accommodationMedia_state_idx: index('accommodationMedia_state_idx').on(table.state),
        /** Index to quickly locate the featured photo for a given accommodation. */
        accommodationMedia_isFeatured_idx: index('accommodationMedia_isFeatured_idx').on(
            table.isFeatured
        ),
        /** Composite index for the canonical gallery-read query: accommodation + state + order. */
        accommodationMedia_accommodationId_state_sortOrder_idx: index(
            'accommodationMedia_accommodationId_state_sortOrder_idx'
        ).on(table.accommodationId, table.state, table.sortOrder),
        /** Soft-delete filter index. */
        accommodationMedia_deletedAt_idx: index('accommodationMedia_deletedAt_idx').on(
            table.deletedAt
        ),
        /** Partial index of the photo review queue: visible, live, PENDING rows by age (HOS-4145). */
        accommodationMedia_pendingReview_idx: index('accommodationMedia_pendingReview_idx')
            .on(table.createdAt)
            .where(sql`moderation_state = 'PENDING' AND deleted_at IS NULL AND state = 'visible'`)
    })
);

/**
 * Drizzle relations for `accommodation_media`.
 *
 * Each media row belongs to exactly one accommodation. The inverse (`many`) side
 * is wired in `accommodations.dbschema.ts` separately (T-001 scope excludes
 * modifying `accommodation.dbschema.ts`).
 */
export const accommodationMediaRelations = relations(accommodationMedia, ({ one }) => ({
    accommodation: one(accommodations, {
        fields: [accommodationMedia.accommodationId],
        references: [accommodations.id]
    })
}));

/**
 * Type inferred from the Drizzle table definition for SELECT queries.
 * Use this instead of a manual interface — it always stays in sync with the schema.
 */
export type SelectAccommodationMedia = typeof accommodationMedia.$inferSelect;

/**
 * Type inferred from the Drizzle table definition for INSERT queries.
 * Use this instead of a manual interface — it always stays in sync with the schema.
 */
export type InsertAccommodationMedia = typeof accommodationMedia.$inferInsert;
