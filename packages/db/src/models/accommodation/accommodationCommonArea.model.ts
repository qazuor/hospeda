import { and, asc, eq, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    accommodationCommonAreas,
    type SelectAccommodationCommonArea
} from '../../schemas/accommodation/accommodation_common_area.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';

/**
 * Model of `accommodation_common_area`: a space all the guests of a complex or hotel share (HOS-55).
 *
 * Reads and writes rows only: the business rules and the locks live in the services.
 */
export class AccommodationCommonAreaModel extends BaseModelImpl<SelectAccommodationCommonArea> {
    protected table = accommodationCommonAreas;
    public entityName = 'accommodationCommonAreas';

    /** Drizzle relational query key: must match the table export name. */
    protected getTableName(): string {
        return 'accommodationCommonAreas';
    }

    protected override readonly validRelationKeys = ['accommodation'] as const;

    /**
     * Lists the live common areas of a listing, in the owner's order.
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
    }): Promise<SelectAccommodationCommonArea[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationCommonAreas)
                .where(
                    and(
                        eq(accommodationCommonAreas.accommodationId, accommodationId),
                        isNull(accommodationCommonAreas.deletedAt)
                    )
                )
                .orderBy(asc(accommodationCommonAreas.sortOrder), asc(accommodationCommonAreas.id));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findByAccommodation',
                { accommodationId },
                error instanceof Error ? error.message : String(error)
            );
        }
    }
}

/** Singleton instance of AccommodationCommonAreaModel for use across the application. */
export const accommodationCommonAreaModel = new AccommodationCommonAreaModel();
