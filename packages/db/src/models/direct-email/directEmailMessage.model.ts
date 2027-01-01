import type { DirectEmailMessage, DirectEmailMessageListItem } from '@repo/schemas';
import { DirectEmailRecipientStatusEnum } from '@repo/schemas';
import { and, count, desc, eq, getTableColumns, isNull } from 'drizzle-orm';
import { BaseModelImpl } from '../../base/base.model.ts';
import { getDb } from '../../client.ts';
import { directEmailMessages } from '../../schemas/direct-email/direct_email_message.dbschema.ts';
import { directEmailRecipients } from '../../schemas/direct-email/direct_email_recipient.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { safeIlike } from '../../utils/drizzle-helpers.ts';
import { DbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';
import { failIntegrationModel } from '../integration/integration-model-error.ts';

/** Recipient rows written per statement when a group send is frozen. */
const GROUP_RECIPIENT_BATCH_SIZE = 500;

/** A group send as confirmed, ready to be frozen. */
export interface CreateDirectEmailGroupSendInput {
    readonly message: {
        readonly subject: string;
        readonly bodyJson: unknown;
        readonly templateId: string | null;
        readonly sentBy: string;
        readonly fromEmail: string;
        readonly fromName: string;
        readonly replyToEmail: string;
        readonly idempotencyKey: string;
        readonly segmentKey: string;
    };
    /** Everybody the send reaches, each with their own opt-out token. */
    readonly recipients: readonly {
        readonly userId: string;
        readonly email: string;
        readonly optOutToken: string;
    }[];
    readonly tx?: DrizzleClient;
}

/** What tells whether a repeated idempotency key repeats the same group send. */
export interface DirectEmailSendIdentity {
    readonly id: string;
    readonly sentBy: string;
    readonly subject: string;
    readonly bodyJson: unknown;
    /** `null` when the addresses were typed by hand. */
    readonly segmentKey: string | null;
    readonly audienceTotal: number | null;
}

/** What a group send writes to everybody, frozen when it was confirmed. */
export interface DirectEmailGroupContent {
    readonly subject: string;
    readonly bodyJson: DirectEmailMessage['bodyJson'];
    readonly fromEmail: string;
    /** `null` when the addresses were typed by hand. */
    readonly fromName: string | null;
    readonly replyToEmail: string;
}

/**
 * Columns of the history: the proposal link is never selected, so it cannot
 * reach a response.
 */
const { commercialProposalVersionId: _proposalLink, ...HISTORY_COLUMNS } =
    getTableColumns(directEmailMessages);

/**
 * What the direct email history shows. Commercial proposal emails carry the
 * proposal link and are left out (HOS-3316, AC-3.6): an admin with
 * `DIRECT_EMAIL_VIEW` may not have the proposal permission.
 */
const isDirectEmail = isNull(directEmailMessages.commercialProposalVersionId);

/**
 * A message read by idempotency key: the history columns plus the proposal link,
 * which the idempotent replay must see to refuse a key first used by a proposal
 * (HOS-3315). The link never reaches a response.
 */
export type DirectEmailMessageByKey = DirectEmailMessage & {
    readonly commercialProposalVersionId: string | null;
};

/** Input of {@link DirectEmailMessageModel.findPageWithRecipientCount}. */
export interface DirectEmailMessagePageInput {
    readonly page: number;
    readonly pageSize: number;
    /** Case-insensitive text matched against the subject. */
    readonly search?: string;
}

/**
 * Model for `direct_email_message` (HOS-2685). Messages are an append-only
 * history: nothing soft-deletes them.
 */
export class DirectEmailMessageModel extends BaseModelImpl<DirectEmailMessage> {
    protected table = directEmailMessages;
    public entityName = 'directEmailMessages';

    protected getTableName(): string {
        return 'directEmailMessages';
    }

    /**
     * One page of the history, newest first, each row with its recipient count.
     * Commercial proposal emails are not part of it.
     *
     * @param input - Page, page size and optional subject search
     * @param tx - Optional transaction client
     * @returns The page and the total of matching messages
     */
    async findPageWithRecipientCount(
        input: DirectEmailMessagePageInput,
        tx?: DrizzleClient
    ): Promise<{ items: DirectEmailMessageListItem[]; total: number }> {
        const db = this.getClient(tx);
        const logContext = { ...input };
        try {
            const where = and(
                isDirectEmail,
                input.search ? safeIlike(directEmailMessages.subject, input.search) : undefined
            );
            const [rows, totals] = await Promise.all([
                db
                    .select({
                        message: HISTORY_COLUMNS,
                        // `$count` keeps the table names. A plain sql`` loses them in a select
                        // from one table, so `id` meant the recipient's (HOS-4606).
                        recipientCount: db.$count(
                            directEmailRecipients,
                            eq(directEmailRecipients.messageId, directEmailMessages.id)
                        )
                    })
                    .from(directEmailMessages)
                    .where(where)
                    .orderBy(desc(directEmailMessages.createdAt))
                    .limit(input.pageSize)
                    .offset((input.page - 1) * input.pageSize),
                db.select({ total: count() }).from(directEmailMessages).where(where)
            ]);
            const items = rows.map((row) => ({
                ...row.message,
                recipientCount: row.recipientCount
                // DRIZZLE-LIMITATION: select() rows carry the unknown-typed jsonb / branded pgEnum columns; cast to the canonical schema type.
            })) as unknown as DirectEmailMessageListItem[];
            const total = totals[0]?.total ?? 0;
            logQuery(this.entityName, 'findPageWithRecipientCount', logContext, { total });
            return { items, total };
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            logError(this.entityName, 'findPageWithRecipientCount', logContext, err);
            throw new DbError(
                this.entityName,
                'findPageWithRecipientCount',
                logContext,
                err.message
            );
        }
    }

    /**
     * Reads one message of the history by id. A commercial proposal email
     * answers `null`, as an unknown id does.
     *
     * @param id - Message id
     * @param tx - Optional transaction client
     * @returns The message, or `null`
     */
    async findMessageById(id: string, tx?: DrizzleClient): Promise<DirectEmailMessage | null> {
        const db = this.getClient(tx);
        const rows = await db
            .select(HISTORY_COLUMNS)
            .from(directEmailMessages)
            .where(and(eq(directEmailMessages.id, id), isDirectEmail))
            .limit(1);
        // DRIZZLE-LIMITATION: jsonb column is `unknown`; cast back to the canonical schema type.
        return (rows[0] as unknown as DirectEmailMessage) ?? null;
    }

    /**
     * Reads the message a compose session already sent. It is NOT filtered: a
     * key used by a proposal email has to be seen to be refused (HOS-3315), so
     * the proposal link is read alongside the history columns.
     *
     * @param idempotencyKey - Client UUID of the compose session
     * @param tx - Optional transaction client
     * @returns The message, or `null` when that key was never used
     */
    async findByIdempotencyKey(
        idempotencyKey: string,
        tx?: DrizzleClient
    ): Promise<DirectEmailMessageByKey | null> {
        const db = this.getClient(tx);
        const rows = await db
            .select()
            .from(directEmailMessages)
            .where(eq(directEmailMessages.idempotencyKey, idempotencyKey))
            .limit(1);
        // DRIZZLE-LIMITATION: jsonb column is `unknown`; cast back to the canonical schema type.
        return (rows[0] as unknown as DirectEmailMessageByKey) ?? null;
    }

    /**
     * Reads what a compose session already sent, to answer a repeated group send.
     *
     * @param input.idempotencyKey - Client UUID of the compose session
     * @param input.tx - Optional transaction client
     * @returns The send, or `null` when that key was never used
     */
    async findSendIdentity(input: {
        readonly idempotencyKey: string;
        readonly tx?: DrizzleClient;
    }): Promise<DirectEmailSendIdentity | null> {
        const [row] = await this.getClient(input.tx)
            .select({
                id: directEmailMessages.id,
                sentBy: directEmailMessages.sentBy,
                subject: directEmailMessages.subject,
                bodyJson: directEmailMessages.bodyJson,
                segmentKey: directEmailMessages.segmentKey,
                audienceTotal: directEmailMessages.audienceTotal
            })
            .from(directEmailMessages)
            .where(eq(directEmailMessages.idempotencyKey, input.idempotencyKey))
            .limit(1);
        return row ?? null;
    }

    /**
     * Reads what a group send writes, for the run that sends it (HOS-3828).
     *
     * @param input.messageId - Message id
     * @param input.tx - Optional transaction client
     * @returns The content and sender, or `null` when no message has that id
     */
    async findGroupContent(input: {
        readonly messageId: string;
        readonly tx?: DrizzleClient;
    }): Promise<DirectEmailGroupContent | null> {
        const [row] = await this.getClient(input.tx)
            .select({
                subject: directEmailMessages.subject,
                bodyJson: directEmailMessages.bodyJson,
                fromEmail: directEmailMessages.fromEmail,
                fromName: directEmailMessages.fromName,
                replyToEmail: directEmailMessages.replyToEmail
            })
            .from(directEmailMessages)
            .where(eq(directEmailMessages.id, input.messageId))
            .limit(1);
        // DRIZZLE-LIMITATION: jsonb column is `unknown`; cast back to the canonical schema type.
        return (row as DirectEmailGroupContent | undefined) ?? null;
    }

    /**
     * Freezes a group send (HOS-3822): the message in `queued` and one `pending` row per
     * person, all or nothing. Inside a caller's transaction it uses a savepoint, so the caller
     * can still read after a refused insert.
     *
     * @param input - The message, its recipients and an optional transaction
     * @returns The id of the new message
     * @throws {DbError} On any failure. Its `cause` keeps the SQLSTATE and the constraint, and
     *   no address or token.
     */
    async createGroupSend(
        input: CreateDirectEmailGroupSendInput
    ): Promise<{ readonly id: string }> {
        const { message, recipients } = input;
        const logContext = { segmentKey: message.segmentKey, recipients: recipients.length };
        try {
            const id = await (input.tx ?? getDb()).transaction(async (tx) => {
                const [row] = await tx
                    .insert(directEmailMessages)
                    .values({ ...message, groupStatus: 'queued', audienceTotal: recipients.length })
                    .returning({ id: directEmailMessages.id });
                if (!row) throw new Error('Group send insert returned no row');
                for (let i = 0; i < recipients.length; i += GROUP_RECIPIENT_BATCH_SIZE) {
                    await tx.insert(directEmailRecipients).values(
                        recipients
                            .slice(i, i + GROUP_RECIPIENT_BATCH_SIZE)
                            .map(({ userId, email, optOutToken }) => ({
                                messageId: row.id,
                                userId,
                                email,
                                optOutToken,
                                status: DirectEmailRecipientStatusEnum.PENDING
                            }))
                    );
                }
                return row.id;
            });
            logQuery(this.entityName, 'createGroupSend', logContext, { id });
            return { id };
        } catch (error) {
            return failIntegrationModel({
                entity: this.entityName,
                method: 'createGroupSend',
                context: logContext,
                error,
                redact: true
            });
        }
    }
}
