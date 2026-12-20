import type { VenueReservationSetting } from '@repo/schemas';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueReservationSettings } from '../../schemas/venue/venue_reservation_setting.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/**
 * VenueReservationSettingModel — DB access for the per-venue reservation
 * configuration (HOS-2275). Thin `BaseModelImpl` wrapper; the capacity lock
 * (`SELECT ... FOR UPDATE`) lives in {@link VenueReservationModel} because it
 * belongs to the transaction that also sums the night.
 */
export class VenueReservationSettingModel extends BaseModelImpl<VenueReservationSetting> {
    protected table = venueReservationSettings;
    public entityName = 'venueReservationSettings';

    protected getTableName(): string {
        return 'venueReservationSettings';
    }

    /**
     * Of the given venues, the ids whose reservations are switched ON (a setting
     * row exists, is live and `is_enabled`). One query for a whole public page:
     * the public venue payload publishes a boolean per listing and must not cost
     * N reads.
     *
     * @param params.venueIds - Candidate venues.
     * @param params.tx - Optional transaction client.
     * @returns The enabled subset.
     */
    async findEnabledVenueIds({
        venueIds,
        tx
    }: {
        readonly venueIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlySet<string>> {
        if (venueIds.length === 0) return new Set();
        const rows = await this.getClient(tx)
            .select({ venueId: venueReservationSettings.venueId })
            .from(venueReservationSettings)
            .where(
                and(
                    inArray(venueReservationSettings.venueId, [...venueIds]),
                    eq(venueReservationSettings.isEnabled, true),
                    isNull(venueReservationSettings.deletedAt)
                )
            );
        return new Set(rows.map((row) => row.venueId));
    }

    /**
     * Of the given venues, the ids whose reservations are ON AND that accept named
     * groups (HOS-2277). Same one-query shape as {@link findEnabledVenueIds}; the
     * caller still checks the owner's plan.
     *
     * @param params.venueIds - Candidate venues.
     * @param params.tx - Optional transaction client.
     * @returns The subset with `is_enabled` and `allows_groups` both true.
     */
    async findGroupEnabledVenueIds({
        venueIds,
        tx
    }: {
        readonly venueIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlySet<string>> {
        if (venueIds.length === 0) return new Set();
        const rows = await this.getClient(tx)
            .select({ venueId: venueReservationSettings.venueId })
            .from(venueReservationSettings)
            .where(
                and(
                    inArray(venueReservationSettings.venueId, [...venueIds]),
                    eq(venueReservationSettings.isEnabled, true),
                    eq(venueReservationSettings.allowsGroups, true),
                    isNull(venueReservationSettings.deletedAt)
                )
            );
        return new Set(rows.map((row) => row.venueId));
    }
}

/** Singleton instance of VenueReservationSettingModel. */
export const venueReservationSettingModel = new VenueReservationSettingModel();
