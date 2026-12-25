/**
 * @file whatsapp-spend-alert.model.ts
 *
 * Model for `whatsapp_spend_alert` (HOS-3020).
 */

import { and, asc, eq, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type SelectWhatsappSpendAlert,
    whatsappSpendAlerts
} from '../../schemas/whatsapp/whatsapp-spend-alert.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/** Input of {@link WhatsappSpendAlertModel.claim}. */
export interface ClaimSpendAlertInput {
    readonly month: string;
    readonly thresholdMicroUsd: number;
    readonly spendMicroUsd: number;
    readonly unpricedMessages: number;
    readonly tx?: DrizzleClient;
}

/** Model for the `whatsapp_spend_alert` table. */
export class WhatsappSpendAlertModel extends BaseModelImpl<SelectWhatsappSpendAlert> {
    protected table = whatsappSpendAlerts;
    public entityName = 'whatsappSpendAlert';

    protected getTableName(): string {
        return 'whatsappSpendAlerts';
    }

    /**
     * Records an alert unless the month already has one for that threshold.
     *
     * @returns `true` when this call created it (the threshold fired now).
     * @throws DbError if the insert fails.
     */
    async claim(input: ClaimSpendAlertInput): Promise<boolean> {
        const { tx, ...values } = input;
        try {
            const rows = await this.getClient(tx)
                .insert(whatsappSpendAlerts)
                .values(values)
                .onConflictDoNothing({
                    target: [whatsappSpendAlerts.month, whatsappSpendAlerts.thresholdMicroUsd]
                })
                .returning({ id: whatsappSpendAlerts.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'claim',
                context: values,
                result: { created: rows.length }
            });
            return rows.length > 0;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'claim',
                context: values,
                error
            });
        }
    }

    /**
     * Lists the alerts of one month, lowest threshold first.
     *
     * @throws DbError if the query fails.
     */
    async listByMonth(input: {
        readonly month: string;
        readonly unsentOnly?: boolean;
        readonly tx?: DrizzleClient;
    }): Promise<SelectWhatsappSpendAlert[]> {
        const context = { month: input.month, unsentOnly: input.unsentOnly ?? false };
        try {
            return await this.getClient(input.tx)
                .select()
                .from(whatsappSpendAlerts)
                .where(
                    and(
                        eq(whatsappSpendAlerts.month, input.month),
                        input.unsentOnly ? isNull(whatsappSpendAlerts.emailSentAt) : undefined
                    )
                )
                .orderBy(asc(whatsappSpendAlerts.thresholdMicroUsd));
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'listByMonth', context, error });
        }
    }

    /**
     * Marks an alert's email as sent.
     *
     * @throws DbError if the update fails.
     */
    async markEmailSent(input: {
        readonly id: string;
        readonly sentAt: Date;
        readonly tx?: DrizzleClient;
    }): Promise<void> {
        const context = { id: input.id };
        try {
            await this.getClient(input.tx)
                .update(whatsappSpendAlerts)
                .set({ emailSentAt: input.sentAt })
                .where(eq(whatsappSpendAlerts.id, input.id));
        } catch (error) {
            failWhatsappModel({ entity: this.entityName, method: 'markEmailSent', context, error });
        }
    }
}

/** Singleton instance of {@link WhatsappSpendAlertModel}. */
export const whatsappSpendAlertModel = new WhatsappSpendAlertModel();
