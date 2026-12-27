import type { UnitStatus } from '@repo/schemas';
import { UNIT_STATUSES } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    check,
    foreignKey,
    index,
    integer,
    pgTable,
    timestamp,
    unique,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';
import { accommodations } from './accommodation.dbschema.ts';
import { accommodationUnitGroups } from './accommodation_unit_group.dbschema.ts';

/**
 * `accommodation_unit`: one real cabin, apartment or room (HOS-55), with its own
 * calendar. Everything it shares with its identical siblings lives in the group.
 *
 * The composite FK keeps a unit from pointing at the group of another listing.
 *
 * The name is unique per listing, ignoring case and outer spaces, among live
 * units. That index is an expression index of the extras carril
 * (`accommodationUnit_accommodationId_name_uq`), not declared here.
 */
export const accommodationUnits = pgTable(
    'accommodation_unit',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        accommodationId: uuid('accommodation_id').notNull(),
        unitGroupId: uuid('unit_group_id').notNull(),
        /** Internal: the tourist never sees it. */
        name: varchar('name', { length: 60 }).notNull(),
        /** `STORED` is written only by billing; a unit the owner hides goes back to `DRAFT`. */
        status: varchar('status', { length: 12 }).$type<UnitStatus>().notNull().default('DRAFT'),
        outOfService: boolean('out_of_service').notNull().default(false),
        /** Written once. Defines the seniority used when a plan downgrade stores units. */
        firstPublishedAt: timestamp('first_published_at', { withTimezone: true }),
        /** Set if and only if `status = 'STORED'`. */
        storedAt: timestamp('stored_at', { withTimezone: true }),
        sortOrder: integer('sort_order').notNull().default(0),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        accommodationUnit_unitGroupId_accommodationId_fk: foreignKey({
            name: 'accommodationUnit_unitGroupId_accommodationId_fk',
            columns: [table.unitGroupId, table.accommodationId],
            foreignColumns: [accommodationUnitGroups.id, accommodationUnitGroups.accommodationId]
        }).onDelete('cascade'),
        // Target of the composite FKs: `unique()`, see `accommodation_unit_group`.
        accommodationUnit_id_accommodationId_uq: unique(
            'accommodationUnit_id_accommodationId_uq'
        ).on(table.id, table.accommodationId),
        /** Operational units of a group: published and in service. */
        accommodationUnit_unitGroupId_operational_idx: index(
            'accommodationUnit_unitGroupId_operational_idx'
        )
            .on(table.unitGroupId)
            .where(
                sql`${table.deletedAt} IS NULL AND ${table.status} = 'PUBLISHED' AND ${table.outOfService} = false`
            ),
        /** Counts the units that use up the plan's cap. */
        accommodationUnit_accommodationId_status_idx: index(
            'accommodationUnit_accommodationId_status_idx'
        )
            .on(table.accommodationId, table.status)
            .where(sql`${table.deletedAt} IS NULL`),
        accommodation_unit_status_valid: check(
            'accommodation_unit_status_valid',
            sql`${table.status} IN (${quotedList(UNIT_STATUSES)})`
        ),
        accommodation_unit_stored_at_iff_stored: check(
            'accommodation_unit_stored_at_iff_stored',
            sql`(${table.status} = 'STORED') = (${table.storedAt} IS NOT NULL)`
        )
    })
);

/** Relations of {@link accommodationUnits}. */
export const accommodationUnitsRelations = relations(accommodationUnits, ({ one }) => ({
    accommodation: one(accommodations, {
        fields: [accommodationUnits.accommodationId],
        references: [accommodations.id]
    }),
    unitGroup: one(accommodationUnitGroups, {
        fields: [accommodationUnits.unitGroupId],
        references: [accommodationUnitGroups.id]
    })
}));

/** Row returned by SELECT queries. */
export type SelectAccommodationUnit = typeof accommodationUnits.$inferSelect;

/** Row accepted by INSERT statements. */
export type InsertAccommodationUnit = typeof accommodationUnits.$inferInsert;
