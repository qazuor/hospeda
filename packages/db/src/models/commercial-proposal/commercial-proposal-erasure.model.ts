/**
 * @module models/commercial-proposal/commercial-proposal-erasure.model
 *
 * Retention queries of commercial proposals (HOS-3322, spec section 17.1):
 * finding the proposals whose personal data is overdue, and erasing one inside a
 * single transaction. Only ids and counts ever reach a log or a rethrown error,
 * because a proposal row holds a prospect's name and email.
 */

import { and, asc, eq, isNull, lt, notInArray, sql } from 'drizzle-orm';
import { commercialProposals } from '../../schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { runSafely } from './commercial-proposal-model-support.ts';

const ENTITY_NAME = 'commercialProposalErasure';

/** Model of the retention erasure of commercial proposals. */
export class CommercialProposalErasureModel {
    /**
     * The ids of the proposals with no erasure and no agreement whose last
     * activity is before the cutoff, oldest first, at most `limit`. No row is
     * locked here: the erasure re-checks under a lock. Ids in `excludeIds` are
     * skipped, so a run can go past proposals that already failed without
     * re-selecting them.
     *
     * @param input - The cutoff instant, the batch size, the ids to skip and an
     *   optional transaction
     * @returns The candidate ids, oldest activity first
     * @throws DbError if the query fails
     */
    async findCandidateIds(input: {
        readonly cutoff: Date;
        readonly limit: number;
        readonly excludeIds?: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<readonly string[]> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findCandidateIds',
            ids: { cutoff: input.cutoff.toISOString(), limit: input.limit },
            tx: input.tx,
            query: async (client) => {
                const conditions = [
                    isNull(commercialProposals.erasedAt),
                    // A converted proposal is never erased (phase 5).
                    isNull(commercialProposals.agreementId),
                    lt(commercialProposals.lastActivityAt, input.cutoff)
                ];
                if (input.excludeIds && input.excludeIds.length > 0) {
                    conditions.push(notInArray(commercialProposals.id, [...input.excludeIds]));
                }
                const rows = await client
                    .select({ id: commercialProposals.id })
                    .from(commercialProposals)
                    .where(and(...conditions))
                    .orderBy(asc(commercialProposals.lastActivityAt))
                    .limit(input.limit);
                return rows.map((row) => row.id);
            }
        });
    }

    /**
     * Erases one proposal, inside the caller's transaction. It sets the
     * transaction-local erasure flag, locks the row with `FOR UPDATE SKIP LOCKED`
     * and re-checks the conditions, then blanks every version (drafts included),
     * deletes the stored PDFs and the direct email rows of its sends, clears the
     * linked account and the answer note, and stamps `erased_at`.
     *
     * A row that was already erased, that became an agreement meanwhile, or whose
     * activity is no longer overdue, is left untouched and answered `false`. Any
     * other failure rolls back this proposal alone.
     *
     * @param input - The id, the cutoff, the erase instant and the transaction
     * @returns `true` when this proposal was erased
     * @throws DbError if the erase fails
     */
    async eraseProposal(input: {
        readonly id: string;
        readonly cutoff: Date;
        readonly now: Date;
        readonly tx: DrizzleClient;
    }): Promise<boolean> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'eraseProposal',
            ids: { id: input.id },
            tx: input.tx,
            query: async (client) => {
                await client.execute(
                    sql`SELECT set_config('hospeda.commercial_proposal_erasure', ${input.id}, true)`
                );
                const locked = await client.execute(
                    sql`
                        SELECT id FROM commercial_proposal
                        WHERE id = ${input.id}::uuid
                          AND erased_at IS NULL
                          AND agreement_id IS NULL
                          AND last_activity_at < ${input.cutoff.toISOString()}::timestamptz
                        FOR UPDATE SKIP LOCKED
                    `
                );
                // DRIZZLE-LIMITATION: execute() returns rows loosely typed; only their count is read.
                const lockedRows = (locked as unknown as { readonly rows: unknown[] }).rows;
                if (lockedRows.length === 0) {
                    return false;
                }
                // Blank every version, drafts included. The 076 trigger allows only
                // this exact set of changes under the transaction-local flag.
                await client.execute(
                    sql`
                        UPDATE commercial_proposal_version
                        SET recipient_name = '',
                            recipient_email = '',
                            recipient_company = NULL,
                            content = jsonb_set(content, '{items}', '[]'::jsonb)
                        WHERE proposal_id = ${input.id}::uuid
                    `
                );
                await client.execute(
                    sql`
                        DELETE FROM commercial_proposal_document
                        WHERE version_id IN (
                            SELECT id FROM commercial_proposal_version
                            WHERE proposal_id = ${input.id}::uuid
                        )
                    `
                );
                await client.execute(
                    sql`
                        DELETE FROM direct_email_message
                        WHERE commercial_proposal_version_id IN (
                            SELECT id FROM commercial_proposal_version
                            WHERE proposal_id = ${input.id}::uuid
                        )
                    `
                );
                await client
                    .update(commercialProposals)
                    .set({ linkedUserId: null, outcomeNote: null, erasedAt: input.now })
                    .where(eq(commercialProposals.id, input.id));
                return true;
            }
        });
    }
}
