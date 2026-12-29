/**
 * @module models/commercial-proposal/commercial-proposal-sends.model
 *
 * The emails sent for the versions of a proposal (HOS-3290): one row per
 * message with the status of its recipient. The message body is never read.
 */

import { desc, eq, inArray, sql } from 'drizzle-orm';
import { commercialProposalVersions } from '../../schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import {
    directEmailMessages,
    type InsertDirectEmailMessage
} from '../../schemas/direct-email/direct_email_message.dbschema.ts';
import { directEmailRecipients } from '../../schemas/direct-email/direct_email_recipient.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { runSafely } from './commercial-proposal-model-support.ts';

const ENTITY_NAME = 'commercialProposalSends';

/** Columns a new proposal email message takes. */
export type NewProposalMessage = Pick<
    InsertDirectEmailMessage,
    | 'subject'
    | 'bodyJson'
    | 'sentBy'
    | 'fromEmail'
    | 'replyToEmail'
    | 'idempotencyKey'
    | 'commercialProposalVersionId'
>;

/** One email of a version as stored. */
export interface ProposalSendRow {
    /** Id of the message. */
    readonly id: string;
    readonly versionId: string;
    readonly to: string;
    readonly subject: string;
    readonly status: (typeof directEmailRecipients.$inferSelect)['status'];
    readonly errorMessage: string | null;
    readonly createdAt: Date;
}

/** Read model of the emails of a proposal. */
export class CommercialProposalSendsModel {
    /**
     * Inserts the message of a proposal email, linked to its version in the same
     * INSERT so a crash can never leave it visible in the direct email history.
     * `ON CONFLICT DO NOTHING` on the idempotency key lets two simultaneous
     * requests race without aborting: the loser reads the winner's row.
     *
     * @param input - The values and an optional transaction
     * @returns The message id, or `null` when the key was already used
     * @throws DbError if the insert fails for another reason
     */
    async insertProposalMessage(input: {
        readonly values: NewProposalMessage;
        readonly tx?: DrizzleClient;
    }): Promise<string | null> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'insertProposalMessage',
            ids: { versionId: input.values.commercialProposalVersionId },
            tx: input.tx,
            query: async (client) => {
                const [row] = await client
                    .insert(directEmailMessages)
                    .values({ ...input.values, templateId: null })
                    .onConflictDoNothing({ target: directEmailMessages.idempotencyKey })
                    .returning({ id: directEmailMessages.id });
                return row?.id ?? null;
            }
        });
    }

    /**
     * The emails of several versions, newest first. A message with several
     * recipients reads as the one the version names, else the latest sent, as
     * the list does.
     *
     * @param input - The version ids and an optional transaction
     * @returns One row per message
     * @throws DbError if the query fails
     */
    async findByVersionIds(input: {
        readonly versionIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<readonly ProposalSendRow[]> {
        if (input.versionIds.length === 0) return [];
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findByVersionIds',
            ids: { versionIds: input.versionIds },
            tx: input.tx,
            query: async (client) => {
                const rows = await client
                    .selectDistinctOn([directEmailMessages.id], {
                        id: directEmailMessages.id,
                        versionId: commercialProposalVersions.id,
                        to: directEmailRecipients.email,
                        subject: directEmailMessages.subject,
                        status: directEmailRecipients.status,
                        errorMessage: directEmailRecipients.errorMessage,
                        createdAt: directEmailMessages.createdAt
                    })
                    .from(directEmailMessages)
                    .innerJoin(
                        commercialProposalVersions,
                        eq(
                            commercialProposalVersions.id,
                            directEmailMessages.commercialProposalVersionId
                        )
                    )
                    .innerJoin(
                        directEmailRecipients,
                        eq(directEmailRecipients.messageId, directEmailMessages.id)
                    )
                    .where(inArray(commercialProposalVersions.id, [...input.versionIds]))
                    .orderBy(
                        directEmailMessages.id,
                        desc(
                            sql`lower(${directEmailRecipients.email}) = lower(${commercialProposalVersions.recipientEmail})`
                        ),
                        sql`${directEmailRecipients.sentAt} DESC NULLS LAST`,
                        desc(directEmailRecipients.id)
                    );
                return rows.sort(
                    (a, b) =>
                        b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id)
                );
            }
        });
    }
}
