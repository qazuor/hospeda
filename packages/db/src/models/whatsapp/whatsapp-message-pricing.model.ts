/**
 * @file whatsapp-message-pricing.model.ts
 *
 * Model for `whatsapp_message_pricing` (HOS-3020).
 */

import { and, count, eq, gte, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type SelectWhatsappMessagePricing,
    whatsappMessagePricings
} from '../../schemas/whatsapp/whatsapp-message-pricing.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/** Input of {@link WhatsappMessagePricingModel.recordStatus}. */
export interface RecordPricingStatusInput {
    /** SHA-256 (hex) of the Meta message id. */
    readonly wamidHash: string;
    readonly category?: string | null;
    readonly billable?: boolean | null;
    readonly pricingType?: string | null;
    /** Set only for `delivered`/`read` callbacks. */
    readonly deliveredAt?: Date | null;
    readonly tx?: DrizzleClient;
}

/** Billable delivered messages of one category. */
export interface BillableCategoryRow {
    readonly category: string;
    readonly messages: number;
}

/** Model for the `whatsapp_message_pricing` table. */
export class WhatsappMessagePricingModel extends BaseModelImpl<SelectWhatsappMessagePricing> {
    protected table = whatsappMessagePricings;
    public entityName = 'whatsappMessagePricing';

    protected getTableName(): string {
        return 'whatsappMessagePricings';
    }

    /**
     * Merges one status callback into the message's row, in one statement.
     * Callbacks arrive in any order and are redelivered: a known value is never
     * replaced by an absent one, and the first delivery time is kept.
     *
     * @throws DbError if the upsert fails.
     */
    async recordStatus(input: RecordPricingStatusInput): Promise<void> {
        const context = { billable: input.billable ?? null, category: input.category ?? null };
        const table = whatsappMessagePricings;
        try {
            await this.getClient(input.tx)
                .insert(table)
                .values({
                    wamidHash: input.wamidHash,
                    category: input.category ?? null,
                    billable: input.billable ?? null,
                    pricingType: input.pricingType ?? null,
                    deliveredAt: input.deliveredAt ?? null
                })
                .onConflictDoUpdate({
                    target: table.wamidHash,
                    set: {
                        category: sql`coalesce(excluded.category, ${table.category})`,
                        billable: sql`coalesce(excluded.billable, ${table.billable})`,
                        pricingType: sql`coalesce(excluded.pricing_type, ${table.pricingType})`,
                        deliveredAt: sql`coalesce(${table.deliveredAt}, excluded.delivered_at)`,
                        updatedAt: new Date()
                    }
                });
            logWhatsappOk({ entity: this.entityName, method: 'recordStatus', context, result: {} });
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'recordStatus',
                context,
                error
            });
        }
    }

    /**
     * Counts, per category, the billable messages delivered in `[from, to)`.
     * A billable row with no category counts as `unknown`. When Meta omitted
     * `billable`, a `regular` pricing type counts as billable.
     *
     * @throws DbError if the query fails.
     */
    async countBillableByCategory(input: {
        readonly from: Date;
        readonly to: Date;
        readonly tx?: DrizzleClient;
    }): Promise<BillableCategoryRow[]> {
        const table = whatsappMessagePricings;
        const context = { from: input.from.toISOString(), to: input.to.toISOString() };
        try {
            const category = sql<string>`coalesce(${table.category}, 'unknown')`;
            const rows = await this.getClient(input.tx)
                .select({ category, messages: count() })
                .from(table)
                .where(
                    and(
                        or(
                            eq(table.billable, true),
                            and(isNull(table.billable), eq(table.pricingType, 'regular'))
                        ),
                        isNotNull(table.deliveredAt),
                        gte(table.deliveredAt, input.from),
                        lt(table.deliveredAt, input.to)
                    )
                )
                .groupBy(category)
                .orderBy(category);
            return rows.map((row) => ({ category: row.category, messages: Number(row.messages) }));
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countBillableByCategory',
                context,
                error
            });
        }
    }
}

/** Singleton instance of {@link WhatsappMessagePricingModel}. */
export const whatsappMessagePricingModel = new WhatsappMessagePricingModel();
