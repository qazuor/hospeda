import { and, count, eq, gte, inArray, or, sql } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { notificationLog } from '../../schemas/notification-log/notification_log.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';
import {
    ADDRESS_FREE_METADATA_KEYS,
    CLOSED_ACCOUNT_LOG_MARK,
    lockFingerprint,
    withoutAddress
} from './closedAccountAddress.ts';

/** Row type inferred from the notification_log table */
type NotificationLogRow = typeof notificationLog.$inferSelect;

/**
 * Statuses the email outbox sender writes to `notification_log` (HOS-1423).
 *
 * - `sent` / `failed`: one delivery attempt the provider accepted / refused.
 * - `bounced`: the provider reported a HARD bounce. A `bounced` row for an
 *   address is what suppresses every later mail to it (NUCLEO/07 §4.2 cause 1).
 * - `suppressed`: the mail was evaluated and not sent (deleted account,
 *   opt-out, daily cap, or an address that already bounced).
 * - `undeliverable`: the escalation record of a transactional mail that will
 *   never arrive (retries exhausted or hard bounce, NUCLEO/07 §1.3). It is not
 *   an attempt; it stands for the event a person looks at.
 */
export const EMAIL_ATTEMPT_LOG_STATUSES = [
    'sent',
    'failed',
    'bounced',
    'suppressed',
    'undeliverable'
] as const;

/** One status the outbox sender writes to `notification_log`. */
export type EmailAttemptLogStatus = (typeof EMAIL_ATTEMPT_LOG_STATUSES)[number];

/** Mail class recorded in `metadata.emailClass` (NUCLEO/07 §4.1). */
export type EmailDeliveryClass = 'transactional' | 'commercial';

/** Input of {@link NotificationLogModel.recordEmailAttempt}. */
export interface RecordEmailAttemptInput {
    /** Outbox row the record belongs to. */
    readonly outboxId: string;
    /** Address the mail went (or would have gone) to. */
    readonly recipient: string;
    /**
     * Fingerprint of the same address (HOS-4494). A `bounced` record of a closed account
     * keeps it instead of the address.
     */
    readonly recipientFingerprint?: string;
    /** Template identifier of the outbox row. */
    readonly template: string;
    /** Rendered subject, or the template id when nothing was rendered. */
    readonly subject: string;
    /** What happened. */
    readonly status: EmailAttemptLogStatus;
    /** Class of the mail; the daily cap counts `commercial` rows only. */
    readonly emailClass: EmailDeliveryClass;
    /** Instant of the record; also `sent_at` when `status` is `sent`. */
    readonly at: Date;
    /** Provider message id on a successful send. */
    readonly providerMessageId?: string | null;
    /** Failure, bounce or suppression reason. */
    readonly errorMessage?: string | null;
    /** Extra metadata merged into `metadata`. */
    readonly metadata?: Readonly<Record<string, unknown>>;
    readonly tx?: DrizzleClient;
}

/** Input of {@link NotificationLogModel.recordAppEmail}. */
export interface RecordAppEmailInput {
    /** Addresses the mail went to: one row each. */
    readonly recipients: readonly string[];
    /** Catalog key of the template. */
    readonly templateKey: string;
    /** Subject as sent. */
    readonly subject: string;
    /** What happened. */
    readonly status: 'sent' | 'failed' | 'skipped';
    /** Our own code for a failure. Never the provider's text, which can carry links. */
    readonly errorCode?: string | null;
    /** Provider message id, when the provider accepted the mail. */
    readonly providerMessageId?: string | null;
    /** Instant of the record; also `sent_at` when `status` is `sent`. */
    readonly at: Date;
    readonly tx?: DrizzleClient;
}

/** Input of {@link NotificationLogModel.hasHardBounce}. */
export interface HasHardBounceInput {
    readonly recipient: string;
    /**
     * Fingerprint of the same address (HOS-4494). Without it, a bounced address of a closed
     * account is not recognised.
     */
    readonly recipientFingerprint?: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link NotificationLogModel.forgetClosedAccountAddress}. */
export interface ForgetClosedAccountAddressInput {
    /** Address of the account that closes. */
    readonly recipient: string;
    /** Its keyed fingerprint. */
    readonly recipientFingerprint: string;
    /** Instant of the closure. */
    readonly at: Date;
    /** The transaction of the closure: the lock on the address lives in it. */
    readonly tx: DrizzleClient;
}

