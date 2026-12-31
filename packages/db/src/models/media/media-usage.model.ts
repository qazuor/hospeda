/**
 * @file media-usage.model.ts
 * @description Answers "does anything still show this stored photo?".
 *
 * Several rows may point at one file, and some point at it by URL only, so the
 * file may be deleted from the provider only when this model finds no other use.
 *
 * ## Concurrency
 *
 * No lock is needed for two simultaneous removals. Each one checks BEFORE its own
 * row is gone, and a check only ignores rows whose removal is already committed
 * (or its own). Two removals that overlap each see the other row and both keep the
 * file: an orphan file, never a live row without its file.
 */
import { and, isNull, ne, or, type SQL, sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import type { DrizzleClient } from '../../types.ts';
import { MEDIA_USAGE_SOURCES, type MediaUsageSource } from './media-usage.columns.ts';

/** Escapes every character with a meaning in a PostgreSQL regular expression. */
function escapeRegex(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function anySourceMatches(input: {
    readonly client: DrizzleClient;
    readonly match: (source: MediaUsageSource) => readonly SQL[];
    readonly excludeRowId?: string;
}): Promise<boolean> {
    const { client, match, excludeRowId } = input;
    const probes = MEDIA_USAGE_SOURCES.map((source) => {
        const where = and(
            or(...match(source)),
            ...source.releasedBy.map((column) => isNull(column)),
            excludeRowId === undefined ? undefined : ne(source.id, excludeRowId)
        );
        return sql`EXISTS (SELECT 1 FROM ${source.table} WHERE ${where})`;
    });
    const result = await client.execute<{ inUse: boolean }>(
        sql`SELECT (${sql.join(probes, sql` OR `)}) AS "inUse"`
    );
    return result.rows[0]?.inUse === true;
}

/** Reads over every table that can reference a stored photo. */
export const mediaUsageModel = {
    /**
     * Whether any row still references the file, by public id or by URL.
     *
     * @param input.publicId - Provider public id of the file.
     * @param input.excludeRowId - The row being removed, which must not count as a use.
     * @param input.tx - Transaction to read in, so its own writes are visible.
     */
    async isFileInUse(input: {
        readonly publicId: string;
        readonly excludeRowId?: string;
        readonly tx?: DrizzleClient;
    }): Promise<boolean> {
        const { publicId, excludeRowId, tx } = input;
        // The lookahead keeps `.../gallery/abc` from matching `.../gallery/abcd`.
        const inUrl = `(^|/)${escapeRegex(publicId)}(?![A-Za-z0-9_/-])`;
        return anySourceMatches({
            client: tx ?? getDb(),
            excludeRowId,
            match: ({ publicIds, urls }) => [
                ...publicIds.map((column) => sql`${column} = ${publicId}`),
                ...urls.map((column) => sql`${column}::text ~ ${inUrl}`)
            ]
        });
    },

    /**
     * Whether any row still references a file stored under a folder.
     *
     * @param input.prefix - Folder of the files, with its trailing slash.
     * @param input.tx - Transaction to read in, so its own writes are visible.
     */
    async isFolderInUse(input: {
        readonly prefix: string;
        readonly tx?: DrizzleClient;
    }): Promise<boolean> {
        const { prefix, tx } = input;
        return anySourceMatches({
            client: tx ?? getDb(),
            match: ({ publicIds, urls }) => [
                ...publicIds.map((column) => sql`starts_with(${column}, ${prefix})`),
                ...urls.map((column) => sql`strpos(${column}::text, ${prefix}) > 0`)
            ]
        });
    }
};
