import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    accommodationUnits,
    type SelectAccommodationUnit
} from '../../schemas/accommodation/accommodation_unit.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';

/**
 * Model of `accommodation_unit`: one real cabin, apartment or room, with its own calendar (HOS-55).
 *
 * Reads and writes rows only: the business rules and the locks live in the services.
 */
export class AccommodationUnitModel extends BaseModelImpl<SelectAccommodationUnit> {
    protected table = accommodationUnits;
    public entityName = 'accommodationUnits';

    /** Drizzle relational query key: must match the table export name. */
    protected getTableName(): string {
        return 'accommodationUnits';
    }

    protected override readonly validRelationKeys = ['accommodation', 'unitGroup'] as const;

    /**
     * Lists the live units of a listing, in any status, in the owner's order.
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
    }): Promise<SelectAccommodationUnit[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnits)
                .where(
                    and(
                        eq(accommodationUnits.accommodationId, accommodationId),
                        isNull(accommodationUnits.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id));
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
     * Lists the live units of a group, in any status, in the owner's order.
     *
     * @param input.unitGroupId - The unit group.
     * @param input.tx - Optional transaction client.
     */
    async findByUnitGroup({
        unitGroupId,
        tx
    }: {
        readonly unitGroupId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectAccommodationUnit[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnits)
                .where(
                    and(
                        eq(accommodationUnits.unitGroupId, unitGroupId),
                        isNull(accommodationUnits.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findByUnitGroup',
                { unitGroupId },
                error instanceof Error ? error.message : String(error)
            );
        }
    }

    /**
     * Lists the live units, in any status, of many listings in one query, in the owner's order.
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
    }): Promise<SelectAccommodationUnit[]> {
        if (accommodationIds.length === 0) return [];
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationUnits)
                .where(
                    and(
                        inArray(accommodationUnits.accommodationId, [...accommodationIds]),
                        isNull(accommodationUnits.deletedAt)
                    )
                )
                .orderBy(asc(accommodationUnits.sortOrder), asc(accommodationUnits.id));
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

/** Singleton instance of AccommodationUnitModel for use across the application. */
export const accommodationUnitModel = new AccommodationUnitModel();
