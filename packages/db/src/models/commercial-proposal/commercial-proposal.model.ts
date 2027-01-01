/**
 * @module models/commercial-proposal/commercial-proposal.model
 *
 * Writes and reads of `commercial_proposal` (HOS-3250).
 *
 * **Why NOT BaseModelImpl:** its `create` and `update` log the whole row, also
 * when they fail, and these rows are tied to personal data. It also assumes
 * `deleted_at` columns this table does not have.
 *
 * Business instants (`lastActivityAt`, `outcomeAt`) always come from the caller,
 * which holds the injected clock.
 */

import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
    commercialProposals,
    type InsertCommercialProposal,
    type SelectCommercialProposal
} from '../../schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import { users } from '../../schemas/user/user.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { type ProposalRowInput, runSafely } from './commercial-proposal-model-support.ts';

const ENTITY_NAME = 'commercialProposal';

/** Columns a new proposal takes. */
export type NewCommercialProposal = Pick<
    InsertCommercialProposal,
    'linkedUserId' | 'lastActivityAt' | 'createdBy'
>;

/** The recorded answer of a customer. */
export interface CommercialProposalOutcomeValues {
    readonly outcome: NonNullable<SelectCommercialProposal['outcome']>;
    readonly outcomeVersionId: string;
    readonly outcomeNote: string | null;
    readonly outcomeAt: Date;
    readonly outcomeBy: string;
}