/** Input of {@link NotificationLogModel.recordProviderHardBounce}. */
export interface RecordProviderHardBounceInput {
    /** Address the provider reported as hard-bounced. */
    readonly recipient: string;
    /**
     * Fingerprint of the same address (HOS-4494). When a closed account left it, the bounce
     * is recorded with it, once, and the address is not written.
     */
    readonly recipientFingerprint?: string;
    /** Email provider that reported the bounce (e.g. `brevo`). */
    readonly provider: string;
    /**
     * Key that identifies the provider event. Stored as
     * `metadata.idempotencyKey`, whose partial UNIQUE index makes a redelivery
     * of the same event a no-op.
     */
    readonly idempotencyKey: string;
    /** Instant the provider reports for the event. */
    readonly at: Date;
    /** Provider message id of the bounced mail, when the event carries it. */
    readonly providerMessageId?: string | null;
    /** Bounce reason reported by the provider. */
    readonly reason?: string | null;
    readonly tx?: DrizzleClient;
}

/** Input of {@link NotificationLogModel.countSentByClassSince}. */
export interface CountSentByClassSinceInput {
    readonly recipient: string;
    readonly emailClass: EmailDeliveryClass;
    /** Lower bound (inclusive) of the window. */
    readonly since: Date;
    readonly tx?: DrizzleClient;
}

/**
 * Model for managing notification logs in the database.
 * Extends BaseModel to provide CRUD operations for notification log entities.
 *
 * Since HOS-1423 this table is the ONE record of every email attempt
 * (AC:U2:8): the outbox sender writes one row per attempt here and nowhere
 * else; `email_outbox` only holds queue state.
 */
export class NotificationLogModel extends BaseModelImpl<NotificationLogRow> {
    protected table = notificationLog;
    public entityName = 'notification_log';

    protected getTableName(): string {
        return 'notificationLog';
    }

    /**
     * Writes one record of an outbox mail: an attempt, a suppression or an
     * escalation.
     *
     * @param input - What happened to which outbox row.
     * @returns The inserted row.
     * @throws DbError if the insert fails.
     */
    async recordEmailAttempt(input: RecordEmailAttemptInput): Promise<NotificationLogRow> {
        const logContext = { outboxId: input.outboxId, status: input.status };
        try {
            const values = {
                type: input.template,
                channel: 'email',
                recipient: input.recipient,
                subject: input.subject,
                templateId: input.template,
                status: input.status,
                sentAt: input.status === 'sent' ? input.at : null,
                errorMessage: input.errorMessage ?? null,
                createdAt: input.at,
                metadata: {
                    ...(input.metadata ?? {}),
                    source: 'email_outbox',
                    outboxId: input.outboxId,
                    emailClass: input.emailClass,
                    messageId: input.providerMessageId ?? null
                }
            };
            const row =
                input.status === 'bounced'
                    ? (await this.insertBounce({ ...input, values })).row
                    : (
                          await this.getClient(input.tx)
                              .insert(notificationLog)
                              .values(values)
                              .returning()
                      )[0];
            if (!row) {
                throw new Error('notification_log insert returned no row');
            }
            this.logOk('recordEmailAttempt', logContext, row.id);
            return row;
        } catch (error) {
            this.fail('recordEmailAttempt', logContext, toSafeDbError(error));
        }
    }

    /**
     * Writes the record of a mail sent outside the outbox (account verification, password
     * reset, conversations, newsletter confirmation), one row per recipient (HOS-3773).
     *
     * Those mails carry single-use links, so the input has no room for a body, props or
     * URL, and a failure is logged without the row's values.
     *
     * @param input - What was sent, to whom and with what outcome.
     * @throws DbError if the insert fails.
     */
    async recordAppEmail(input: RecordAppEmailInput): Promise<void> {
        if (input.recipients.length === 0) return;
        const logContext = { templateKey: input.templateKey, status: input.status };
        try {
            await this.getClient(input.tx)
                .insert(notificationLog)
                .values(
                    input.recipients.map((recipient) => ({
                        type: input.templateKey,
                        channel: 'email',
                        recipient,
                        subject: input.subject,
                        templateId: input.templateKey,
                        status: input.status,
                        sentAt: input.status === 'sent' ? input.at : null,
                        errorMessage: input.errorCode ?? null,
                        createdAt: input.at,
                        metadata: {
                            source: 'app_email',
                            messageId: input.providerMessageId ?? null
                        }
                    }))
                );
            this.logOk('recordAppEmail', logContext, input.recipients.length);
        } catch (error) {
            this.fail('recordAppEmail', logContext, toSafeDbError(error));
        }
    }

