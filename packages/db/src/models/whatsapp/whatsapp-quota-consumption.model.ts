/**
 * @file whatsapp-quota-consumption.model.ts
 *
 * Model for `whatsapp_quota_consumption` (HOS-2783 spec 6.6): which quota term
 * each answered WhatsApp interaction consumed, and the two counts the quota
 * resolver reads. There is ONE method per term kind on purpose (risk R-6): the
 * monthly number comes from `ai_usage` minus the trial attributions, never from
 * the ledger's own `monthly` rows, so nobody should assemble it by hand.
 */

import { and, count, eq, gte, inArray, lt, ne, notExists, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import { aiUsage } from '../../schemas/ai/ai_usage.dbschema.ts';
import {
    type SelectWhatsappQuotaConsumption,
    type WhatsappQuotaTermKind,
    whatsappQuotaConsumptions
} from '../../schemas/whatsapp/whatsapp-quota-consumption.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { failWhatsappModel, logWhatsappOk } from './whatsapp-model-support.ts';

/** The `ai_usage.feature` of a WhatsApp interaction. */
export const WHATSAPP_ASSISTANT_USAGE_FEATURE = 'whatsapp_assistant';

/** `ai_usage.status` values that count against a quota (delivered value). */
const COUNTED_STATUSES = ['success', 'fallback'] as const;

/** Input of {@link WhatsappQuotaConsumptionModel.countTrialAttributed}. */
export interface CountTrialAttributedInput {
    readonly userId: string;
    readonly vertical: string;
    /** Inclusive lower bound on `created_at` (the trial's `startedAt`). */
    readonly from: Date;
    /** Exclusive upper bound on `created_at` (the trial's `endsAt`). */
    readonly to: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappQuotaConsumptionModel.countMonthlyAttributed}. */
export interface CountMonthlyAttributedInput {
    readonly userId: string;
    /** Inclusive lower bound on `ai_usage.created_at`. */
    readonly from: Date;
    /** Exclusive upper bound on `ai_usage.created_at`. */
    readonly to: Date;
    /**
     * An `ai_usage` row left out of the count: the interaction being attributed
     * right now, already recorded but not yet attributed, which must not count
     * against the term it is about to choose.
     */
    readonly excludeAiUsageId?: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappQuotaConsumptionModel.countFeatureCalls}. */
export interface CountFeatureCallsInput {
    readonly userId: string;
    /** The `ai_usage.feature` to count (e.g. `whatsapp_transcription`). */
    readonly feature: string;
    /** Inclusive lower bound of `created_at`. */
    readonly from: Date;
    /** Exclusive upper bound of `created_at`. */
    readonly to: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappQuotaConsumptionModel.insertAttribution}. */
export interface InsertAttributionInput {
    readonly userId: string;
    readonly aiUsageId: string;
    readonly inboundMessageId: string;
    readonly termKind: WhatsappQuotaTermKind;
    /** The trial's vertical; `null` for a monthly attribution. */
    readonly vertical: string | null;
    readonly windowStart: Date;
    readonly windowEnd: Date;
    /** The moment that counts; defaults to the database's `now()`. */
    readonly createdAt?: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link WhatsappQuotaConsumptionModel.withUserQuotaLock}. */
export interface WithUserQuotaLockInput<T> {
    readonly userId: string;
    /** Work done while holding the per-user lock, inside one transaction. */
    readonly work: (tx: DrizzleClient) => Promise<T>;
}

/** The advisory-lock key that serialises one user's attributions. */
export function whatsappQuotaLockKey({ userId }: { readonly userId: string }): string {
    return `wa-quota:${userId}`;
}

/** Model for the `whatsapp_quota_consumption` table. */
export class WhatsappQuotaConsumptionModel extends BaseModelImpl<SelectWhatsappQuotaConsumption> {
    protected table = whatsappQuotaConsumptions;
    public entityName = 'whatsappQuotaConsumption';

    protected getTableName(): string {
        return 'whatsappQuotaConsumptions';
    }

    /**
     * Counts the interactions attributed to a user's trial of one vertical with
     * `created_at` in `[from, to)`. A trial is unique per `(user, vertical)` for
     * life, so the vertical identifies the trial.
     *
     * @throws DbError if the query fails.
     */
    async countTrialAttributed(input: CountTrialAttributedInput): Promise<number> {
        const context = { userId: input.userId, vertical: input.vertical };
        try {
            const [row] = await this.getClient(input.tx)
                .select({ total: count(whatsappQuotaConsumptions.id) })
                .from(whatsappQuotaConsumptions)
                .where(
                    and(
                        eq(whatsappQuotaConsumptions.userId, input.userId),
                        eq(whatsappQuotaConsumptions.termKind, 'trial'),
                        eq(whatsappQuotaConsumptions.vertical, input.vertical),
                        gte(whatsappQuotaConsumptions.createdAt, input.from),
                        lt(whatsappQuotaConsumptions.createdAt, input.to)
                    )
                );
            const total = Number(row?.total ?? 0);
            logWhatsappOk({
                entity: this.entityName,
                method: 'countTrialAttributed',
                context,
                result: { total }
            });
            return total;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countTrialAttributed',
                context,
                error
            });
        }
    }

    /**
     * Counts the interactions that consumed the MONTHLY term in `[from, to)`:
     * every value-delivering `whatsapp_assistant` row of `ai_usage` MINUS the
     * ones attributed to a trial. Rows written before attribution existed (no
     * ledger row) therefore count as monthly, and so does an interaction whose
     * attribution insert failed.
     *
     * @throws DbError if the query fails.
     */
    async countMonthlyAttributed(input: CountMonthlyAttributedInput): Promise<number> {
        const context = { userId: input.userId };
        const db = this.getClient(input.tx);
        try {
            const [row] = await db
                .select({ total: count(aiUsage.id) })
                .from(aiUsage)
                .where(
                    and(
                        eq(aiUsage.userId, input.userId),
                        eq(aiUsage.feature, WHATSAPP_ASSISTANT_USAGE_FEATURE),
                        inArray(aiUsage.status, [...COUNTED_STATUSES]),
                        gte(aiUsage.createdAt, input.from),
                        lt(aiUsage.createdAt, input.to),
                        input.excludeAiUsageId ? ne(aiUsage.id, input.excludeAiUsageId) : undefined,
                        notExists(
                            db
                                .select({ one: sql`1` })
                                .from(whatsappQuotaConsumptions)
                                .where(
                                    and(
                                        eq(whatsappQuotaConsumptions.aiUsageId, aiUsage.id),
                                        eq(whatsappQuotaConsumptions.termKind, 'trial')
                                    )
                                )
                        )
                    )
                );
            const total = Number(row?.total ?? 0);
            logWhatsappOk({
                entity: this.entityName,
                method: 'countMonthlyAttributed',
                context,
                result: { total }
            });
            return total;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countMonthlyAttributed',
                context,
                error
            });
        }
    }

    /**
     * Counts a user's `ai_usage` rows of one feature in `[from, to)`, whatever
     * their status: every row is a provider call that was paid for. Backs the
     * per-user daily cap of WhatsApp voice-note transcriptions (HOS-2923).
     *
     * @throws DbError if the query fails.
     */
    async countFeatureCalls(input: CountFeatureCallsInput): Promise<number> {
        const context = { userId: input.userId, feature: input.feature };
        try {
            const [row] = await this.getClient(input.tx)
                .select({ total: count(aiUsage.id) })
                .from(aiUsage)
                .where(
                    and(
                        eq(aiUsage.userId, input.userId),
                        eq(aiUsage.feature, input.feature),
                        gte(aiUsage.createdAt, input.from),
                        lt(aiUsage.createdAt, input.to)
                    )
                );
            const total = Number(row?.total ?? 0);
            logWhatsappOk({
                entity: this.entityName,
                method: 'countFeatureCalls',
                context,
                result: { total }
            });
            return total;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'countFeatureCalls',
                context,
                error
            });
        }
    }

    /**
     * Inserts one attribution. Idempotent per inbound message
     * (`ON CONFLICT (inbound_message_id) DO NOTHING`): reprocessing the same
     * message never attributes it twice.
     *
     * @returns `true` when a row was written, `false` when the message was
     *   already attributed.
     * @throws DbError if the insert fails for any other reason.
     */
    async insertAttribution(input: InsertAttributionInput): Promise<boolean> {
        const context = {
            userId: input.userId,
            inboundMessageId: input.inboundMessageId,
            termKind: input.termKind,
            vertical: input.vertical
        };
        try {
            const rows = await this.getClient(input.tx)
                .insert(whatsappQuotaConsumptions)
                .values({
                    userId: input.userId,
                    aiUsageId: input.aiUsageId,
                    inboundMessageId: input.inboundMessageId,
                    termKind: input.termKind,
                    vertical: input.vertical,
                    windowStart: input.windowStart,
                    windowEnd: input.windowEnd,
                    ...(input.createdAt ? { createdAt: input.createdAt } : {})
                })
                .onConflictDoNothing({ target: whatsappQuotaConsumptions.inboundMessageId })
                .returning({ id: whatsappQuotaConsumptions.id });
            logWhatsappOk({
                entity: this.entityName,
                method: 'insertAttribution',
                context,
                result: { inserted: rows.length }
            });
            return rows.length > 0;
        } catch (error) {
            failWhatsappModel({
                entity: this.entityName,
                method: 'insertAttribution',
                context,
                error
            });
        }
    }

    /**
     * Runs `work` inside one transaction that first takes the per-user advisory
     * lock (`pg_advisory_xact_lock(hashtextextended('wa-quota:<userId>', 0))`).
     * Two attributions of the same user are serialised; the lock is released at
     * commit or rollback. Keep `work` short: a few counts and one insert.
     *
     * @returns Whatever `work` returns.
     */
    async withUserQuotaLock<T>(input: WithUserQuotaLockInput<T>): Promise<T> {
        return getDb().transaction(async (tx) => {
            await tx.execute(
                sql`SELECT pg_advisory_xact_lock(hashtextextended(${whatsappQuotaLockKey({ userId: input.userId })}, 0))`
            );
            // DRIZZLE-LIMITATION: the transaction handle is structurally a DrizzleClient but its generic differs.
            return input.work(tx as unknown as DrizzleClient);
        });
    }
}

/** Shared instance. */
export const whatsappQuotaConsumptionModel = new WhatsappQuotaConsumptionModel();
