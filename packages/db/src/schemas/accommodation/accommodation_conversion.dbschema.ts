import type {
    AccommodationConversionKind,
    AccommodationConversionStatus,
    AccommodationConversionTargetFamily
} from '@repo/schemas';
import {
    ACCOMMODATION_CONVERSION_KINDS,
    ACCOMMODATION_CONVERSION_OPEN_STATUSES,
    ACCOMMODATION_CONVERSION_STATUSES,
    ACCOMMODATION_CONVERSION_TARGET_FAMILIES
} from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    boolean,
    check,
    foreignKey,
    index,
    jsonb,
    pgTable,
    primaryKey,
    timestamp,
    uniqueIndex,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';
import { accommodations } from './accommodation.dbschema.ts';

/**
 * `accommodation_conversion`: the procedure that turns a listing into a complex
 * or hotel, or merges several listings into one (HOS-55).
 *
 * Its foreign keys to `accommodations` have no cascade: a purge empties the
 * listing but keeps its row, and the procedure stays as the record of what was
 * agreed. The purge blanks `plan`, `snapshot` and `note`.
 */
export const accommodationConversions = pgTable(
    'accommodation_conversion',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        kind: varchar('kind', { length: 8 }).$type<AccommodationConversionKind>().notNull(),
        status: varchar('status', { length: 12 })
            .$type<AccommodationConversionStatus>()
            .notNull()
            .default('REQUESTED'),
        ownerId: uuid('owner_id')
            .notNull()
            .references(() => users.id, { onDelete: 'restrict' }),
        targetAccommodationId: uuid('target_accommodation_id').notNull(),
        targetFamily: varchar('target_family', { length: 8 })
            .$type<AccommodationConversionTargetFamily>()
            .notNull(),
        /** What the owner wrote when asking for it. */
        note: varchar('note', { length: 500 }),
        /** What will be done with each listing. Validated with Zod by the service. */
        plan: jsonb('plan').$type<Record<string, unknown>>(),
        /** SHA-256 of the plan and the fingerprint of its listings: what the owner accepts. */
        planHash: varchar('plan_hash', { length: 64 }),
        /** Who prepared the plan; written by `savePlan` and never overwritten by a later move. */
        preparedById: uuid('prepared_by_id').references(() => users.id, { onDelete: 'set null' }),
        /** When the plan was prepared; written by `savePlan` and never overwritten by a later move. */
        preparedAt: timestamp('prepared_at', { withTimezone: true }),
        acceptedAt: timestamp('accepted_at', { withTimezone: true }),
        acceptedById: uuid('accepted_by_id').references(() => users.id, { onDelete: 'set null' }),
        appliedAt: timestamp('applied_at', { withTimezone: true }),
        appliedById: uuid('applied_by_id').references(() => users.id, { onDelete: 'set null' }),
        /** Copy of the previous state, written when the plan is applied. */
        snapshot: jsonb('snapshot').$type<Record<string, unknown>>(),
        /** How many rows of each kind were moved. */
        result: jsonb('result').$type<Record<string, unknown>>(),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        // Named by hand: the generated name goes over the 63 characters of PostgreSQL.
        accommodationConversion_targetAccommodationId_fk: foreignKey({
            name: 'accommodationConversion_targetAccommodationId_fk',
            columns: [table.targetAccommodationId],
            foreignColumns: [accommodations.id]
        }).onDelete('restrict'),
        /** One open procedure per target listing. */
        accommodationConversion_targetAccommodationId_open_uq: uniqueIndex(
            'accommodationConversion_targetAccommodationId_open_uq'
        )
            .on(table.targetAccommodationId)
            .where(sql`${table.status} IN (${quotedList(ACCOMMODATION_CONVERSION_OPEN_STATUSES)})`),
        accommodationConversion_ownerId_idx: index('accommodationConversion_ownerId_idx').on(
            table.ownerId
        ),
        accommodation_conversion_kind_valid: check(
            'accommodation_conversion_kind_valid',
            sql`${table.kind} IN (${quotedList(ACCOMMODATION_CONVERSION_KINDS)})`
        ),
        accommodation_conversion_status_valid: check(
            'accommodation_conversion_status_valid',
            sql`${table.status} IN (${quotedList(ACCOMMODATION_CONVERSION_STATUSES)})`
        ),
        accommodation_conversion_target_family_valid: check(
            'accommodation_conversion_target_family_valid',
            sql`${table.targetFamily} IN (${quotedList(ACCOMMODATION_CONVERSION_TARGET_FAMILIES)})`
        )
    })
);

/**
 * `accommodation_conversion_source`: every listing that takes part in a
 * conversion, the target included, so that one rule covers them all: a listing
 * cannot be in two open procedures. The service keeps `is_open` in step with the
 * status of the conversion.
 */
export const accommodationConversionSources = pgTable(
    'accommodation_conversion_source',
    {
        conversionId: uuid('conversion_id').notNull(),
        accommodationId: uuid('accommodation_id').notNull(),
        isOpen: boolean('is_open').notNull()
    },
    (table) => ({
        pk: primaryKey({ columns: [table.conversionId, table.accommodationId] }),
        accommodationConversionSource_conversionId_fk: foreignKey({
            name: 'accommodationConversionSource_conversionId_fk',
            columns: [table.conversionId],
            foreignColumns: [accommodationConversions.id]
        }).onDelete('cascade'),
        accommodationConversionSource_accommodationId_fk: foreignKey({
            name: 'accommodationConversionSource_accommodationId_fk',
            columns: [table.accommodationId],
            foreignColumns: [accommodations.id]
        }).onDelete('restrict'),
        accommodationConversionSource_accommodationId_open_uq: uniqueIndex(
            'accommodationConversionSource_accommodationId_open_uq'
        )
            .on(table.accommodationId)
            .where(sql`${table.isOpen}`)
    })
);

/** Relations of {@link accommodationConversions}. */
export const accommodationConversionsRelations = relations(
    accommodationConversions,
    ({ one, many }) => ({
        targetAccommodation: one(accommodations, {
            fields: [accommodationConversions.targetAccommodationId],
            references: [accommodations.id]
        }),
        sources: many(accommodationConversionSources)
    })
);

/** Relations of {@link accommodationConversionSources}. */
export const accommodationConversionSourcesRelations = relations(
    accommodationConversionSources,
    ({ one }) => ({
        conversion: one(accommodationConversions, {
            fields: [accommodationConversionSources.conversionId],
            references: [accommodationConversions.id]
        }),
        accommodation: one(accommodations, {
            fields: [accommodationConversionSources.accommodationId],
            references: [accommodations.id]
        })
    })
);

/** Row returned by SELECT queries. */
export type SelectAccommodationConversion = typeof accommodationConversions.$inferSelect;

/** Row accepted by INSERT statements. */
export type InsertAccommodationConversion = typeof accommodationConversions.$inferInsert;