    /**
     * Records a hard bounce the provider reported AFTER accepting the mail (its
     * webhook), as the `bounced` row that suppresses every later mail to the
     * address (HOS-1627, AC:U2:12).
     *
     * Idempotent: the row carries `metadata.idempotencyKey`, covered by the
     * partial UNIQUE index `idx_notification_log_idempotency_key`, and the
     * insert is `ON CONFLICT DO NOTHING`. The same event delivered twice
     * leaves one row.
     *
     * @param input - Recipient, provider event key and details.
     * @returns `inserted: false` when the event was already recorded.
     * @throws DbError if the insert fails for any other reason.
     */
    async recordProviderHardBounce(
        input: RecordProviderHardBounceInput
    ): Promise<{ readonly inserted: boolean }> {
        const logContext = { op: 'recordProviderHardBounce', provider: input.provider };
        try {
            const values = {
                type: 'email_hard_bounce',
                channel: 'email',
                recipient: input.recipient,
                subject: 'hard_bounce',
                templateId: null,
                status: 'bounced',
                sentAt: null,
                errorMessage: input.reason ?? null,
                createdAt: input.at,
                metadata: {
                    source: 'provider_webhook',
                    kind: 'provider_bounce',
                    provider: input.provider,
                    messageId: input.providerMessageId ?? null,
                    idempotencyKey: input.idempotencyKey
                }
            };
            const { row } = await this.insertBounce({ ...input, values, once: true });
            const inserted = row !== undefined;
            this.logOk('recordProviderHardBounce', logContext, inserted);
            return { inserted };
        } catch (error) {
            // The driver's error quotes the bound values: the address and its fingerprint.
            this.fail('recordProviderHardBounce', logContext, toSafeDbError(error));
        }
    }

    /**
     * Whether an address has ever hard-bounced. A hard bounce suppresses every
     * later mail to that address, forever (DEC-MAIL-001 📌1), so there is no
     * time window. The comparison is case-insensitive, by address or by the fingerprint a
     * closed account left (HOS-4494).
     *
     * @param input - Recipient address and its fingerprint.
     * @returns `true` when a `bounced` row exists for the address.
     * @throws DbError if the query fails.
     */
    async hasHardBounce(input: HasHardBounceInput): Promise<boolean> {
        const db = this.getClient(input.tx);
        const logContext = { op: 'hasHardBounce' };
        const sameAddress = sql`lower(${notificationLog.recipient}) = lower(${input.recipient})`;
        try {
            const rows = await db
                .select({ id: notificationLog.id })
                .from(notificationLog)
                .where(
                    and(
                        eq(notificationLog.status, 'bounced'),
                        input.recipientFingerprint
                            ? or(
                                  sameAddress,
                                  eq(
                                      notificationLog.recipientFingerprint,
                                      input.recipientFingerprint
                                  )
                              )
                            : sameAddress
                    )
                )
                .limit(1);
            this.logOk('hasHardBounce', logContext, rows.length);
            return rows.length > 0;
        } catch (error) {
            // The driver's error quotes the bound values: the address and its fingerprint.
            this.fail('hasHardBounce', logContext, toSafeDbError(error));
        }
    }

    /**
     * Forgets the address of an account that closes (HOS-4494). `bounced` rows are never
     * purged, so on them the address is replaced by its fingerprint: it stays suppressed
     * without staying written. With none, it leaves a mark that suppresses nothing and makes
     * a later bounce be recorded by fingerprint (`CLOSED_ACCOUNT_LOG_MARK`).
     *
     * Everything else that can name the person goes too: the subject, the provider's text,
     * and every `metadata` key outside a short list (`idempotencyKey` is built with the
     * address). Rows of any other status are left alone: retention purges them.
     *
     * Safe to repeat: a replaced row has no address left to match, and a fingerprint already
     * stored is not marked again.
     *
     * @param input - The address, its fingerprint and the instant of the closure.
     * @returns How many rows were replaced.
     * @throws DbError if a write fails. The error carries no value of the row.
     */
    async forgetClosedAccountAddress(
        input: ForgetClosedAccountAddressInput
    ): Promise<{ readonly replaced: number }> {
        const db = this.getClient(input.tx);
        const logContext = { op: 'forgetClosedAccountAddress' };
        try {
            // Its own statement: the update below then sees a bounce that was in flight.
            await lockFingerprint({ tx: db, recipientFingerprint: input.recipientFingerprint });
            const rows = await db
                .update(notificationLog)
                .set({
                    recipient: '',
                    recipientFingerprint: input.recipientFingerprint,
                    subject: sql`${notificationLog.type}`,
                    errorMessage: null,
                    metadata: sql`(
                        SELECT coalesce(jsonb_object_agg(entry.key, entry.value), '{}'::jsonb)
                        FROM jsonb_each(coalesce(${notificationLog.metadata}, '{}'::jsonb)) AS entry
                        WHERE ${inArray(sql`entry.key`, [...ADDRESS_FREE_METADATA_KEYS])}
                    )`
                })
                .where(
                    and(
                        eq(notificationLog.status, 'bounced'),
                        sql`lower(${notificationLog.recipient}) = lower(${input.recipient.trim()})`
                    )
                )
                .returning({ id: notificationLog.id });
            if ((await this.readFingerprint(input)) === null) {
                await db.insert(notificationLog).values({
                    type: CLOSED_ACCOUNT_LOG_MARK,
                    channel: 'email',
                    recipient: '',
                    recipientFingerprint: input.recipientFingerprint,
                    subject: CLOSED_ACCOUNT_LOG_MARK,
                    status: CLOSED_ACCOUNT_LOG_MARK,
                    createdAt: input.at
                });
            }
            this.logOk('forgetClosedAccountAddress', logContext, rows.length);
            return { replaced: rows.length };
        } catch (error) {
            this.fail('forgetClosedAccountAddress', logContext, toSafeDbError(error));
        }
    }

