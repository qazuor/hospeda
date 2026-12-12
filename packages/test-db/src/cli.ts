/**
 * `@repo/test-db` command line.
 *
 *   tsx src/cli.ts ensure-template [--admin-url=URL]
 *   tsx src/cli.ts prune-templates [--admin-url=URL] [--keep=3]
 *   tsx src/cli.ts sweep [--admin-url=URL] [--run-id=ID] [--suite=S] [--stale-hours=6]
 *
 * `--stale-hours` is floored at 1 (a smaller value is rejected).
 *
 * The admin URL defaults to `HOSPEDA_TEST_DATABASE_URL` pointed at the
 * `postgres` maintenance DB, else the local docker default (the same fallback
 * the integration globalSetups use). `HOSPEDA_TEST_DB_PREFIX` overrides the
 * namespace. Both are test-only variables (spec HOS-2799 section 7.2), read from
 * the environment the entry point injects.
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { MAINTENANCE_DB, resolveDbPrefix, SUITES, withDatabase } from './names';
import type { SqlClientFactory } from './sql-client';
import { ensureTemplate, pruneTemplates } from './template';
import { sweepWorkerDbs } from './worker-db';

/** Fallback cluster when no test database URL is set (docker compose dev Postgres). */
export const LOCAL_ADMIN_URL = 'postgresql://hospeda_user:hospeda_pass@localhost:5436/postgres';

const PACKAGE_DIR = resolve(import.meta.dirname, '..');
const DB_PACKAGE_DIR = resolve(PACKAGE_DIR, '../db');

/** Input for {@link main}. */
export interface MainInput {
    /** Arguments after the script path. */
    readonly argv: readonly string[];
    /** Environment to read the test-only variables from. */
    readonly env: Readonly<Record<string, string | undefined>>;
    /** Line sink for results. */
    readonly print: (line: string) => void;
    /** Test seam: client factory; default `pg`. */
    readonly clientFactory?: SqlClientFactory;
    /** Test seam: migrator for `ensure-template`. */
    readonly runMigrations?: (dbUrl: string) => Promise<void>;
    /** Test seam: migrations dir for `ensure-template`. */
    readonly migrationsDir?: string;
}

/** Output of {@link main}. */
export interface MainOutput {
    /** Process exit code. */
    readonly exitCode: number;
}

const USAGE =
    'usage: cli.ts <ensure-template|prune-templates|sweep> [--admin-url=URL] [--keep=N] [--run-id=ID] [--suite=S] [--stale-hours=N]';

/** Parses `--name=value` flags; rejects anything else. */
function parseFlags(args: readonly string[]): ReadonlyMap<string, string> {
    const flags = new Map<string, string>();
    for (const arg of args) {
        const match = /^--([a-z-]+)=(.+)$/.exec(arg);
        if (match?.[1] === undefined || match[2] === undefined) {
            throw new Error(`unknown argument "${arg}"`);
        }
        flags.set(match[1], match[2]);
    }
    return flags;
}

/** Parses a numeric flag, or returns undefined when absent. */
function numberFlag(flags: ReadonlyMap<string, string>, name: string): number | undefined {
    const raw = flags.get(name);
    if (raw === undefined) return undefined;
    const value = Number(raw);
    if (!Number.isFinite(value)) throw new Error(`--${name} must be a number, got "${raw}"`);
    return value;
}

/** Resolves the maintenance-DB URL from the flag, the env, or the local default. */
function resolveAdminUrl(
    flags: ReadonlyMap<string, string>,
    env: Readonly<Record<string, string | undefined>>
): string {
    const fromFlag = flags.get('admin-url');
    if (fromFlag !== undefined) return fromFlag;
    const testUrl = env.HOSPEDA_TEST_DATABASE_URL;
    if (testUrl !== undefined && testUrl !== '') {
        return withDatabase({ url: testUrl, dbName: MAINTENANCE_DB });
    }
    return LOCAL_ADMIN_URL;
}

/** Message of an error and of every `cause` under it. */
function describeError(error: unknown): string {
    const parts: string[] = [];
    let current: unknown = error;
    while (current !== undefined && parts.length < 5) {
        parts.push(current instanceof Error ? current.message : String(current));
        current = current instanceof Error ? current.cause : undefined;
    }
    return parts.join(' <- caused by: ');
}

/**
 * Runs one CLI command. Never throws: errors are printed and mapped to exit 1.
 *
 * @param input - {@link MainInput}
 * @returns {@link MainOutput}
 */
export async function main(input: MainInput): Promise<MainOutput> {
    const [command, ...rest] = input.argv;
    try {
        const flags = parseFlags(rest);
        const adminUrl = resolveAdminUrl(flags, input.env);
        const { prefix } = resolveDbPrefix({ env: input.env });
        const factory =
            input.clientFactory === undefined ? {} : { clientFactory: input.clientFactory };

        switch (command) {
            case 'ensure-template': {
                const { templateName, created } = await ensureTemplate({
                    adminUrl,
                    migrationsDir: input.migrationsDir ?? resolve(DB_PACKAGE_DIR, 'src/migrations'),
                    env: input.env,
                    ...(input.runMigrations === undefined
                        ? {}
                        : { runMigrations: input.runMigrations }),
                    prefix,
                    ...factory
                });
                input.print(`${created ? 'template built' : 'template reused'}: ${templateName}`);
                return { exitCode: 0 };
            }
            case 'prune-templates': {
                const keep = numberFlag(flags, 'keep');
                const { dropped, kept } = await pruneTemplates({
                    adminUrl,
                    prefix,
                    ...(keep === undefined ? {} : { keep }),
                    ...factory
                });
                input.print(`templates kept: ${kept.join(', ') || '(none)'}`);
                input.print(`templates dropped: ${dropped.join(', ') || '(none)'}`);
                return { exitCode: 0 };
            }
            case 'sweep': {
                const runId = flags.get('run-id');
                const suite = flags.get('suite');
                const staleHours = numberFlag(flags, 'stale-hours');
                const { dropped } = await sweepWorkerDbs({
                    adminUrl,
                    prefix,
                    ...(runId === undefined ? {} : { runId }),
                    ...(suite === undefined ? {} : { suite: z.enum(SUITES).parse(suite) }),
                    ...(staleHours === undefined ? {} : { staleHours }),
                    ...factory
                });
                input.print(`worker databases dropped: ${dropped.join(', ') || '(none)'}`);
                return { exitCode: 0 };
            }
            default:
                input.print(USAGE);
                return { exitCode: 1 };
        }
    } catch (error) {
        input.print(`[test-db] ${command ?? '(no command)'} failed: ${describeError(error)}`);
        return { exitCode: 1 };
    }
}

const invokedPath = process.argv[1];
if (invokedPath !== undefined && import.meta.url === pathToFileURL(invokedPath).href) {
    const { exitCode } = await main({
        argv: process.argv.slice(2),
        env: process.env,
        print: (line) => {
            process.stdout.write(`${line}\n`);
        }
    });
    process.exitCode = exitCode;
}
