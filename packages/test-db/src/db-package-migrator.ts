/**
 * The default `runMigrations` for a template: the same carriles the
 * integration globalSetups run today (extensions, drizzle-kit migrate through
 * `@repo/db`, then the extras), pointed at one database.
 */
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { PostgresUrlSchema } from './names';
import {
    createPgClient,
    type SqlClientFactory,
    SqlClientFactorySchema,
    withClient
} from './sql-client';

/** Extensions the migrations expect to exist. */
export const REQUIRED_EXTENSIONS = ['uuid-ossp', 'pgcrypto', 'unaccent'] as const;

/** Runs one command; rejects on a non-zero exit. */
export type ExecCommand = (input: {
    readonly file: string;
    readonly args: readonly string[];
    readonly cwd: string;
    readonly env: Readonly<Record<string, string | undefined>>;
    readonly timeoutMs: number;
}) => Promise<void>;

const execFileAsync = promisify(execFile);

const defaultExec: ExecCommand = async (input) => {
    await execFileAsync(input.file, [...input.args], {
        cwd: input.cwd,
        env: { ...input.env },
        timeout: input.timeoutMs,
        maxBuffer: 64 * 1024 * 1024
    });
};

const CreateDbPackageMigratorInputSchema = z.object({
    dbPackageDir: z.string().min(1),
    env: z.record(z.string(), z.string().optional()),
    exec: z.custom<ExecCommand>((value) => typeof value === 'function').optional(),
    clientFactory: SqlClientFactorySchema.optional()
});

/** Input for {@link createDbPackageMigrator}. */
export interface CreateDbPackageMigratorInput {
    /** Absolute path to `packages/db`. */
    readonly dbPackageDir: string;
    /** Base environment for the child processes (the caller passes its own). */
    readonly env: Readonly<Record<string, string | undefined>>;
    /** Test seam: command runner. */
    readonly exec?: ExecCommand;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
}

/** Output of {@link createDbPackageMigrator}. */
export interface CreateDbPackageMigratorOutput {
    /** Migrates the database at `dbUrl`; closes every connection it opened. */
    readonly runMigrations: (dbUrl: string) => Promise<void>;
}

/**
 * Builds a migrator for `ensureTemplate` that installs the required
 * extensions, runs `drizzle-kit migrate` from `packages/db` and applies the
 * extras carril with `scripts/apply-postgres-extras.mjs`.
 *
 * @param input - {@link CreateDbPackageMigratorInput}
 * @returns {@link CreateDbPackageMigratorOutput}
 */
export function createDbPackageMigrator(
    input: CreateDbPackageMigratorInput
): CreateDbPackageMigratorOutput {
    // The live process environment is an exotic object that z.record rejects:
    // validate a plain copy of it.
    const parsed = CreateDbPackageMigratorInputSchema.parse({ ...input, env: { ...input.env } });
    const exec = parsed.exec ?? defaultExec;
    const factory = parsed.clientFactory ?? createPgClient;
    const { dbPackageDir } = parsed;

    return {
        runMigrations: async (dbUrl) => {
            const url = PostgresUrlSchema.parse(dbUrl);
            await withClient({
                factory,
                url,
                work: async (client) => {
                    for (const extension of REQUIRED_EXTENSIONS) {
                        await client.query(`CREATE EXTENSION IF NOT EXISTS "${extension}"`);
                    }
                }
            });
            await exec({
                file: 'pnpm',
                args: ['run', 'drizzle-kit', 'migrate', '--config', 'drizzle.config.ts'],
                cwd: dbPackageDir,
                env: { ...parsed.env, HOSPEDA_DATABASE_URL: url },
                timeoutMs: 300_000
            });
            await exec({
                file: 'node',
                args: [join(dbPackageDir, 'scripts/apply-postgres-extras.mjs'), url],
                cwd: dbPackageDir,
                env: { ...parsed.env },
                timeoutMs: 120_000
            });
        }
    };
}
