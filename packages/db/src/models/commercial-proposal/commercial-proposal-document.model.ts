/**
 * @module models/commercial-proposal/commercial-proposal-document.model
 *
 * Writes and reads of `commercial_proposal_document` (HOS-3250). The bytes of a
 * PDF are loaded by one method only, {@link CommercialProposalDocumentModel.findByVersionId}.
 */

import { eq, inArray } from 'drizzle-orm';
import {
    commercialProposalDocuments,
    type InsertCommercialProposalDocument,
    type SelectCommercialProposalDocument
} from '../../schemas/commercial-proposal/commercial-proposal.dbschema.ts';
import type { DrizzleClient } from '../../types.ts';
import { runSafely } from './commercial-proposal-model-support.ts';

const ENTITY_NAME = 'commercialProposalDocument';

/** What identifies a stored PDF without loading it. */
export type CommercialProposalDocumentMeta = Pick<
    SelectCommercialProposalDocument,
    'versionId' | 'sha256' | 'byteSize'
>;

const META_COLUMNS = {
    versionId: commercialProposalDocuments.versionId,
    sha256: commercialProposalDocuments.sha256,
    byteSize: commercialProposalDocuments.byteSize
} as const;

/** Model of `commercial_proposal_document`. */
export class CommercialProposalDocumentModel {
    /**
     * Stores the PDF of an issued version.
     *
     * @param input - The bytes, their hash and size, and an optional transaction
     * @returns The metadata of the stored document
     * @throws DbError if the insert fails
     */
    async insertDocument(input: {
        readonly values: Pick<
            InsertCommercialProposalDocument,
            'versionId' | 'pdf' | 'sha256' | 'byteSize'
        >;
        readonly tx?: DrizzleClient;
    }): Promise<CommercialProposalDocumentMeta> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'insertDocument',
            ids: { versionId: input.values.versionId },
            tx: input.tx,
            query: async (client) => {
                const [row] = await client
                    .insert(commercialProposalDocuments)
                    .values(input.values)
                    .returning(META_COLUMNS);
                if (!row) throw new Error('insert returned no row');
                return row;
            }
        });
    }

    /**
     * Reads a stored PDF, bytes included.
     *
     * @param input - The version id and an optional transaction
     * @returns The document, or `null`
     * @throws DbError if the query fails
     */
    async findByVersionId(input: {
        readonly versionId: string;
        readonly tx?: DrizzleClient;
    }): Promise<SelectCommercialProposalDocument | null> {
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findByVersionId',
            ids: { versionId: input.versionId },
            tx: input.tx,
            query: async (client) => {
                const [row] = await client
                    .select()
                    .from(commercialProposalDocuments)
                    .where(eq(commercialProposalDocuments.versionId, input.versionId))
                    .limit(1);
                return row ?? null;
            }
        });
    }

    /**
     * Reads hash and size of the documents of several versions.
     *
     * @param input - The version ids and an optional transaction
     * @returns One entry per version that has a document
     * @throws DbError if the query fails
     */
    async findMetaByVersionIds(input: {
        readonly versionIds: readonly string[];
        readonly tx?: DrizzleClient;
    }): Promise<readonly CommercialProposalDocumentMeta[]> {
        if (input.versionIds.length === 0) return [];
        return runSafely({
            entity: ENTITY_NAME,
            method: 'findMetaByVersionIds',
            ids: { versionIds: input.versionIds },
            tx: input.tx,
            query: (client) =>
                client
                    .select(META_COLUMNS)
                    .from(commercialProposalDocuments)
                    .where(inArray(commercialProposalDocuments.versionId, [...input.versionIds]))
        });
    }
}
