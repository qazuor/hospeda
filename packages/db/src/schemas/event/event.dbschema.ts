import type {
    AdminInfoType,
    ContactInfo,
    EventDate,
    EventPrice,
    I18nText,
    Media,
    Seo,
    SeoI18n,
    TranslationMeta
} from '@repo/schemas';
import { relations } from 'drizzle-orm';
import {
    type AnyPgColumn,
    boolean,
    index,
    jsonb,
    pgTable,
    text,
    timestamp,
    uuid
} from 'drizzle-orm/pg-core';
import { destinations } from '../destination/destination.dbschema.ts';
import {
    EventCategoryPgEnum,
    LifecycleStatusPgEnum,
    ModerationStatusPgEnum,
    VisibilityPgEnum
} from '../enums.dbschema.ts';
import { rEntityTag } from '../tag/r_entity_tag.dbschema.ts';
import { users } from '../user/user.dbschema.ts';
import { eventLocations } from './event_location.dbschema.ts';
import { eventMedia } from './event_media.dbschema.ts';
import { eventOrganizers } from './event_organizer.dbschema.ts';

export const events = pgTable(
    'events',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        slug: text('slug').notNull().unique(),
        name: text('name').notNull(),
        summary: text('summary').notNull(),
        description: text('description'),
        // SPEC-212: I18nText columns for multi-language content
        nameI18n: jsonb('name_i18n').$type<I18nText>(),
        summaryI18n: jsonb('summary_i18n').$type<I18nText>(),
        descriptionI18n: jsonb('description_i18n').$type<I18nText>(),
        translationMeta: jsonb('translation_meta').$type<TranslationMeta>().default({}),
        media: jsonb('media').$type<Media>(),
        category: EventCategoryPgEnum('category').notNull(),
        date: jsonb('date').$type<EventDate>().notNull(),
        authorId: uuid('author_id')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        locationId: uuid('location_id').references(() => eventLocations.id, {
            onDelete: 'set null'
        }),
        organizerId: uuid('organizer_id').references(() => eventOrganizers.id, {
            onDelete: 'set null'
        }),
        // Geographic association added in REQ-096-02 (SPEC-096).
        // Nullable: existing events have no destination; backfilled separately.
        // ON DELETE SET NULL: a destination removal does not cascade to events.
        destinationId: uuid('destination_id').references(() => destinations.id, {
            onDelete: 'set null'
        }),
        // HOS-3086: the next edition of a recurring event. When the chain that
        // starts here reaches a PUBLISHED edition, this edition's public page
        // answers 301 to it. Set by hand in the admin, never inferred.
        // ON DELETE SET NULL: hard-deleting the successor unlinks it, and the
        // predecessor goes back to answering 200.
        succeededByEventId: uuid('succeeded_by_event_id').references((): AnyPgColumn => events.id, {
            onDelete: 'set null'
        }),
        pricing: jsonb('pricing').$type<EventPrice>(),
        // HOS-3877: the TS property matches the `contactInfo` key EventSchema
        // (and every API/service layer) reads and writes. The DATABASE column
        // keeps its historical name `contact`, so no migration is produced.
        contactInfo: jsonb('contact').$type<ContactInfo>(),
        visibility: VisibilityPgEnum('visibility').notNull().default('PUBLIC'),
        isFeatured: boolean('is_featured').notNull().default(false),
        lifecycleState: LifecycleStatusPgEnum('lifecycle_state').notNull().default('ACTIVE'),
        adminInfo: jsonb('admin_info').$type<AdminInfoType>(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' }),
        moderationState: ModerationStatusPgEnum('moderation_state').notNull().default('PENDING'),
        seo: jsonb('seo').$type<Seo>(),
        // HOS-3170: en/pt SEO overrides. Spanish stays in `seo` (the source column).
        seoI18n: jsonb('seo_i18n').$type<SeoI18n>()
    },
    (table) => ({
        events_isFeatured_idx: index('events_isFeatured_idx').on(table.isFeatured),
        events_visibility_idx: index('events_visibility_idx').on(table.visibility),
        events_lifecycle_idx: index('events_lifecycle_idx').on(table.lifecycleState),
        events_category_idx: index('events_category_idx').on(table.category),
        events_visibility_isFeatured_idx: index('events_visibility_isFeatured_idx').on(
            table.visibility,
            table.isFeatured
        ),
        events_category_visibility_idx: index('events_category_visibility_idx').on(
            table.category,
            table.visibility
        ),
        // Performance indexes for common query patterns
        events_deletedAt_idx: index('events_deletedAt_idx').on(table.deletedAt),
        events_moderationState_idx: index('events_moderationState_idx').on(table.moderationState),
        events_authorId_idx: index('events_authorId_idx').on(table.authorId),
        // Index for filtering events by destination (REQ-096-02)
        events_destinationId_idx: index('events_destination_id_idx').on(table.destinationId),
        // HOS-3086: predecessor lookup (who points at this edition) on every
        // state change of an edition, to purge their cached 301/200.
        events_succeededByEventId_idx: index('events_succeeded_by_event_id_idx').on(
            table.succeededByEventId
        )
    })
);

export const eventsRelations = relations(events, ({ one, many }) => ({
    author: one(users, {
        fields: [events.authorId],
        references: [users.id]
    }),
    createdBy: one(users, {
        fields: [events.createdById],
        references: [users.id]
    }),
    updatedBy: one(users, {
        fields: [events.updatedById],
        references: [users.id]
    }),
    deletedBy: one(users, {
        fields: [events.deletedById],
        references: [users.id]
    }),
    location: one(eventLocations, {
        fields: [events.locationId],
        references: [eventLocations.id]
    }),
    organizer: one(eventOrganizers, {
        fields: [events.organizerId],
        references: [eventOrganizers.id]
    }),
    destination: one(destinations, {
        fields: [events.destinationId],
        references: [destinations.id]
    }),
    tags: many(rEntityTag),
    /**
     * HOS-390: the relational gallery rows (`event_media`).
     *
     * Deliberately NOT named `media`: `events` already has a `media` JSONB
     * COLUMN, and a relation of the same name lands on the same key of the
     * query result — the relation would shadow the blob every read path still
     * uses today. `accommodations` carries exactly that collision; it is not
     * replicated here.
     */
    mediaItems: many(eventMedia)
}));
