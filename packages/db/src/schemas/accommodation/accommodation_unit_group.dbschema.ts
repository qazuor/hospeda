import type {
    I18nText,
    PriceCurrencyEnum as PriceCurrency,
    UnitBathroomKind,
    UnitGroupBed,
    UnitSaleMode
} from '@repo/schemas';
import { PriceCurrencyEnum, UNIT_BATHROOM_KINDS, UNIT_SALE_MODES } from '@repo/schemas';
import { relations, sql } from 'drizzle-orm';
import {
    check,
    index,
    integer,
    jsonb,
    pgTable,
    smallint,
    timestamp,
    unique,
    uuid,
    varchar
} from 'drizzle-orm/pg-core';
import { users } from '../user/user.dbschema.ts';
import { quotedList } from '../vertical/quoted-list.ts';
import { accommodations } from './accommodation.dbschema.ts';
import { accommodationUnits } from './accommodation_unit.dbschema.ts';
import { rAccommodationUnitGroupAmenity } from './r_accommodation_unit_group_amenity.dbschema.ts';

/**
 * `accommodation_unit_group`: a set of identical units of a complex or hotel
 * (HOS-55), with the price, capacity and rooms they share. The real cabins or
 * rooms are the rows of `accommodation_unit`.
 *
 * Price and capacity are nullable because a group can be saved incomplete;
 * publishing a unit requires them, in the service. A `SINGLE` listing has no
 * group.
 */
export const accommodationUnitGroups = pgTable(
    'accommodation_unit_group',
    {
        id: uuid('id').primaryKey().defaultRandom(),
        accommodationId: uuid('accommodation_id')
            .notNull()
            .references(() => accommodations.id, { onDelete: 'cascade' }),
        name: varchar('name', { length: 80 }).notNull(),
        nameI18n: jsonb('name_i18n').$type<I18nText>(),
        description: varchar('description', { length: 1000 }),
        descriptionI18n: jsonb('description_i18n').$type<I18nText>(),
        /** Sold as a whole unit, or one bed at a time (dorms). */
        saleMode: varchar('sale_mode', { length: 8 })
            .$type<UnitSaleMode>()
            .notNull()
            .default('UNIT'),
        /** Centavos, per unit and night, or per bed and night when `sale_mode = 'BED'`. */
        priceMinor: integer('price_minor'),
        /** The live groups of one listing share the currency (enforced by the service). */
        currency: varchar('currency', { length: 3 })
            .$type<`${PriceCurrency}`>()
            .notNull()
            .default('ARS'),
        /** People per unit; the number of beds when `sale_mode = 'BED'`. */
        capacity: smallint('capacity'),
        bedrooms: smallint('bedrooms'),
        /** The unit's own bathrooms: exactly 0 (never NULL) when the bathroom is shared. */
        bathrooms: smallint('bathrooms'),
        bathroomKind: varchar('bathroom_kind', { length: 8 })
            .$type<UnitBathroomKind>()
            .notNull()
            .default('PRIVATE'),
        beds: jsonb('beds').$type<UnitGroupBed[]>().notNull().default([]),
        areaM2: smallint('area_m2'),
        sortOrder: integer('sort_order').notNull().default(0),
        /** Optimistic concurrency control: two simultaneous edits cannot both win. */
        version: integer('version').notNull().default(1),
        createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
        updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
        createdById: uuid('created_by_id').references(() => users.id, { onDelete: 'set null' }),
        updatedById: uuid('updated_by_id').references(() => users.id, { onDelete: 'set null' }),
        deletedAt: timestamp('deleted_at', { withTimezone: true }),
        deletedById: uuid('deleted_by_id').references(() => users.id, { onDelete: 'set null' })
    },
    (table) => ({
        // Target of the composite FKs. `unique()` and not `uniqueIndex()`: drizzle-kit
        // creates indexes AFTER the foreign keys, and the migration would fail.
        accommodationUnitGroup_id_accommodationId_uq: unique(
            'accommodationUnitGroup_id_accommodationId_uq'
        ).on(table.id, table.accommodationId),
        accommodationUnitGroup_accommodationId_sortOrder_idx: index(
            'accommodationUnitGroup_accommodationId_sortOrder_idx'
        )
            .on(table.accommodationId, table.sortOrder)
            .where(sql`${table.deletedAt} IS NULL`),
        accommodation_unit_group_sale_mode_valid: check(
            'accommodation_unit_group_sale_mode_valid',
            sql`${table.saleMode} IN (${quotedList(UNIT_SALE_MODES)})`
        ),
        accommodation_unit_group_currency_valid: check(
            'accommodation_unit_group_currency_valid',
            sql`${table.currency} IN (${quotedList(Object.values(PriceCurrencyEnum))})`
        ),
        accommodation_unit_group_price_valid: check(
            'accommodation_unit_group_price_valid',
            sql`${table.priceMinor} > 0`
        ),
        accommodation_unit_group_capacity_valid: check(
            'accommodation_unit_group_capacity_valid',
            sql`${table.capacity} BETWEEN 1 AND 100`
        ),
        accommodation_unit_group_bedrooms_valid: check(
            'accommodation_unit_group_bedrooms_valid',
            sql`${table.bedrooms} BETWEEN 0 AND 50`
        ),
        accommodation_unit_group_bathrooms_valid: check(
            'accommodation_unit_group_bathrooms_valid',
            sql`${table.bathrooms} BETWEEN 0 AND 50`
        ),
        accommodation_unit_group_bathroom_kind_valid: check(
            'accommodation_unit_group_bathroom_kind_valid',
            sql`${table.bathroomKind} IN (${quotedList(UNIT_BATHROOM_KINDS)})`
        ),
        // `IS NOT DISTINCT FROM` because a CHECK that evaluates to NULL passes: with
        // `= 0`, a shared bathroom with NULL bathrooms would be accepted.
        accommodation_unit_group_shared_bathroom_zero: check(
            'accommodation_unit_group_shared_bathroom_zero',
            sql`${table.bathroomKind} <> 'SHARED' OR ${table.bathrooms} IS NOT DISTINCT FROM 0`
        ),
        accommodation_unit_group_area_valid: check(
            'accommodation_unit_group_area_valid',
            sql`${table.areaM2} > 0`
        )
    })
);

/** Relations of {@link accommodationUnitGroups}. */
export const accommodationUnitGroupsRelations = relations(
    accommodationUnitGroups,
    ({ one, many }) => ({
        accommodation: one(accommodations, {
            fields: [accommodationUnitGroups.accommodationId],
            references: [accommodations.id]
        }),
        units: many(accommodationUnits),
        amenities: many(rAccommodationUnitGroupAmenity)
    })
);

/** Row returned by SELECT queries. */
export type SelectAccommodationUnitGroup = typeof accommodationUnitGroups.$inferSelect;

/** Row accepted by INSERT statements. */
export type InsertAccommodationUnitGroup = typeof accommodationUnitGroups.$inferInsert;
