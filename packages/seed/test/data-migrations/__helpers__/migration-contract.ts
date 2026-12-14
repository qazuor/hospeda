/**
 * The rules every seed data-migration module must satisfy, as pure checks
 * (HOS-2807 T-6.4).
 *
 * `contract.test.ts` runs them over every module in `src/data-migrations/`
 * and over the deliberately broken fixtures in `__fixtures__/contract/`, so
 * the same code that passes the real modules is proven to reject a bad one.
 *
 * @module test/data-migrations/__helpers__/migration-contract
 */

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * The runner's filename convention (`discover.ts` MIGRATION_FILENAME_PATTERN),
 * narrowed to TypeScript sources: this is the set of files the runner loads.
 */
export const MIGRATION_SOURCE_PATTERN = /^(\d{4})-.+\.ts$/;

/** `NNNN-` followed by a lowercase kebab-case slug, the shape `make.ts` writes. */
const MIGRATION_NAME_PATTERN = /^\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A physical PostgreSQL identifier as `information_schema` spells it. A Drizzle
 * camelCase property (`translationMeta`) never matches a row there, so the
 * runner's column guard would treat a live column as missing.
 */
const PHYSICAL_IDENTIFIER_PATTERN = /^[a-z_][a-z0-9_]*$/;

/**
 * Source text that means the module removes rows: a raw `DELETE FROM`, a
 * Drizzle `.delete(`, a model `hardDelete(`, or the shared `safeDelete(`.
 */
const ROW_DELETION_SIGNAL = /DELETE FROM|\.delete\(|hardDelete\(|safeDelete\(/i;

const requiredColumnSchema = z.strictObject({
    table: z.string().regex(PHYSICAL_IDENTIFIER_PATTERN),
    column: z.string().regex(PHYSICAL_IDENTIFIER_PATTERN)
});

/**
 * Runtime mirror of `SeedMigrationMeta` (`src/data-migrations/types.ts`).
 * Strict, so a misspelt optional flag (`destrucitve: true`) is a violation
 * instead of a silently ignored key that skips the production gate.
 */
export const seedMigrationMetaSchema = z.strictObject({
    name: z.string().regex(MIGRATION_NAME_PATTERN),
    group: z.enum(['required', 'example']),
    destructive: z.boolean().optional(),
    contentOnly: z.boolean().optional(),
    requiresColumns: z
        .array(requiredColumnSchema)
        .min(1)
        .refine(
            (columns) =>
                new Set(columns.map(({ table, column }) => `${table}.${column}`)).size ===
                columns.length,
            { message: 'requiresColumns lists the same table.column twice' }
        )
        .optional()
});

/** The parsed, validated `meta` of a module. */
export type ContractMeta = z.infer<typeof seedMigrationMetaSchema>;

/** One migration module read from disk. */
export interface LoadedMigrationSource {
    /** File name, e.g. `0128-hos1591-promo-code-permission.ts`. */
    readonly fileName: string;
    /** File name without the `.ts` extension: the ledger key `meta.name` must equal. */
    readonly stem: string;
    /** The module's source text, for the static rules. */
    readonly source: string;
    /** Every named export of the module. */
    readonly exports: Readonly<Record<string, unknown>>;
}

/** Input for {@link loadMigrationSources}. */
export interface LoadMigrationSourcesInput {
    /** Directory to read, e.g. `src/data-migrations`. */
    readonly dir: string;
}

/**
 * Lists the migration files in a directory, in filename order, and imports
 * each one.
 *
 * @param input - The directory to read.
 * @returns One {@link LoadedMigrationSource} per `NNNN-*.ts` file.
 */
export async function loadMigrationSources(
    input: LoadMigrationSourcesInput
): Promise<readonly LoadedMigrationSource[]> {
    const fileNames = readdirSync(input.dir)
        .filter((fileName) => MIGRATION_SOURCE_PATTERN.test(fileName))
        .sort();

    const loaded: LoadedMigrationSource[] = [];
    for (const fileName of fileNames) {
        const filePath = join(input.dir, fileName);
        const exports = (await import(/* @vite-ignore */ filePath)) as Record<string, unknown>;
        loaded.push({
            fileName,
            stem: fileName.replace(/\.ts$/, ''),
            source: readFileSync(filePath, 'utf8'),
            exports
        });
    }
    return loaded;
}

/** Input for {@link collectContractViolations}. */
export interface CollectContractViolationsInput {
    /** The module to check. */
    readonly migration: LoadedMigrationSource;
}

/** Output of {@link collectContractViolations}. */
export interface CollectContractViolationsResult {
    /** The validated meta, when it parsed. */
    readonly meta: ContractMeta | undefined;
    /** Every rule the module breaks, as readable sentences. Empty when it complies. */
    readonly violations: readonly string[];
}

/**
 * Checks one module against the per-module rules:
 *
 * 1. `meta` parses against {@link seedMigrationMetaSchema}.
 * 2. `meta.name` equals the filename stem (the ledger primary key).
 * 3. `up` is an exported function.
 * 4. A module whose source removes rows declares `destructive: true`, so the
 *    production gate asks for the explicit opt-in.
 *
 * @param input - The module to check.
 * @returns The parsed meta (when valid) and the list of violations.
 */
export function collectContractViolations(
    input: CollectContractViolationsInput
): CollectContractViolationsResult {
    const { migration } = input;
    const violations: string[] = [];

    const parsed = seedMigrationMetaSchema.safeParse(migration.exports.meta);
    const meta = parsed.success ? parsed.data : undefined;
    if (!parsed.success) {
        for (const issue of parsed.error.issues) {
            violations.push(`meta.${issue.path.join('.') || '(root)'}: ${issue.message}`);
        }
    }

    if (meta && meta.name !== migration.stem) {
        violations.push(
            `meta.name '${meta.name}' does not match the filename stem '${migration.stem}'`
        );
    }

    if (typeof migration.exports.up !== 'function') {
        violations.push('does not export an `up` function');
    }

    if (meta && ROW_DELETION_SIGNAL.test(migration.source) && meta.destructive !== true) {
        violations.push(
            'removes rows (DELETE FROM / .delete( / hardDelete( / safeDelete() but does not declare destructive: true'
        );
    }

    return { meta, violations };
}
