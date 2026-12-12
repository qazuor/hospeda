/**
 * The ONE recipe that builds a template database. Everything here is part of
 * the template's hash (see `computeMigrationHash`): a template's name promises
 * how it was built, so changing the recipe must change the name.
 */
import { join, resolve } from 'node:path';

/**
 * Bump when the recipe changes in a way the hashed files do not show (a new
 * step, a different flag, a different order). Every template is then rebuilt.
 */
export const TEMPLATE_RECIPE_VERSION = 1;

/** Extensions installed before the migrations run. */
export const REQUIRED_EXTENSIONS = ['uuid-ossp', 'pgcrypto', 'unaccent'] as const;

/** The extras applier, relative to `packages/db`. Its content is hashed. */
export const EXTRAS_SCRIPT_RELATIVE_PATH = 'scripts/apply-postgres-extras.mjs';

/** `packages/db`, derived from its `src/migrations` directory. */
export function dbPackageDirOf(migrationsDir: string): string {
    return resolve(migrationsDir, '..', '..');
}

/** Absolute path of the extras applier for a migrations directory. */
export function extrasScriptPathOf(migrationsDir: string): string {
    return join(dbPackageDirOf(migrationsDir), EXTRAS_SCRIPT_RELATIVE_PATH);
}
