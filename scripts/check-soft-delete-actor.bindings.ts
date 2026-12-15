/**
 * Model-factory exemptions of `check-soft-delete-actor.ts` (HOS-3066), kept apart so the
 * guard, already over the file-size limit, does not grow.
 *
 * A model FACTORY (`createListingVideoAssetModel(videoAssetTable)`) writes through a
 * parameter, so check 3 sees the parameter name where a table name would be. Its exemption
 * names the parameter and the `pgTable` identifiers the parameter is bound to; each bound
 * table is then validated as if it were exempted by name, including the column builder its
 * `pgTable(...)` call spreads, so a `deletedById` column cannot hide in another file.
 *
 * @module scripts/check-soft-delete-actor.bindings
 */
import { readFileSync } from 'node:fs';

/** An exemption whose `table` is a factory parameter bound to real tables. */
export type FactoryParameterExemption = {
    readonly table: string;
    readonly external: false;
    /** The `pgTable` identifiers the parameter is bound to; each is validated. */
    readonly boundTables: readonly string[];
    readonly reason: string;
};

/** Factory parameters exempted from check 3, with the tables they are bound to. */
export const FACTORY_PARAMETER_EXEMPTIONS: readonly FactoryParameterExemption[] = [
    {
        table: 'videoAssetTable',
        external: false,
        boundTables: ['venueVideoAssets', 'experienceVideoAssets'],
        reason: 'HOS-3066: the parameter of `createListingVideoAssetModel`, bound to the venue and experience hosted-video tables; like `accommodationVideoAssets`, a hosted video is hidden by its owner, a failed upload or a purge, its removal is tracked by provider_deletion_* columns, and it has no deleted_by_id'
    }
];

/**
 * Expands each exemption into the table names to validate: its bound tables when it is a
 * factory parameter, its own name otherwise.
 *
 * @param entries - The exemptions.
 * @returns One `{ entry, name }` per table to validate.
 */
export function exemptionChecks<T extends { readonly table: string }>(
    entries: readonly T[]
): ReadonlyArray<{ readonly entry: T; readonly name: string }> {
    return entries.flatMap((entry) => {
        const bound = (entry as { readonly boundTables?: readonly string[] }).boundTables;
        return (bound ?? [entry.table]).map((name) => ({ entry, name }));
    });
}

/**
 * Whether a `pgTable(...)` argument list declares `deletedById`, directly or through a
 * column builder it calls (`listingVideoAssetColumns(...)`) declared in a schema file.
 *
 * @param input.block - The argument list of the `pgTable(...)` call.
 * @param input.schemaFiles - Absolute paths of the schema files.
 * @returns True when the column is declared.
 */
export function declaresDeletedById(input: {
    readonly block: string;
    readonly schemaFiles: readonly string[];
}): boolean {
    if (/\bdeletedById\b/.test(input.block)) return true;
    const builders = [...input.block.matchAll(/\b(\w+Columns)\s*\(/g)].map(([, fn]) => fn);
    return builders.some((fn) =>
        input.schemaFiles.some((file) => {
            const source = readFileSync(file, 'utf8');
            return (
                new RegExp(`export\\s+function\\s+${fn}\\s*\\(`).test(source) &&
                /\bdeletedById\b/.test(source)
            );
        })
    );
}
