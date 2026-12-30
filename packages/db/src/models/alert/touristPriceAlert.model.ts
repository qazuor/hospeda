import type { PriceAlert } from '@repo/schemas';
import { and, eq, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { touristPriceAlerts } from '../../schemas/alert/tourist_price_alerts.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** Input of {@link TouristPriceAlertModel.rebaseActiveAlerts}. */
export interface RebaseActiveAlertsInput {
    readonly accommodationId: string;
    /** The new base, in integer centavos. */
    readonly basePriceCentavos: number;
}

/**
 * Model for managing tourist price-alert subscriptions in the database
 * (SPEC-286 G-1). Extends BaseModel to provide standard CRUD/soft-delete
 * operations for the `tourist_price_alerts` entity.
 *
 * Kept minimal by design (YAGNI) — service-layer finders (duplicate-check,
 * active-count, digest evaluation queries) are added in later SPEC-286 tasks
 * (T-004+), not here.
 */
export class TouristPriceAlertModel extends BaseModelImpl<PriceAlert> {
    protected table = touristPriceAlerts;
    public entityName = 'touristPriceAlerts';

    protected override readonly validRelationKeys = [
        'user',
        'accommodation',
        'experience'
    ] as const;

    protected getTableName(): string {
        return 'touristPriceAlerts';
    }

    /**
     * Moves the base price of the active, not deleted alerts of an accommodation, in one update.
     *
     * @param input - {@link RebaseActiveAlertsInput}
     * @param tx - The transaction of the change that moved the price
     */
    async rebaseActiveAlerts(
        { accommodationId, basePriceCentavos }: RebaseActiveAlertsInput,
        tx: DrizzleClient
    ): Promise<void> {
        await this.getClient(tx)
            .update(touristPriceAlerts)
            .set({ basePriceSnapshot: basePriceCentavos, updatedAt: new Date() })
            .where(
                and(
                    eq(touristPriceAlerts.accommodationId, accommodationId),
                    eq(touristPriceAlerts.isActive, true),
                    isNull(touristPriceAlerts.deletedAt)
                )
            );
    }
}

/** Singleton instance of TouristPriceAlertModel for use across the application. */
export const touristPriceAlertModel = new TouristPriceAlertModel();
