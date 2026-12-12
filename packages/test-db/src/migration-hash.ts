/**
 * The migration hash that keys the template database (spec section 7.3).
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { z } from 'zod';

const ComputeMigrationHashInputSchema = z.object({
    migrationsDir: z.string().refine(isAbsolute, 'migrationsDir must be an absolute path')
});

/** Input for {@link computeMigrationHash}. */
export interface ComputeMigrationHashInput {
    /** Absolute path to `packages/db/src/migrations`. */
    readonly migrationsDir: string;
}

/** Output of {@link computeMigrationHash}. */
export interface ComputeMigrationHashOutput {
    /** First 8 hex characters of the sha256. */
    readonly hash8: string;
}

/** True for a file (path relative to the migrations dir, `/`-separated) that shapes the schema. */
function isHashedFile(relativePath: string): boolean {
    return (
        relativePath.endsWith('.sql') ||
        relativePath === 'meta/_journal.json' ||
        relativePath.startsWith('extras/')
    );
}

/**
 * Computes the migration hash that keys the template.
 *
 * The hash is sha256 over every `**\/*.sql`, `meta/_journal.json` and every file
 * under `extras/`, in sorted path order. Each file contributes its relative path
 * and its content, so adding, removing, renaming or editing any one of them
 * changes the hash. Drizzle snapshots (`meta/*_snapshot.json`) are left out: they
 * do not change the database.
 *
 * @param input - {@link ComputeMigrationHashInput}
 * @returns {@link ComputeMigrationHashOutput}
 * @throws {Error} When the directory holds no `.sql` file (a wrong path would
 *   otherwise key a template on nothing)
 *
 * @example
 * ```ts
 * computeMigrationHash({ migrationsDir: '/repo/packages/db/src/migrations' }).hash8 // "1a2b3c4d"
 * ```
 */
export function computeMigrationHash(input: ComputeMigrationHashInput): ComputeMigrationHashOutput {
    const { migrationsDir } = ComputeMigrationHashInputSchema.parse(input);
    const files = readdirSync(migrationsDir, { recursive: true, encoding: 'utf8' })
        .map((entry) => entry.split(sep).join('/'))
        .filter((relativePath) => isHashedFile(relativePath))
        .filter((relativePath) => statSync(join(migrationsDir, relativePath)).isFile())
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

    if (!files.some((relativePath) => relativePath.endsWith('.sql'))) {
        throw new Error(`[test-db] no .sql migration found under ${migrationsDir}`);
    }

    const hash = createHash('sha256');
    for (const relativePath of files) {
        hash.update(relativePath);
        hash.update('\0');
        hash.update(readFileSync(join(migrationsDir, relativePath)));
        hash.update('\0');
    }
    return { hash8: hash.digest('hex').slice(0, 8) };
}
