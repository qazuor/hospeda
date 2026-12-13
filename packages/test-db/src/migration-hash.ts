/**
 * The hash that keys the template database (spec section 7.3): the migrations
 * plus the recipe that applies them.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { isAbsolute, join, sep } from 'node:path';
import { z } from 'zod';
import {
    drizzleConfigPathOf,
    extrasScriptPathOf,
    REQUIRED_EXTENSIONS,
    TEMPLATE_RECIPE_VERSION
} from './recipe';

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

/** Everything that decides what a template contains. */
export interface TemplateHashInputs {
    /** {@link TEMPLATE_RECIPE_VERSION}. */
    readonly recipeVersion: number;
    /** {@link REQUIRED_EXTENSIONS}, in install order. */
    readonly extensions: readonly string[];
    /** Content of the extras applier (it decides which extras run, e.g. the `_down.sql` filter). */
    readonly extrasScript: string | Buffer;
    /** Content of `drizzle.config.ts` (where and how drizzle-kit migrates). */
    readonly drizzleConfig: string | Buffer;
    /** Migration files: path relative to the migrations dir (`/`-separated) and content. */
    readonly files: readonly { readonly path: string; readonly content: string | Buffer }[];
}

/**
 * Hashes the template inputs. Pure; exposed for tests so each input can be
 * shown to move the hash. Files are hashed in sorted path order, each with its
 * path, so a rename moves the hash too.
 */
export function hashTemplateInputs(inputs: TemplateHashInputs): string {
    const hash = createHash('sha256');
    const field = (value: string | Buffer): void => {
        hash.update(value);
        hash.update('\0');
    };
    field(`recipe-version:${inputs.recipeVersion}`);
    field(`extensions:${inputs.extensions.join(',')}`);
    field('extras-script');
    field(inputs.extrasScript);
    field('drizzle-config');
    field(inputs.drizzleConfig);
    const files = [...inputs.files].sort((a, b) =>
        a.path < b.path ? -1 : a.path > b.path ? 1 : 0
    );
    for (const file of files) {
        field(file.path);
        field(file.content);
    }
    return hash.digest('hex').slice(0, 8);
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
 * Computes the hash that keys the template.
 *
 * Inputs: every `**\/*.sql`, `meta/_journal.json` and every file under `extras/`
 * (path + content), plus the recipe: {@link TEMPLATE_RECIPE_VERSION},
 * {@link REQUIRED_EXTENSIONS}, and the content of
 * `packages/db/scripts/apply-postgres-extras.mjs` and `packages/db/drizzle.config.ts`. Drizzle snapshots
 * (`meta/*_snapshot.json`) are left out: they do not change the database.
 *
 * @param input - {@link ComputeMigrationHashInput}
 * @returns {@link ComputeMigrationHashOutput}
 * @throws {Error} When the directory holds no `.sql` file, or the extras applier
 *   or the drizzle config is missing (a wrong path would otherwise key a template on nothing)
 *
 * @example
 * ```ts
 * computeMigrationHash({ migrationsDir: '/repo/packages/db/src/migrations' }).hash8 // "1a2b3c4d"
 * ```
 */
export function computeMigrationHash(input: ComputeMigrationHashInput): ComputeMigrationHashOutput {
    const { migrationsDir } = ComputeMigrationHashInputSchema.parse(input);
    const paths = readdirSync(migrationsDir, { recursive: true, encoding: 'utf8' })
        .map((entry) => entry.split(sep).join('/'))
        .filter((relativePath) => isHashedFile(relativePath))
        .filter((relativePath) => statSync(join(migrationsDir, relativePath)).isFile());

    if (!paths.some((relativePath) => relativePath.endsWith('.sql'))) {
        throw new Error(`[test-db] no .sql migration found under ${migrationsDir}`);
    }
    const extrasScriptPath = extrasScriptPathOf(migrationsDir);
    if (!existsSync(extrasScriptPath)) {
        throw new Error(`[test-db] extras applier not found at ${extrasScriptPath}`);
    }
    const drizzleConfigPath = drizzleConfigPathOf(migrationsDir);
    if (!existsSync(drizzleConfigPath)) {
        throw new Error(`[test-db] drizzle config not found at ${drizzleConfigPath}`);
    }

    const hash8 = hashTemplateInputs({
        recipeVersion: TEMPLATE_RECIPE_VERSION,
        extensions: REQUIRED_EXTENSIONS,
        extrasScript: readFileSync(extrasScriptPath),
        drizzleConfig: readFileSync(drizzleConfigPath),
        files: paths.map((path) => ({ path, content: readFileSync(join(migrationsDir, path)) }))
    });
    return { hash8 };
}
