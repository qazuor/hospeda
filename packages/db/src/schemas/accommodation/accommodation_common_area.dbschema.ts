import type { CommonAreaKind, I18nText } from '@repo/schemas';
import { COMMON_AREA_KINDS } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    check,
    index,
    integer,
    jsonb,
    pgTable,
    timestamp,
    unique,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';
import { accommodations } from './accommodation.dbschema.ts';

/**
 * `accommodation_common_area`: a space every guest of a complex or hotel shares,
 * such as the pool or the barbecue (HOS-55). It is not a unit: it has no
 * calendar and does not count for the plan's cap. Its photos are rows of
 * `accommodation_media` with `common_area_id`.
 */
export const accommodationCommonAreas = pgTable(
    'accommodation_common_area',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        accommodationId: uuid('accommodation_id')
            .notNull()
            .references(() => accommodations.id, { onDelete: 'cascade' }),
        kind: varchar('kind', { length: 16 }).$type<CommonAreaKind>().notNull(),
        name: varchar('name', { length: 80 }).notNull(),
        nameI18n: jsonb('name_i18n').$type<I18nText>(),
        description: varchar('description', { length: 500 }),
        descriptionI18n: jsonb('description_i18n').$type<I18nText>(),
        /** Free text, e.g. "de 9 a 21". */
        schedule: varchar('schedule', { length: 120 }),
        isPaidExtra: boolean('is_paid_extra').notNull().default(false),
        sortOrder: integer('sort_order').notNull().default(0),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        // Target of the composite FK of the photos: `unique()`, see `accommodation_unit_group`.
        accommodationCommonArea_id_accommodationId_uq: unique(
            'accommodationCommonArea_id_accommodationId_uq'
        ).on(table.id, table.accommodationId),
        accommodationCommonArea_accommodationId_sortOrder_idx: index(
            'accommodationCommonArea_accommodationId_sortOrder_idx'
        )
            .on(table.accommodationId, table.sortOrder)
            .where(sql`${table.deletedAt} IS NULL`),
        accommodation_common_area_kind_valid: check(
            'accommodation_common_area_kind_valid',
            sql`${table.kind} IN (${quotedList(COMMON_AREA_KINDS)})`
        )
    })
);

/** Relations of {@link accommodationCommonAreas}. */
export const accommodationCommonAreasRelations = relations(accommodationCommonAreas, ({ one }) => ({
    accommodation: one(accommodations, {
        fields: [accommodationCommonAreas.accommodationId],
        references: [accommodations.id]
    })
}));

/** Row returned by SELECT queries. */
export type SelectAccommodationCommonArea = typeof accommodationCommonAreas.$inferSelect;

/** Row accepted by INSERT statements. */
export type InsertAccommodationCommonArea = typeof accommodationCommonAreas.$inferInsert;
