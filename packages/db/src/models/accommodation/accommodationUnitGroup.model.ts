import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    accommodationUnitGroups,
    type SelectAccommodationUnitGroup
} from '../../schemas/accommodation/accommodation_unit_group.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';

/**
 * Model of `accommodation_unit_group`: a set of identical units of a complex or hotel (HOS-55).
 *
 * Reads and writes rows only: the business rules and the locks live in the services.
 */
export class AccommodationUnitGroupModel extends BaseModelImpl<SelectAccommodationUnitGroup> {
    protected table = accommodationUnitGroups;
    public entityName = 'accommodationUnitGroups';

    /** Drizzle relational query key: must match the table export name. */
    protected getTableName(): string {
        return 'accommodationUnitGroups';
    }

    protected override readonly validRelationKeys = [
        'accommodation',
        'units',
        'amenities'
    ] as const;

    /**
     * Lists the live groups of a listing, in the owner's order.
     *
     * @param input.accommodationId - The listing.
     * @param input.tx - Optional transaction client.
     */
    async findByAccommodation({
        accommodationId,
        tx
    }: {
        readonly accommodationId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationUnitGroup[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnitGroups)
                .where(
                    and(
                        eq(accommodationUnitGroups.accommodationId, accommodationId),
                        isNull(accommodationUnitGroups.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnitGroups.sortOrder), asc(accommodationUnitGroups.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findByAccommodation',
                { accommodationId },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * Lists the live groups of many listings in one query, in the owner's order.
     *
     * @param input.accommodationIds - The listings. None answers an empty list without a query.
     * @param input.tx - Optional transaction client.
     */
    async findByAccommodationIds({
        accommodationIds,
        tx
    }: {
        readonly accommodationIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationUnitGroup[]> {
        if (accommodationIds.length === 0) return [];
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnitGroups)
                .where(
                    and(
                        inArray(accommodationUnitGroups.accommodationId, [...accommodationIds]),
                        isNull(accommodationUnitGroups.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnitGroups.sortOrder), asc(accommodationUnitGroups.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findByAccommodationIds',
                { count: accommodationIds.length },
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}

/** Singleton instance of AccommodationUnitGroupModel for use across the application. */
export const accommodationUnitGroupModel = new AccommodationUnitGroupModel();