    /**
     * Writes a `bounced` row, without the address if its account closed. The lock is what
     * makes the answer hold until the insert: a closure either finds the row or has already
     * left its fingerprint.
     */
    private async insertBounce(input: {
        readonly values: typeof notificationLog.$inferInsert & {
            readonly metadata: Record<string, unknown>;
        };
        readonly recipientFingerprint?: string;
        /** Write nothing when the bounce is already recorded. */
        readonly once?: boolean;
        readonly tx?: DrizzleClient;
    }): Promise<{ readonly row: NotificationLogRow | undefined }> {
        const { values, recipientFingerprint, once } = input;
        return this.getClient(input.tx).transaction(async (tx) => {
            if (recipientFingerprint) await lockFingerprint({ tx, recipientFingerprint });
            const known = await this.readFingerprint({ recipientFingerprint, tx });
            if (once && known === 'bounced') return { row: undefined };
            const insert = tx
                .insert(notificationLog)
                .values(known ? withoutAddress({ values, recipientFingerprint }) : values);
            const rows = await (once ? insert.onConflictDoNothing() : insert).returning();
            return { row: rows[0] };
        });
    }

    /**
     * What a closed account left for a fingerprint: a `bounced` row, only the mark, or
     * nothing.
     */
    private async readFingerprint(input: {
        readonly recipientFingerprint?: string;
        readonly tx?: DrizzleClient;
    }): Promise<'bounced' | 'marked' | null> {
        if (!input.recipientFingerprint) return null;
        const rows = await this.getClient(input.tx)
            .selectDistinct({ status: notificationLog.status })
            .from(notificationLog)
            .where(eq(notificationLog.recipientFingerprint, input.recipientFingerprint));
        if (rows.length === 0) return null;
        return rows.some((row) => row.status === 'bounced') ? 'bounced' : 'marked';
    }

    /**
     * Counts the mails of one class SENT to an address since an instant. The
     * daily cap (NUCLEO/07 §4.3) counts per recipient, never globally.
     *
     * @param input - Recipient, class and window start.
     * @returns The number of `sent` rows.
     * @throws DbError if the query fails.
     */
    async countSentByClassSince(input: CountSentByClassSinceInput): Promise<number> {
        const db = this.getClient(input.tx);
        const logContext = { op: 'countSentByClassSince', emailClass: input.emailClass };
        try {
            const rows = await db
                .select({ total: count() })
                .from(notificationLog)
                .where(
                    and(
                        eq(notificationLog.status, 'sent'),
                        sql`lower(${notificationLog.recipient}) = lower(${input.recipient})`,
                        sql`${notificationLog.metadata}->>'emailClass' = ${input.emailClass}`,
                        gte(notificationLog.createdAt, input.since)
                    )
                );
            const total = Number(rows[0]?.total ?? 0);
            this.logOk('countSentByClassSince', logContext, total);
            return total;
        } catch (error) {
            this.fail('countSentByClassSince', logContext, error);
        }
    }

    /** Logs a successful query; logging never breaks the operation. */
    private logOk(method: string, context: unknown, result: unknown): void {
        try {
            logQuery(this.entityName, method, context, result);
        } catch {}
    }

    /** Logs and rethrows as a {@link DbError} that keeps the original error as `cause`. */
    private fail(method: string, context: unknown, error: unknown): never {
        const err = error instanceof Error ? error : new Error(String(error));
        try {
            logError(this.entityName, method, context, err);
        } catch {}
        throw new DbError(this.entityName, method, context, err.message, err);
    }
}

/** Singleton instance of NotificationLogModel for use across the application. */
export const notificationLogModel = new NotificationLogModel();
