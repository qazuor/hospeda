import { ACCOMMODATION_CONVERSION_OPEN_STATUSES } from '@repo/schemas';
import { and, eq, inArray } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    accommodationConversionSources,
    accommodationConversions,
    type SelectAccommodationConversion
} from '../../schemas/accommodation/accommodation_conversion.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError } from '../../utils/error.ts';

/** A row of `accommodation_conversion_source`. */
export type AccommodationConversionSource = typeof accommodationConversionSources.$inferSelect;

/**
 * Model of `accommodation_conversion` and its `_source` rows (HOS-55).
 *
 * Reads and writes rows only: the transitions, validation and locks live in the
 * service. Every write receives the caller's `tx`.
 */
export class AccommodationConversionModel extends BaseModelImpl<SelectAccommodationConversion> {
    protected table = accommodationConversions;
    public entityName = 'accommodationConversion';

    /** Drizzle relational query key: must match the table export name. */
    protected getTableName(): string {
        return 'accommodationConversions';
    }

    protected override readonly validRelationKeys = ['targetAccommodation', 'sources'] as const;

    /**
     * Finds the still-open conversion of a target listing, if any. There is at
     * most one: the partial unique index on `target_accommodation_id` covers the
     * open statuses.
     *
     * @param targetAccommodationId - The target listing.
     * @param tx - Optional transaction client.
     */
    async findOpenByTarget(
        targetAccommodationId: string,
        tx?: DrizzleClient
    ): Promise<SelectAccommodationConversion | null> {
        try {
            const rows = await this.getClient(tx)
                .select()
                .from(accommodationConversions)
                .where(
                    and(
                        eq(accommodationConversions.targetAccommodationId, targetAccommodationId),
                        inArray(accommodationConversions.status, [
                            ...ACCOMMODATION_CONVERSION_OPEN_STATUSES
                        ])
                    )
                )
                .limit(1);
            return rows[0] ?? null;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findOpenByTarget',
                { targetAccommodationId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Lists the still-open source rows among the given listings. Backs the
     * "already in another conversion" validation: a listing whose source row is
     * `is_open` cannot join a second procedure.
     *
     * @param accommodationIds - The listings to probe.
     * @param tx - Optional transaction client.
     */
    async findOpenSourcesByAccommodationIds(
        accommodationIds: readonly string[],
        tx?: DrizzleClient
    ): Promise<AccommodationConversionSource[]> {
        if (accommodationIds.length === 0) return [];
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationConversionSources)
                .where(
                    and(
                        eq(accommodationConversionSources.isOpen, true),
                        inArray(accommodationConversionSources.accommodationId, [
                            ...accommodationIds
                        ])
                    )
                );
        } catch (error) {
            throw new DbError(
                this.entityName,
                'findOpenSourcesByAccommodationIds',
                { accommodationIds },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Lists every source row of a conversion, open or closed.
     *
     * @param conversionId - The conversion.
     * @param tx - Optional transaction client.
     */
    async listSources(
        conversionId: string,
        tx?: DrizzleClient
    ): Promise<AccommodationConversionSource[]> {
        try {
            return await this.getClient(tx)
                .select()
                .from(accommodationConversionSources)
                .where(eq(accommodationConversionSources.conversionId, conversionId));
        } catch (error) {
            throw new DbError(
                this.entityName,
                'listSources',
                { conversionId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Inserts the source rows of a new conversion: the target plus every origin,
     * all `is_open`. Called in the same transaction that creates the conversion.
     *
     * @param rows - `{ conversionId, accommodationId, isOpen }` rows.
     * @param tx - The transaction client (required: the caller owns the boundary).
     */
    async insertSources(
        rows: readonly { conversionId: string; accommodationId: string }[],
        tx: DrizzleClient
    ): Promise<AccommodationConversionSource[]> {
        try {
            return await tx
                .insert(accommodationConversionSources)
                .values(rows.map((row) => ({ ...row, isOpen: true })))
                .returning();
        } catch (error) {
            throw new DbError(
                this.entityName,
                'insertSources',
                { count: rows.length },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Closes every still-open source row of a conversion in one statement: when
     * the procedure ends (`DECLINED`, `CANCELLED`, `APPLIED`) the listings are
     * freed to join another one.
     *
     * @param conversionId - The conversion.
     * @param tx - The transaction client.
     * @returns The number of rows closed.
     */
    async closeSources(conversionId: string, tx: DrizzleClient): Promise<number> {
        try {
            const result = await tx
                .update(accommodationConversionSources)
                .set({ isOpen: false })
                .where(
                    and(
                        eq(accommodationConversionSources.conversionId, conversionId),
                        eq(accommodationConversionSources.isOpen, true)
                    )
                )
                .returning();
            return result.length;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'closeSources',
                { conversionId },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }

    /**
     * Moves a conversion from `from` to `to` with a guarded `UPDATE ... WHERE id
     * AND status = from`. Returns the updated row, or `null` when the row no
     * longer had `from` — somebody else got there first.
     *
     * @param id - The conversion.
     * @param from - The status the row must still hold.
     * @param to - The new status.
     * @param patch - Extra columns to set in the same statement (e.g. `updatedById`).
     * @param expectedPlanHash - When set, the row must also still carry this hash;
     *   guards `accept` against a plan saved and re-sent between the read and the UPDATE.
     * @param tx - The transaction client.
     */
    async transition(
        {
            id,
            from,
            to,
            patch,
            expectedPlanHash
        }: {
            readonly id: string;
            readonly from: SelectAccommodationConversion['status'];
            readonly to: SelectAccommodationConversion['status'];
            readonly patch?: Record<string, unknown>;
            readonly expectedPlanHash?: string | null;
        },
        tx: DrizzleClient
    ): Promise<SelectAccommodationConversion | null> {
        try {
            const result = await tx
                .update(accommodationConversions)
                .set({ status: to, updatedAt: new Date(), ...patch })
                .where(
                    and(
                        eq(accommodationConversions.id, id),
                        eq(accommodationConversions.status, from),
                        ...(expectedPlanHash === undefined
                            ? []
                            : [eq(accommodationConversions.planHash, expectedPlanHash)])
                    )
                )
                .returning();
            return result[0] ?? null;
        } catch (error) {
            throw new DbError(
                this.entityName,
                'transition',
                { id, from, to },
                error instanceof Error ? error.message : String(error),
                error instanceof Error ? error : undefined
            );
        }
    }
}

/** Singleton instance of AccommodationConversionModel for use across the application. */
export const accommodationConversionModel = new AccommodationConversionModel();
