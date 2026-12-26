import { and, type SQL, type Table } from 'drizzle-orm';
import type { DrizzleClient } from '../types.ts';
import { buildOrderByClause, buildWhereClause } from '../utils/drizzle-helpers.ts';
import { DbError } from '../utils/error.ts';
import { dbLogger, logError } from '../utils/logger.ts';

/** Filters and upper bound for a complete, non-paginated read. */
export interface FindAllRowsInput {
    readonly where: Record<string, unknown>;
    readonly maxRows: number;
    readonly sortBy?: string;
    readonly sortOrder?: 'asc' | 'desc';
    readonly additionalConditions?: SQL[];
    readonly tx?: DrizzleClient;
}

/** Runs a bounded read with one extra row to detect overflow without a count query. */
export async function selectAllRows<T extends Record<string, unknown>>(args: {
    readonly input: FindAllRowsInput;
    readonly table: Table;
    readonly entity: string;
    readonly getClient: () => DrizzleClient;
    readonly nullsLastSortColumns: readonly string[];
}): Promise<T[]> {
    const { input, table, entity, getClient, nullsLastSortColumns } = args;
    const { where, maxRows, sortBy, sortOrder, additionalConditions } = input;
    const params = { where, maxRows, sortBy, sortOrder };
    const method = 'findAllRows';

    try {
        if (!Number.isSafeInteger(maxRows) || maxRows < 1) {
            throw new RangeError('maxRows must be a positive safe integer');
        }

        const filter = and(buildWhereClause(where, table), ...(additionalConditions ?? []));
        const order = sortBy
            ? buildOrderByClause(sortBy, table, sortOrder, nullsLastSortColumns.includes(sortBy))
            : undefined;
        const query = getClient().select().from(table).where(filter);
        const rows = await (order ? query.orderBy(order) : query).limit(maxRows + 1);

        dbLogger.debug({ table: entity, action: method, rowCount: rows.length }, 'Rows read');
        if (rows.length > maxRows) {
            throw new RangeError(`Query exceeded maxRows (${maxRows})`);
        }
        return rows as T[];
    } catch (error) {
        const cause = error instanceof Error ? error : new Error(String(error));
        logError(entity, method, params, cause);
        throw new DbError(entity, method, params, cause.message, cause);
    }
}
