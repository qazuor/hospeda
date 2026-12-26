/**
 * @module models/commercial-proposal/commercial-proposal-version.model
 *
 * Writes and reads of `commercial_proposal_version` (HOS-3250). Not a
 * `BaseModelImpl`, for the reason given in `commercial-proposal.model.ts`.
 * Every write of this model only touches a `DRAFT`.
 */

import { and, desc, eq } from 'drizzle-orm';
import {
    commercialProposalVersions,
    type InsertCommercialProposalVersion,
    type SelectCommercialProposalVersion
} from '../../schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { type ProposalRowInput, runSafely } from './commercial-proposal-model-support.ts';

const ENTITY_NAME = 'commercialProposalVersion';

/** Columns a draft save may change. */
export type CommercialProposalDraftValues = Pick<
    InsertCommercialProposalVersion,
    | 'locale'
    | 'recipientName'
    | 'recipientEmail'
    | 'recipientCompany'
    | 'content'
    | 'amountMinor'
    | 'cycle'
    | 'paymentMethod'
    | 'validityDays'
    | 'conditionsText'
>;

/** Columns a new draft takes. */
export type NewCommercialProposalDraft = CommercialProposalDraftValues &
    Pick<InsertCommercialProposalVersion, 'proposalId' | 'versionNumber' | 'createdBy'>;

/** Result of {@link CommercialProposalVersionModel.insertDraft}. */
export type InsertDraftResult =
    | { readonly inserted: true; readonly version: SelectCommercialProposalVersion }
    | { readonly inserted: false };

/** Model of `commercial_proposal_version`. */
export class CommercialProposalVersionModel {
    /**
     * Inserts a draft, unless the proposal already has one. It uses `ON CONFLICT
     * DO NOTHING` so that losing the race does not abort the transaction.
     *
     * @param input - The values and an optional transaction
     * @returns `{ inserted: false }` when a draft already exists
     * @throws DbError if the insert fails, or if the version number is taken and
     *   there is no draft
     */
    async insertDraft(input: {
        readonly values: NewCommercialProposalDraft;
        readonly tx?: DrizzleClient;
    }): Promise<InsertDraftResult> {
        const { proposalId, versionNumber } = input.values;
        return runSafely({
            entity: ENTITY_NAME,
            method: 'insertDraft',
            ids: { proposalId, versionNumber },
            tx: input.tx,
            query: async (client): Promise<InsertDraftResult> => {
                const [version] = await client
                    .insert(commercialProposalVersions)
                    .values({ ...input.values, status: 'DRAFT' })
                    .onConflictDoNothing()
                    .returning();
                if (version) return { inserted: true, version };
                if (await this.findDraft({ proposalId, tx: client })) return { inserted: false };
                throw new Error('version number already used');
            }
        });
    }

    /**
     * Replaces the content of a draft.
     *
     * @param input - The version id, the values and an optional transaction
     * @returns The row, or `null` when no draft has that id
     * @throws DbError if the update fails
     */
    async updateDraft(
        input: ProposalRowInput & { readonly values: CommercialProposalDraftValues }
    ): Promise<SelectCommercialProposalVersion | null> {
        return this.updateDraftColumns('updateDraft', input, input.values);
    }

    /**
     * Turns a draft into an issued version.
     *
     * @param input - The version id and its issue data, from the injected clock
     * @returns The row, or `null` when no draft has that id
     * @throws DbError if the update fails
     */
    async markIssued(
        input: ProposalRowInput & {
            readonly validUntil: string;
            readonly issuedAt: Date;
            readonly issuedBy: string;
        }
    ): Promise<SelectCommercialProposalVersion | null> {
        return this.updateDraftColumns('markIssued', input, {
            status: 'ISSUED',
            validUntil: input.validUntil,
            issuedAt: input.issuedAt,
            issuedBy: input.issuedBy
        });
    }

