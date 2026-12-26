/**
 * @module models/commercial-proposal/commercial-proposal-model-support
 *
 * Shared logging rule of the commercial proposal models (HOS-3250, spec section
 * 17). A proposal row holds a prospect's name, email and the quoted amount, and
 * a Drizzle error message embeds the bound parameters. So only ids, the method
 * name and the SQLSTATE ever reach the logs or the rethrown error.
 */

import { getDb } from '../../client.ts';
import type { DrizzleClient } from '../../types.ts';
import { DbError, toSafeDbError } from '../../utils/error.ts';
import { logError, logQuery } from '../../utils/logger.ts';

/** Input of the reads and writes that only need an id. */
export interface ProposalRowInput {
    readonly id: string;
    readonly tx?: DrizzleClient;
}

/** Input of {@link runSafely}. */
export interface RunSafelyInput<T> {
    readonly entity: string;
    readonly method: string;
    /** Ids only: this is what gets logged. */
    readonly ids: Readonly<Record<string, unknown>>;
    readonly tx?: DrizzleClient;
    readonly query: (client: DrizzleClient) => Promise<T>;
}

/**
 * Runs one query with the transaction client when given, and logs it without any
 * value of the row.
 *
 * @param input - The query and the ids to log
 * @returns What the query returns
 * @throws DbError carrying only the ids and the SQLSTATE
 */
export async function runSafely<T>({
    entity,
    method,
    ids,
    tx,
    query
}: RunSafelyInput<T>): Promise<T> {
    try {
        const result = await query(tx ?? getDb());
        try {
            // No result is passed: not even a summary of a personal row.
            logQuery(entity, method, ids, null);
        } catch {}
        return result;
    } catch (error) {
        const safe = toSafeDbError(error);
        try {
            logError(entity, method, ids, safe);
        } catch {}
        throw new DbError(entity, method, ids, safe.message, safe);
    }
}
