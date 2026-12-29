import { count, inArray, lt, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import {
    type MailDeliveryEventKind,
    type MailDeliveryReason,
    mailDeliveryEvents,
    type SelectMailDeliveryEvent
} from '../../schemas/email-outbox/mail_delivery_event.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/** Input of {@link MailDeliveryEventModel.record}. */
export interface RecordMailDeliveryEventInput {
    /** Provider that sent the notice, e.g. `brevo`. */
    readonly provider: string;
    /** Message id the provider gave the mail. */
    readonly providerMessageId: string;
    /** Address the notice is about; stored in lower case. */
    readonly recipient: string;
    /** What happened. */
    readonly event: MailDeliveryEventKind;
    /** Our code for the reason. Never the provider's text. */
    readonly reasonCode?: MailDeliveryReason | null;
    /** When it happened, according to the provider. */
    readonly occurredAt: Date;
}

/**
 * Model for the `mail_delivery_event` table (HOS-3774): the provider's delivery
 * notices, one row per notice.
 *
 * The rows hold email addresses. No method here logs one: the log context carries
 * counts and kinds only, and a driver error is reduced to its SQLSTATE because
 * Drizzle's message embeds the bound parameters.
 */
export class MailDeliveryEventModel extends BaseModelImpl<SelectMailDeliveryEvent> {
    protected table = mailDeliveryEvents;
    public entityName = 'mailDeliveryEvents';

    protected getTableName(): string {
        return 'mailDeliveryEvents';
    }

    /**
     * Stores one notice. A notice already stored (the provider retries with the same
     * instant) is a no-op, not an error.
     *
     * @param input - The notice.
     * @param tx - Optional transaction client.
     * @returns Whether a row was written.
     * @throws DbError if the insert fails.
     */
    async record(
        input: RecordMailDeliveryEventInput,
        tx?: DrizzleClient
    ): Promise<{ inserted: boolean }> {
        const context = { provider: input.provider, event: input.event };
        return this.run('record', context, async () => {
            const rows = await this.getClient(tx)
                .insert(mailDeliveryEvents)
                .values({
                    provider: input.provider,
                    providerMessageId: input.providerMessageId,
                    recipient: input.recipient.trim().toLowerCase(),
                    event: input.event,
                    reasonCode: input.reasonCode ?? null,
                    occurredAt: input.occurredAt
                })
                .onConflictDoNothing()
                .returning({ id: mailDeliveryEvents.id });
            return { inserted: rows.length > 0 };
        });
    }

    /**
     * Every notice of a set of messages, oldest first by when it happened.
     *
     * @param input.ids - Provider message ids. Empty returns no rows without a query.
     * @param tx - Optional transaction client.
     * @returns The notices.
     * @throws DbError if the query fails.
     */
    async findByMessageIds(
        input: { readonly ids: readonly string[] },
        tx?: DrizzleClient
    ): Promise<SelectMailDeliveryEvent[]> {
        if (input.ids.length === 0) return [];
        return this.run('findByMessageIds', { ids: input.ids.length }, () =>
            this.getClient(tx)
                .select()
                .from(mailDeliveryEvents)
                .where(inArray(mailDeliveryEvents.providerMessageId, [...input.ids]))
                .orderBy(
                    mailDeliveryEvents.occurredAt,
                    mailDeliveryEvents.receivedAt,
                    mailDeliveryEvents.id
                )
        );
    }

    /**
     * When the last notice of any mail arrived, or `null` if none ever did.
     *
     * @param tx - Optional transaction client.
     * @returns The most recent `receivedAt`.
     * @throws DbError if the query fails.
     */
    async lastReceivedAt(tx?: DrizzleClient): Promise<Date | null> {
        return this.run('lastReceivedAt', {}, async () => {
            const [row] = await this.getClient(tx)
                .select({ receivedAt: mailDeliveryEvents.receivedAt })
                .from(mailDeliveryEvents)
                .orderBy(sql`${mailDeliveryEvents.receivedAt} DESC`)
                .limit(1);
            return row?.receivedAt ?? null;
        });
    }

    /**
     * Counts the notices received strictly before `before`, for the retention
     * purge's dry run. Nothing else about the rows is read.
     *
     * @param input.before - Count notices with `receivedAt` strictly before this date.
     * @param tx - Optional transaction client.
     * @returns The number of purgeable rows.
     * @throws DbError if the query fails.
     */
    async countOlderThan(input: { readonly before: Date }, tx?: DrizzleClient): Promise<number> {
        return this.run('countOlderThan', { before: input.before.toISOString() }, async () => {
            const [row] = await this.getClient(tx)
                .select({ total: count() })
                .from(mailDeliveryEvents)
                .where(lt(mailDeliveryEvents.receivedAt, input.before));
            return row?.total ?? 0;
        });
    }

    /**
     * Hard-deletes at most `limit` notices received strictly before `before`. The
     * caller repeats until a batch comes back short.
     *
     * @param input.before - Delete notices with `receivedAt` strictly before this date.
     * @param input.limit - Most rows deleted by this call.
     * @param tx - Optional transaction client.
     * @returns The number of deleted rows.
     * @throws DbError if the delete fails.
     */
    async purgeOlderThan(
        input: { readonly before: Date; readonly limit: number },
        tx?: DrizzleClient
    ): Promise<number> {
        const context = { before: input.before.toISOString(), limit: input.limit };
        return this.run('purgeOlderThan', context, async () => {
            const db = this.getClient(tx);
            const rows = await db
                .delete(mailDeliveryEvents)
                .where(
                    inArray(
                        mailDeliveryEvents.id,
                        db
                            .select({ id: mailDeliveryEvents.id })
                            .from(mailDeliveryEvents)
                            .where(lt(mailDeliveryEvents.receivedAt, input.before))
                            .limit(input.limit)
                    )
                )
                .returning({ id: mailDeliveryEvents.id });
            return rows.length;
        });
    }

    /** Runs a query, logging it and turning a failure into a value-free {@link DbError}. */
    private async run<T>(method: string, context: unknown, query: () => Promise<T>): Promise<T> {
        try {
            const result = await query();
            try {
                logQuery(this.entityName, method, context, result);
            } catch {}
            return result;
        } catch (error) {
            const safe = toSafeDbError(error);
            try {
                logError(this.entityName, method, context, safe);
            } catch {}
            throw new DbError(this.entityName, method, context, safe.message, safe);
        }
    }
}

/** Singleton instance of {@link MailDeliveryEventModel}. */
export const mailDeliveryEventModel = new MailDeliveryEventModel();