/** Model of `commercial_proposal`. */
export class CommercialProposalModel {
    /**
     * Inserts a proposal. Its `number` is assigned by the database.
     *
     * @param input - The values and an optional transaction
     * @returns The inserted row
     * @throws DbError if the insert fails
     */
    async insertProposal(input: {
        readonly values: NewCommercialProposal;
        readonly tx?: DrizzleClient;
    }): Promise<SelectCommercialProposal> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'insertProposal',
            ids: { createdBy: input.values.createdBy },
            tx: input.tx,
            query: async (client) => {
                const [row] = await client
                    .insert(commercialProposals)
                    .values(input.values)
                    .returning();
                if (!row) throw new Error('insert returned no row');
                return row;
            }
        });
    }

    /**
     * Reads one proposal.
     *
     * @param input - The id and an optional transaction
     * @returns The row, or `null`
     * @throws DbError if the query fails
     */
    async findById(input: ProposalRowInput): Promise<SelectCommercialProposal | null> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findById',
            ids: { id: input.id },
            tx: input.tx,
            query: async (client) => {
                const [row] = await client
                    .select()
                    .from(commercialProposals)
                    .where(eq(commercialProposals.id, input.id))
                    .limit(1);
                return row ?? null;
            }
        });
    }

    /**
     * Reads one proposal and locks its row until the transaction ends. Every
     * state transition goes through this.
     *
     * @param input - The id and the transaction that holds the lock
     * @returns The locked row, or `null`
     * @throws DbError if the query fails
     */
    async lockById(input: {
        readonly id: string;
        readonly tx: DrizzleClient;
    }): Promise<SelectCommercialProposal | null> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'lockById',
            ids: { id: input.id },
            tx: input.tx,
            query: async (client) => {
                const [row] = await client
                    .select()
                    .from(commercialProposals)
                    .where(eq(commercialProposals.id, input.id))
                    .for('update');
                return row ?? null;
            }
        });
    }

    /**
     * Records activity on a proposal, which postpones its erasure.
     *
     * @param input - The id, the instant and the transaction
     * @returns `false` when no proposal has that id
     * @throws DbError if the update fails
     */
    async touchActivity(input: {
        readonly id: string;
        readonly at: Date;
        readonly tx?: DrizzleClient;
    }): Promise<boolean> {
        return this.update('touchActivity', input, { lastActivityAt: input.at });
    }

    /**
     * Stores the customer's answer.
     *
     * @param input - The id, the answer and an optional transaction
     * @returns `false` when no proposal has that id
     * @throws DbError if the update fails
     */
    async setOutcome(
        input: ProposalRowInput & { readonly values: CommercialProposalOutcomeValues }
    ): Promise<boolean> {
        return this.update('setOutcome', input, input.values);
    }

    /**
     * Clears the answer, on undo or when a new version is issued.
     *
     * @param input - The id and an optional transaction
     * @returns `false` when no proposal has that id
     * @throws DbError if the update fails
     */
    async clearOutcome(input: ProposalRowInput): Promise<boolean> {
        return this.update('clearOutcome', input, {
            outcome: null,
            outcomeVersionId: null,
            outcomeNote: null,
            outcomeAt: null,
            outcomeBy: null
        });
    }

    /**
     * Links or unlinks an account.
     *
     * @param input - The id, the account or `null`, and an optional transaction
     * @returns `false` when no proposal has that id
     * @throws DbError if the update fails
     */
    async setLinkedUser(
        input: ProposalRowInput & { readonly linkedUserId: string | null }
    ): Promise<boolean> {
        return this.update('setLinkedUser', input, { linkedUserId: input.linkedUserId });
    }

    /**
     * Marks a proposal as converted into an agreement (phase 5). It only writes
     * when `agreement_id` is still NULL, so a second conversion is a no-op, and
     * reports whether it did.
     *
     * Call it only from a transition of `withLockedProposal` (service-core),
     * which locks the row and refuses an erased or converted proposal. This
     * method checks neither: on an erased one only the table's CHECK stops the
     * write, and that failure reaches the client as a 500.
     *
     * @param input - The id, the agreement, the instant and who, with an
     *   optional transaction
     * @returns `true` when this call stored the conversion
     * @throws DbError if the update fails
     */
    async markConverted(input: {
        readonly id: string;
        readonly agreementId: string;
        readonly at: Date;
        readonly by: string;
        readonly tx?: DrizzleClient;
    }): Promise<boolean> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'markConverted',
            ids: { id: input.id, agreementId: input.agreementId },
            tx: input.tx,
            query: async (client) => {
                const rows = await client
                    .update(commercialProposals)
                    .set({
                        agreementId: input.agreementId,
                        convertedAt: input.at,
                        convertedBy: input.by
                    })
                    .where(
                        and(
                            eq(commercialProposals.id, input.id),
                            isNull(commercialProposals.agreementId)
                        )
                    )
                    .returning({ id: commercialProposals.id });
                return rows.length > 0;
            }
        });
    }

    /**
     * Deletes a proposal that was never issued, with its draft.
     *
     * @param input - The id and an optional transaction
     * @returns `false` when no proposal has that id
     * @throws DbError if the delete fails
     */
    async deleteProposal(input: ProposalRowInput): Promise<boolean> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'deleteProposal',
            ids: { id: input.id },
            tx: input.tx,
            query: async (client) => {
                const rows = await client
                    .delete(commercialProposals)
                    .where(eq(commercialProposals.id, input.id))
                    .returning({ id: commercialProposals.id });
                return rows.length > 0;
            }
        });
    }

    /**
     * Whether an account can be linked to a proposal: it exists and is not
     * deleted. Only its id is read.
     *
     * @param input - The account id, an optional transaction and `forUpdate` to
     *   lock the row for the duration of the transaction (so a concurrent
     *   delete cannot slip between this check and the write that links it)
     * @returns `false` for an unknown or deleted account
     * @throws DbError if the query fails
     */
    async isLinkableUser(
        input: ProposalRowInput & { readonly forUpdate?: boolean }
    ): Promise<boolean> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'isLinkableUser',
            ids: { userId: input.id },
            tx: input.tx,
            query: async (client) => {
                const query = client
                    .select({ id: users.id })
                    .from(users)
                    .where(and(eq(users.id, input.id), isNull(users.deletedAt)))
                    .limit(1);
                // `no key update` still blocks a delete, and lets a proposal writer that already
                // names this account recheck its foreign key instead of deadlocking.
                const rows = await (input.forUpdate ? query.for('no key update') : query);
                return rows.length > 0;
            }
        });
    }

    /**
     * Display names of the staff accounts a proposal names as author.
     *
     * @param input - The account ids and an optional transaction
     * @returns The name by id; an account without one is left out
     * @throws DbError if the query fails
     */
    async findStaffNames(input: {
        readonly userIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<ReadonlyMap<string, string>> {
        if (input.userIds.length === 0) return new Map();
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findStaffNames',
            ids: { userIds: input.userIds },
            tx: input.tx,
            query: async (client) => {
                const rows = await client
                    .select({ id: users.id, name: users.displayName })
                    .from(users)
                    .where(inArray(users.id, [...input.userIds]));
                return new Map(rows.flatMap((row) => (row.name ? [[row.id, row.name]] : [])));
            }
        });
    }

    /** Updates one proposal by id. */
    private async update(
        method: string,
        input: ProposalRowInput,
        values: Partial<InsertCommercialProposal>
    ): Promise<boolean> {
        return runSafely({
            entity: ENTITY_NAME,
            method,
            ids: { id: input.id },
            tx: input.tx,
            query: async (client) => {
                const rows = await client
                    .update(commercialProposals)
                    .set(values)
                    .where(eq(commercialProposals.id, input.id))
                    .returning({ id: commercialProposals.id });
                return rows.length > 0;
            }
        });
    }
}
