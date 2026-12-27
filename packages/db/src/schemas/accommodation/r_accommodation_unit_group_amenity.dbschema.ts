import { relations } from 'drizzle-orm';
import { foreignKey, index, pgTable, primaryKey, uuid } from 'drizzle-orm/pg-core';
import { accommodationUnitGroups } from './accommodation_unit_group.dbschema.ts';
import { amenities } from './amenity.dbschema.ts';

/**
 * `r_accommodation_unit_group_amenity`: the amenities each unit of a group has
 * for itself (HOS-55). Those of the whole establishment stay in
 * `r_accommodation_amenity`. It has no scope: the unit's own by definition.
 */
export const rAccommodationUnitGroupAmenity = pgTable(
    'r_accommodation_unit_group_amenity',
    {
        unitGroupId: uuid('unit_group_id').notNull(),
        amenityId: uuid('amenity_id').notNull()
    },
    (table) => ({
        pk: primaryKey({ columns: [table.unitGroupId, table.amenityId] }),
        // Named by hand: the generated name goes over the 63 characters of PostgreSQL.
        rAccommodationUnitGroupAmenity_unitGroupId_fk: foreignKey({
            name: 'rAccommodationUnitGroupAmenity_unitGroupId_fk',
            columns: [table.unitGroupId],
            foreignColumns: [accommodationUnitGroups.id]
        }).onDelete('cascade'),
        rAccommodationUnitGroupAmenity_amenityId_fk: foreignKey({
            name: 'rAccommodationUnitGroupAmenity_amenityId_fk',
            columns: [table.amenityId],
            foreignColumns: [amenities.id]
        }).onDelete('cascade'),
        /** Search by amenity: which groups have it. */
        rAccommodationUnitGroupAmenity_amenityId_unitGroupId_idx: index(
            'rAccommodationUnitGroupAmenity_amenityId_unitGroupId_idx'
        ).on(table.amenityId, table.unitGroupId)
    })
);

/** Relations of {@link rAccommodationUnitGroupAmenity}. */
export const rAccommodationUnitGroupAmenityRelations = relations(
    rAccommodationUnitGroupAmenity,
    ({ one }) => ({
        unitGroup: one(accommodationUnitGroups, {
            fields: [rAccommodationUnitGroupAmenity.unitGroupId],
            references: [accommodationUnitGroups.id]
        }),
        amenity: one(amenities, {
            fields: [rAccommodationUnitGroupAmenity.amenityId],
            references: [amenities.id]
        })
    })
);