    /**
     * Deletes a draft.
     *
     * @param input - The version id and an optional transaction
     * @returns `false` when no draft has that id
     * @throws DbError if the delete fails
     */
    async deleteDraft(input: ProposalRowInput): Promise<boolean> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'deleteDraft',
            ids: { id: input.id },
            tx: input.tx,
            query: async (client) => {
                const rows = await client
                    .delete(commercialProposalVersions)
                    .where(this.draftWithId(input.id))
                    .returning({ id: commercialProposalVersions.id });
                return rows.length > 0;
            }
        });
    }

    /**
     * Reads the draft of a proposal.
     *
     * @param input - The proposal id and an optional transaction
     * @returns The draft, or `null`
     * @throws DbError if the query fails
     */
    async findDraft(input: {
        readonly proposalId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectCommercialProposalVersion | null> {
        return this.findFirst(
            'findDraft',
            { proposalId: input.proposalId },
            input.tx,
            eq(commercialProposalVersions.status, 'DRAFT')
        );
    }

    /**
     * Reads the issued version with the highest number.
     *
     * @param input - The proposal id and an optional transaction
     * @returns The version, or `null` when none was issued
     * @throws DbError if the query fails
     */
    async findLatestIssued(input: {
        readonly proposalId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectCommercialProposalVersion | null> {
        return this.findFirst(
            'findLatestIssued',
            { proposalId: input.proposalId },
            input.tx,
            eq(commercialProposalVersions.status, 'ISSUED')
        );
    }

    /**
     * Reads one version by its number.
     *
     * @param input - The proposal id, the number and an optional transaction
     * @returns The version, or `null`
     * @throws DbError if the query fails
     */
    async findByNumber(input: {
        readonly proposalId: string;
        readonly versionNumber: number;
        readonly tx?: DrizzleClient;
    }): Promise<SelectCommercialProposalVersion | null> {
        return this.findFirst(
            'findByNumber',
            { proposalId: input.proposalId, versionNumber: input.versionNumber },
            input.tx,
            eq(commercialProposalVersions.versionNumber, input.versionNumber)
        );
    }

    /**
     * Reads every version of a proposal, newest number first. Never the PDFs.
     *
     * @param input - The proposal id and an optional transaction
     * @returns The versions
     * @throws DbError if the query fails
     */
    async listByProposal(input: {
        readonly proposalId: string;
        readonly tx?: DrizzleClient;
    }): Promise<readonly SelectCommercialProposalVersion[]> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'listByProposal',
            ids: { proposalId: input.proposalId },
            tx: input.tx,
            query: (client) =>
                client
                    .select()
                    .from(commercialProposalVersions)
                    .where(eq(commercialProposalVersions.proposalId, input.proposalId))
                    .orderBy(desc(commercialProposalVersions.versionNumber))
        });
    }

    /** The condition every write shares: that version, and still a draft. */
    private draftWithId(id: string) {
        return and(
            eq(commercialProposalVersions.id, id),
            eq(commercialProposalVersions.status, 'DRAFT')
        );
    }

    /** Updates columns of a draft. */
    private async updateDraftColumns(
        method: string,
        input: ProposalRowInput,
        values: Partial<InsertCommercialProposalVersion>
    ): Promise<SelectCommercialProposalVersion | null> {
        return runSafely({
            entity: ENTITY_NAME,
            method,
            ids: { id: input.id },
            tx: input.tx,
            query: async (client) => {
                const [row] = await client
                    .update(commercialProposalVersions)
                    .set(values)
                    .where(this.draftWithId(input.id))
                    .returning();
                return row ?? null;
            }
        });
    }

    /** The highest numbered version of a proposal that matches. */
    private async findFirst(
        method: string,
        ids: { readonly proposalId: string; readonly versionNumber?: number },
        tx: DrizzleClient | undefined,
        condition: ReturnType<typeof eq>
    ): Promise<SelectCommercialProposalVersion | null> {
        return runSafely({
            entity: ENTITY_NAME,
            method,
            ids,
            tx,
            query: async (client) => {
                const [row] = await client
                    .select()
                    .from(commercialProposalVersions)
                    .where(
                        and(eq(commercialProposalVersions.proposalId, ids.proposalId), condition)
                    )
                    .orderBy(desc(commercialProposalVersions.versionNumber))
                    .limit(1);
                return row ?? null;
            }
        });
    }
}
