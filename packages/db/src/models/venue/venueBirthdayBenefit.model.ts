import type { I18nText, VenueBirthdayBenefit } from '@repo/schemas';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { venueBirthdayBenefits } from '../../schemas/venue/venue_birthday_benefit.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';

/** The editable fields of a venue's birthday benefit. */
export interface VenueBirthdayBenefitValues {
    readonly titleI18n: I18nText;
    readonly descriptionI18n: I18nText;
    readonly minPartySize: number | null;
    readonly requiresId: boolean;
    readonly validWeekdays: readonly number[] | null;
    readonly isActive: boolean;
}

/**
 * VenueBirthdayBenefitModel — DB access for `venue_birthday_benefit` (HOS-2278).
 *
 * One row per venue (unique `venue_id`). The reservation flow reads the ACTIVE row
 * and copies it into the reservation snapshot; it never keeps a live reference to
 * the text.
 */
export class VenueBirthdayBenefitModel extends BaseModelImpl<VenueBirthdayBenefit> {
    protected table = venueBirthdayBenefits;
    public entityName = 'venueBirthdayBenefits';

    protected getTableName(): string {
        return 'venueBirthdayBenefits';
    }

    /**
     * Finds the live benefit of a venue, active or not (the owner reads both).
     *
     * @param params.venueId - The venue.
     * @param params.tx - Optional transaction client.
     * @returns The row, or `null` when the venue never set one.
     */
    async findByVenueId({
        venueId,
        tx
    }: {
        readonly venueId: string;
        readonly tx?: DrizzleClient;
    }): Promise<VenueBirthdayBenefit | null> {
        const rows = await this.getClient(tx)
            .select()
            .from(venueBirthdayBenefits)
            .where(
                and(
                    eq(venueBirthdayBenefits.venueId, venueId),
                    isNull(venueBirthdayBenefits.deletedAt)
                )
            )
            .limit(1);
        return (rows[0] as VenueBirthdayBenefit | undefined) ?? null;
    }

    /**
     * The ACTIVE live benefits of many venues with ONE query, for the public listing
     * payloads (a page of venues must not cost one read each).
     *
     * @param params.venueIds - Candidate venues.
     * @param params.tx - Optional transaction client.
     * @returns `venueId -> benefit`; venues without an active benefit are absent.
     */
    async findActiveByVenueIds({
        venueIds,
        tx
    }: {
        readonly venueIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlyMap<string, VenueBirthdayBenefit>> {
        if (venueIds.length === 0) return new Map();
        const rows = (await this.getClient(tx)
            .select()
            .from(venueBirthdayBenefits)
            .where(
                and(
                    inArray(venueBirthdayBenefits.venueId, [...venueIds]),
                    eq(venueBirthdayBenefits.isActive, true),
                    isNull(venueBirthdayBenefits.deletedAt)
                )
            )) as VenueBirthdayBenefit[];
        return new Map(rows.map((row) => [row.venueId, row]));
    }

    /**
     * Creates or replaces the venue's benefit in one statement
     * (`INSERT ... ON CONFLICT (venue_id) DO UPDATE`). A soft-deleted row is revived.
     * Reservations already made keep their snapshot: nothing here touches them.
     *
     * @param params.venueId - The venue.
     * @param params.values - The editable fields.
     * @param params.actorId - Who writes (audit).
     * @param params.tx - Optional transaction client.
     * @returns The stored row.
     */
    async upsert({
        venueId,
        values,
        actorId,
        tx
    }: {
        readonly venueId: string;
        readonly values: VenueBirthdayBenefitValues;
        readonly actorId?: string;
        readonly tx?: DrizzleClient;
    }): Promise<VenueBirthdayBenefit> {
        const now = new Date();
        const fields = {
            titleI18n: values.titleI18n,
            descriptionI18n: values.descriptionI18n,
            minPartySize: values.minPartySize,
            requiresId: values.requiresId,
            validWeekdays: values.validWeekdays ? [...values.validWeekdays] : null,
            isActive: values.isActive
        };
        const rows = await this.getClient(tx)
            .insert(venueBirthdayBenefits)
            .values({ venueId, ...fields, createdById: actorId, updatedById: actorId })
            .onConflictDoUpdate({
                target: venueBirthdayBenefits.venueId,
                set: {
                    ...fields,
                    updatedAt: now,
                    updatedById: actorId,
                    deletedAt: null,
                    deletedById: null
                }
            })
            .returning();
        return rows[0] as VenueBirthdayBenefit;
    }

    /**
     * Switches the venue's benefit off without losing its text.
     *
     * @param params.venueId - The venue.
     * @param params.actorId - Who writes (audit).
     * @param params.tx - Optional transaction client.
     * @returns The updated row, or `null` when the venue has no live benefit.
     */
    async deactivate({
        venueId,
        actorId,
        tx
    }: {
        readonly venueId: string;
        readonly actorId?: string;
        readonly tx?: DrizzleClient;
    }): Promise<VenueBirthdayBenefit | null> {
        const rows = await this.getClient(tx)
            .update(venueBirthdayBenefits)
            .set({ isActive: false, updatedAt: new Date(), updatedById: actorId })
            .where(
                and(
                    eq(venueBirthdayBenefits.venueId, venueId),
                    isNull(venueBirthdayBenefits.deletedAt)
                )
            )
            .returning();
        return (rows[0] as VenueBirthdayBenefit | undefined) ?? null;
    }
}

/** Singleton instance of VenueBirthdayBenefitModel. */
export const venueBirthdayBenefitModel = new VenueBirthdayBenefitModel();
