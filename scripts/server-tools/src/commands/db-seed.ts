/**
 * `hops db-seed` — run `pnpm --filter @repo/seed seed ...` against the
 * target environment's Postgres database, optionally pulling the latest
 * seed data from git first.
 *
 * Equivalent to typing by hand on the VPS:
 *   cd ~/hospeda && git pull
 *   pnpm --filter @repo/seed seed --reset --required --example
 *
 * Architecture notes (V1):
 *   - hops runs ON the VPS, so the "pull" step is a LOCAL git pull in
 *     the repo at `$HOPS_REPO_ROOT` (default `~/hospeda`). No SSH.
 *   - The seed runs from the VPS host, NOT inside a container. This
 *     keeps the data path simple: `git pull` updates JSON fixtures
 *     under `packages/seed/src/data/` and the next `pnpm seed`
 *     invocation reads them directly. Running inside the API container
 *     would require either a bind mount of the repo or a redeploy on
 *     every seed-data change — neither is set up in the current Coolify
 *     deploy.
 *   - The Postgres URL is DERIVED at runtime by inspecting the target's
 *     Postgres container: user/db come from {@link getDbCredentials}
 *     (the same source `hops psql` uses), POSTGRES_PASSWORD is read
 *     from the container's env, and host:port comes from `docker port`.
 *     No new secret lives in `.env.local`. The container's 5432 MUST be
 *     published to the host — the seed connects via the published port,
 *     not via the docker network.
 *
 * Safety:
 *   - `--target=prod` (the default) prompts with a destructive
 *     confirmation before running. `--yes` skips it.
 *   - `--example` is OFF by default on `--target=prod` (HOS-564): it loads
 *     Faker-generated demo content with well-known credentials, so a bare
 *     `hops db-seed --target=prod` seeds only the required group. An
 *     EXPLICIT `--example` against prod is refused outright, before any
 *     git pull / install / build, with no `--yes` bypass. The seed
 *     package enforces the same rule at its own entrypoint. See
 *     `packages/seed/CLAUDE.md`.
 *   - `--target=staging` does not require an extra confirmation (it is
 *     designed to be reseeded freely). The `--pull` prompt still runs
 *     unless `--pull` / `--no-pull` is passed.
 */

import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { withBuildHeap } from '../lib/build-heap.ts';
import { findContainer, getActiveTarget } from '../lib/container-lookup.ts';
import { get } from '../lib/env.ts';
import { die, log } from '../lib/log.ts';
import { runMigrateSequence } from '../lib/migrate-core.ts';
import { buildPostgresUrl } from '../lib/postgres.ts';
import { confirm } from '../lib/prompt.ts';
import { resolveRepoRoot } from '../lib/repo-root.ts';
import { runner } from '../lib/runner.ts';
import { getDbCredentials, type Target } from '../lib/target.ts';

const HELP = `
hops db-seed [--target=prod|staging]
             [--pull | --no-pull]
             [--no-reset] [--no-required] [--no-example]
             [--clean-images]
             [--build]
             [--migrate] [--no-apply-extras]
             [--baseline-stamp]
             [--yes]

Run \`pnpm --filter @repo/seed seed\` against the target environment.

Default behaviour (schema-sync is NOT included by default — run \`hops
db-migrate\` separately first, or pass \`--migrate\` to include it):
  --reset, --required are ON. --example is ON on --target=staging and OFF
  on --target=prod (HOS-564: it creates accounts with a well-known password;
  an explicit --example on prod is refused). --build, --clean-images,
  --migrate are OFF. The default invocation:
    1. (optional) git pull $HOPS_REPO_ROOT
    2. (after pull) pnpm install --frozen-lockfile
    3. pnpm --filter @repo/seed seed --reset --required [--example]

  The seed runs via tsx with tsconfig path resolution, so workspace
  deps resolve from their src/ directories without a build step.
  Pass --build to force a turbo build first (escape hatch for deps
  that need dist/ artifacts, or for CI parity).

  NODE_ENV is set to 'production' for --target=prod (billing seeds
  use livemode: true) and 'development' for --target=staging.

  Cloudinary assets under hospeda/<env>/seed/ are preserved by
  default. Pass \`--clean-images\` to opt into remote deletion.

With --migrate:
  Before seeding, runs the full migration sequence:
    a. pnpm --filter @repo/db db:migrate   (drizzle-kit migrate, NOT push)
    b. pnpm db:apply-extras                (triggers / extras)
  This is equivalent to running \`hops db-migrate --no-backup --no-pull\`
  before seeding. Use this when you want schema + data in one step.
  The schema sync uses the VERSIONED migration carril — never push.

Flags:
  --migrate           Run drizzle-kit migrate + apply-extras before seeding.
                      Off by default — assumes the schema is already in sync
                      (e.g. \`hops db-migrate\` was run first).
  --no-apply-extras   When used with --migrate: skip the Postgres extras after
                      migrate. Without --migrate, this flag has no effect.
                      The default ON behaviour is idempotent.
  --baseline-stamp    STAMP-ONLY mode (HOS-1952). Does NOT seed and does NOT
                      wipe: runs \`pnpm --filter @repo/seed seed --data-migrate
                      --baseline-stamp\` against the target DB, which records
                      every pending seed data-migration in the \`seed_migrations\`
                      ledger as applied WITHOUT running its up() — the baseline
                      fixtures already reflect the post-migration end state.
                      Migrations flagged \`contentOnly\` are the exception: the
                      seed runs those for real (their content has no fixture).
                      Use it AFTER a reset+seed (\`hops db-seed\`), as the
                      \`pnpm db:fresh\` chain does. The DB is resolved by
                      --target like the rest of the command. REFUSED on
                      --target=prod (even with --yes): a reset keeps the
                      ledger, so a live DB cannot be told from a reset one
                      and real pending migrations would be marked applied
                      unrun. On prod use \`hops db-seed-migrate\`. Also
                      refused with --example, --clean-images, --migrate,
                      --no-reset, --no-required, --no-example.
  --no-reset          Skip the database reset step (population only).
                      May fail on UNIQUE violations if rows already exist.
  --no-required       Skip the --required step (rare; tests / partial seeds).
  --example           Opt INTO the example step. Accepted on staging (already
                      the default there); REFUSED on --target=prod.
  --no-example        Skip the --example step (required-only seed). Redundant
                      on prod, where it is already off.
  --clean-images      Opt INTO Cloudinary cleanup. Forwards the
                      HOSPEDA_CLOUDINARY_* creds to the seed so it
                      deletes every asset under hospeda/<env>/seed/
                      before reseeding. Slow but produces a fully
                      consistent state (no orphan assets pointing at
                      rows that no longer exist).
  --build             Force a turbo build of workspace deps before seeding.
                      Off by default — the seed resolves deps from src/ via
                      tsconfig paths. Use this escape hatch when a dep needs
                      a dist/ artifact, or for CI parity.
  --pull              Always git pull $HOPS_REPO_ROOT before seeding.
                      Mutually exclusive with --no-pull.
  --no-pull           Never git pull. Mutually exclusive with --pull.
  --no-install        Skip \`pnpm install --frozen-lockfile\` after the pull.
                      Only use when you are certain the pulled commits added
                      no dependency. Has no effect when no pull happens.
  --yes               Skip the destructive-action confirm. Does NOT skip
                      the pull prompt — combine with --pull / --no-pull
                      for full unattended operation.
  --help, -h          Show this help.

Without --pull / --no-pull the command asks interactively:
  "Pull latest seed data from git first? (Y/n)"

Unattended examples:
  hops db-seed --target=staging --no-pull --yes
  hops db-seed --target=prod --pull --yes                      # prod: required only
  hops db-seed --target=staging --no-pull --yes --no-example   # required only
  hops db-seed --target=staging --migrate --no-pull --yes      # migrate + seed
  hops db-seed --target=staging --baseline-stamp --no-pull --yes   # stamp ledger only

Required environment variables (in scripts/server-tools/.env.local):
  HOPS_<TARGET>_POSTGRES_UUID         Coolify Postgres service UUID for the target.
  HOPS_REPO_ROOT (optional)           Path to the hospeda checkout. Default ~/hospeda.

When passing --clean-images, also set these three:
  HOSPEDA_CLOUDINARY_CLOUD_NAME       Cloudinary cloud name.
  HOSPEDA_CLOUDINARY_API_KEY          Cloudinary API key.
  HOSPEDA_CLOUDINARY_API_SECRET       Cloudinary API secret.

Without --clean-images these three are NOT read.

The Postgres URL is derived automatically by inspecting the target's
Postgres container (password from its env, host:port from \`docker port\`).
The container's port 5432 MUST be published to the host — the seed runs
on the host, not inside the docker network.

Notes:
  This command WIPES the target database by default (--reset is on).
  It is the same workflow as the dev-only \`pnpm db:seed\` script — the
  --example pass loads Faker-generated content with the well-known
  admin@hospeda.com credentials. Read packages/seed/CLAUDE.md before
  using against any environment that holds real data.

  Schema sync is intentionally NOT included by default. The recommended
  workflow is:
    hops db-migrate --target=<env> [options]
    hops db-seed    --target=<env> [options]
  Or combined with --migrate:
    hops db-seed    --target=<env> --migrate [options]
`.trim();

export interface ParsedArgs {
    readonly reset: boolean;
    readonly required: boolean;
    readonly example: boolean;
    /**
     * True only when `--example` was passed EXPLICITLY (and not cancelled by
     * `--no-example`). Lets {@link resolveTargetFlags} tell "defaulted on"
     * (silently turned off on prod) from "asked for" (refused on prod).
     */
    readonly exampleExplicit: boolean;
    readonly cleanImages: boolean;
    readonly build: boolean;
    /**
     * When true, run drizzle-kit migrate + apply-extras before seeding.
     * Replaces the old `push` flag which used `drizzle-kit push` (DEV-ONLY).
     * Default: false — assumes the schema is already in sync.
     */
    readonly migrate: boolean;
    readonly applyExtras: boolean;
    /**
     * When true (default), run `pnpm install --frozen-lockfile` after a git
     * pull so a pulled dependency doesn't leave node_modules stale (BETA-122,
     * mirrors the db-migrate BETA-102 fix). Skippable via `--no-install`. Has
     * no effect when no pull happens.
     */
    readonly install: boolean;
    readonly pull: 'on' | 'off' | 'ask';
    readonly skipConfirm: boolean;
    /**
     * HOS-1952: stamp-only mode. Runs the seed CLI's
     * `--data-migrate --baseline-stamp` path INSTEAD of a seed: no reset, no
     * required/example groups. Used after a reset+seed so the `seed_migrations`
     * ledger records the data-migrations the baseline already covers.
     */
    readonly baselineStamp: boolean;
    /**
     * Which of `--no-reset` / `--no-required` / `--no-example` were passed.
     * Meaningless in stamp-only mode, so {@link resolveTargetFlags} refuses
     * them there instead of ignoring them.
     */
    readonly seedShapingFlags: ReadonlyArray<string>;
}

export function parseArgs(argv: ReadonlyArray<string>): ParsedArgs {
    const args = [...argv];

    const wantsPull = args.includes('--pull');
    const skipsPull = args.includes('--no-pull');
    if (wantsPull && skipsPull) {
        die('--pull and --no-pull are mutually exclusive.');
    }

    return {
        reset: !args.includes('--no-reset'),
        required: !args.includes('--no-required'),
        example: !args.includes('--no-example'),
        exampleExplicit: args.includes('--example') && !args.includes('--no-example'),
        cleanImages: args.includes('--clean-images'),
        build: args.includes('--build'),
        migrate: args.includes('--migrate'),
        applyExtras: !args.includes('--no-apply-extras'),
        install: !args.includes('--no-install'),
        pull: wantsPull ? 'on' : skipsPull ? 'off' : 'ask',
        skipConfirm: args.includes('--yes'),
        baselineStamp: args.includes('--baseline-stamp'),
        seedShapingFlags: ['--no-reset', '--no-required', '--no-example'].filter((flag) =>
            args.includes(flag)
        )
    };
}

/** Result of {@link resolveTargetFlags}. */
export interface ResolvedTargetFlags {
    /** Flags after applying the per-target policy. */
    readonly parsed: ParsedArgs;
    /** Set when the combination must be refused outright. */
    readonly refusal?: string;
}

/**
 * HOS-564: applies the per-target `--example` policy. `--example` creates
 * accounts with the repo-committed password, so on `--target=prod` it is OFF
 * by default and an explicit `--example` is refused (no `--yes` bypass).
 * Pure: run it right after parsing, before any side effect.
 *
 * @param args.parsed - Flags from {@link parseArgs}.
 * @param args.target - The active target (`prod`, `staging`, ...).
 * @returns The flags to use, or a `refusal` message.
 */
export function resolveTargetFlags(args: {
    readonly parsed: ParsedArgs;
    readonly target: string;
}): ResolvedTargetFlags {
    const { parsed, target } = args;
    if (parsed.baselineStamp) {
        // Stamp-only mode seeds nothing, so flags that only make sense for a
        // seed would be silently ignored: refuse them instead (fail closed).
        const conflicts = [
            parsed.exampleExplicit ? '--example' : null,
            parsed.cleanImages ? '--clean-images' : null,
            parsed.migrate ? '--migrate' : null,
            ...parsed.seedShapingFlags
        ].filter((flag): flag is string => flag !== null);
        if (conflicts.length > 0) {
            return {
                parsed,
                refusal: `--baseline-stamp is stamp-only (no seed, no wipe) and cannot be combined with ${conflicts.join(', ')}. Run \`hops db-seed\` first, then \`hops db-seed --baseline-stamp\`.`
            };
        }
    }
    if (target !== 'prod') return { parsed };
    if (parsed.baselineStamp) {
        // HOS-1952: `reset` keeps `seed_migrations` (partitionTablesForReset), so
        // the ledger is never empty after a reset and nothing here can tell a
        // freshly reset database from a live one. Stamping a live one records
        // REAL pending migrations as applied without running them. The use case
        // is staging/local after a reset, so prod is refused outright, --yes or not.
        return {
            parsed,
            refusal:
                '--baseline-stamp is refused on --target=prod: it marks pending data-migrations as applied WITHOUT running them, and a live database cannot be told apart from a freshly reset one (a reset keeps the seed_migrations ledger). Use `hops db-seed-migrate --target=prod` to apply pending migrations.'
        };
    }
    if (parsed.exampleExplicit) {
        return {
            parsed,
            refusal:
                '--example is refused on --target=prod: it creates accounts with a well-known password committed in the repo. Omit it (it is off by default on prod).'
        };
    }
    return { parsed: { ...parsed, example: false } };
}

export function buildSeedArgs(parsed: ParsedArgs): ReadonlyArray<string> {
    if (parsed.baselineStamp) {
        return ['--filter', '@repo/seed', 'seed', '--data-migrate', '--baseline-stamp'];
    }
    const flags: string[] = [];
    if (parsed.reset) flags.push('--reset');
    if (parsed.required) flags.push('--required');
    if (parsed.example) flags.push('--example');
    return ['--filter', '@repo/seed', 'seed', ...flags];
}

export function formatFlagSummary(parsed: ParsedArgs): string {
    if (parsed.baselineStamp) return '+baseline-stamp (stamp-only: no seed, no reset)';
    const on: string[] = [];
    const off: string[] = [];
    (parsed.reset ? on : off).push('reset');
    (parsed.required ? on : off).push('required');
    (parsed.example ? on : off).push('example');
    (parsed.cleanImages ? on : off).push('clean-images');
    (parsed.build ? on : off).push('build');
    (parsed.migrate ? on : off).push('migrate');
    if (parsed.migrate) {
        (parsed.applyExtras ? on : off).push('apply-extras');
    }
    const onPart = on.length > 0 ? `+${on.join(' +')}` : '';
    const offPart = off.length > 0 ? `-${off.join(' -')}` : '';
    return [onPart, offPart].filter((s) => s.length > 0).join(' ');
}

/** Prod confirmation decision from {@link getProdConfirmation}. */
export interface ProdConfirmation {
    /** Whether the operator must confirm before the run proceeds. */
    readonly required: boolean;
    /** Which warning/prompt applies; `none` when no confirmation is needed. */
    readonly kind: 'none' | 'wipe' | 'seed';
}

/**
 * Decides whether a prod run needs an explicit confirmation. `--yes` skips it.
 * Staging never prompts. Pure so the prod guard is unit-testable.
 *
 * @param args.parsed - Flags after {@link resolveTargetFlags}.
 * @param args.target - The active target.
 * @returns The confirmation kind, or `{ required: false, kind: 'none' }`.
 */
export function getProdConfirmation(args: {
    readonly parsed: ParsedArgs;
    readonly target: string;
}): ProdConfirmation {
    const { parsed, target } = args;
    if (target !== 'prod' || parsed.skipConfirm) return { required: false, kind: 'none' };
    // --baseline-stamp never reaches here on prod: resolveTargetFlags refuses it.
    return { required: true, kind: parsed.reset ? 'wipe' : 'seed' };
}

/**
 * Collect the env vars the seed needs to do Cloudinary cleanup. Returns
 * an empty object when `cleanImages` is false, so the seed will skip
 * Cloudinary deletion (it logs an informational message and continues).
 *
 * We forward the vars from the toolkit's `.env.local` rather than the
 * project's `apps/api/.env.local` so the seed runs even when the
 * project env file is not present on the host — operators only need
 * to maintain the values in one place (the toolkit's local config).
 *
 * Logs a warning when `cleanImages` is opt-in (true) but the vars are
 * missing — the operator clearly asked for cleanup but the values
 * aren't set up; without this warning the seed would silently skip
 * the deletion and leave orphan assets, which is exactly what
 * `--clean-images` is supposed to prevent.
 */
export function collectCloudinaryEnv(cleanImages: boolean): Readonly<Record<string, string>> {
    if (!cleanImages) return {};
    const cloudName = get('HOSPEDA_CLOUDINARY_CLOUD_NAME');
    const apiKey = get('HOSPEDA_CLOUDINARY_API_KEY');
    const apiSecret = get('HOSPEDA_CLOUDINARY_API_SECRET');
    const env: Record<string, string> = {};
    if (cloudName) env.HOSPEDA_CLOUDINARY_CLOUD_NAME = cloudName;
    if (apiKey) env.HOSPEDA_CLOUDINARY_API_KEY = apiKey;
    if (apiSecret) env.HOSPEDA_CLOUDINARY_API_SECRET = apiSecret;
    if (!cloudName || !apiKey || !apiSecret) {
        log.warn(
            '--clean-images requested but HOSPEDA_CLOUDINARY_CLOUD_NAME / _API_KEY / _API_SECRET are not all set in scripts/server-tools/.env.local. The seed will skip remote asset deletion (the local cache is still cleaned).'
        );
    }
    return env;
}

async function gitPullRepo(repoRoot: string): Promise<void> {
    log.info(`git pull in ${repoRoot}`);
    const result = await runner.run(['git', '-C', repoRoot, 'pull'], { inherit: true });
    if (result.exitCode !== 0) {
        die(`git pull failed (exit ${result.exitCode}). Resolve manually before retrying.`);
    }
    log.ok('Repo updated.');
}

/**
 * Run `pnpm install --frozen-lockfile` in the repo root after a git pull.
 *
 * Without this, a pulled commit that introduces a new dependency leaves
 * node_modules stale, so the subsequent seed (or the optional --build) runs
 * against an out-of-date tree and fails. db-seed had the same latent gap the
 * db-migrate BETA-102 fix already closed, so this mirrors it (BETA-122).
 * `--frozen-lockfile` is a near no-op when the tree is already in sync, so
 * this stays cheap on re-runs. Skippable via `--no-install`.
 */
async function installDeps(repoRoot: string): Promise<void> {
    log.info(`pnpm install --frozen-lockfile in ${repoRoot}`);
    const result = await runner.run(['pnpm', 'install', '--frozen-lockfile'], {
        cwd: repoRoot,
        inherit: true
    });
    if (result.exitCode !== 0) {
        die(
            `pnpm install failed (exit ${result.exitCode}). Resolve dependency state before retrying, or pass --no-install to skip.`
        );
    }
    log.ok('Dependencies installed.');
}

/**
 * Build the workspace dependencies of `@repo/seed` via turbo (opt-in via --build).
 *
 * By default the seed resolves deps from their src/ directories via tsconfig
 * paths, so no build is needed. This function is an escape hatch for when a
 * dep needs a real dist/ artifact, or for CI parity.
 *
 * Filter syntax: `@repo/seed^...` builds every dependency of `@repo/seed`
 * but NOT `@repo/seed` itself (the seed has no build script — its
 * package.json points directly at `./src/index.ts`).
 */
async function buildSeedDependencies(repoRoot: string): Promise<void> {
    log.info('Building workspace dependencies of @repo/seed (turbo, cached)...');
    const result = await runner.run(['pnpm', 'turbo', 'run', 'build', '--filter=@repo/seed^...'], {
        cwd: repoRoot,
        inherit: true,
        env: withBuildHeap()
    });
    if (result.exitCode !== 0) {
        die(
            `Build failed (exit ${result.exitCode}). The seed cannot run without dist/ files for its workspace deps. Inspect the output above; if the issue is transient, pass --no-build to skip.`
        );
    }
    log.ok('Dependencies built.');
}

// runApplyExtras and runDbMigrate are imported from migrate-core.ts.
// runDbPush (drizzle-kit push) has been removed — push is DEV-ONLY and must
// never run on staging or prod. Use `hops db-migrate` or `--migrate` instead.

async function runSeed(params: {
    readonly repoRoot: string;
    readonly databaseUrl: string;
    readonly seedArgs: ReadonlyArray<string>;
    readonly cloudinaryEnv: Readonly<Record<string, string>>;
    readonly nodeEnv: 'production' | 'development';
}): Promise<void> {
    log.info(`Running: pnpm ${params.seedArgs.join(' ')}`);
    log.hint(`cwd: ${params.repoRoot}  NODE_ENV: ${params.nodeEnv}`);
    const result = await runner.run(['pnpm', ...params.seedArgs], {
        cwd: params.repoRoot,
        inherit: true,
        env: {
            HOSPEDA_DATABASE_URL: params.databaseUrl,
            NODE_ENV: params.nodeEnv,
            ...params.cloudinaryEnv
        }
    });
    if (result.exitCode !== 0) {
        die(`Seed failed (exit ${result.exitCode}). Inspect the output above.`);
    }
}

/** Injection points for {@link dbSeed}; defaults are the real implementations. */
export interface DbSeedDeps {
    /** Resolves the active target. */
    readonly getTarget?: () => Target;
    /** Aborts the command with a message (must not return). */
    readonly fail?: (message: string) => never;
}

export async function dbSeed(argv: ReadonlyArray<string>, deps: DbSeedDeps = {}): Promise<void> {
    const fail: (message: string) => never = deps.fail ?? die;
    if (argv.includes('--help') || argv.includes('-h')) {
        process.stdout.write(`${HELP}\n`);
        return;
    }

    const target = (deps.getTarget ?? getActiveTarget)();
    // HOS-564: per-target policy BEFORE any side effect (pull/install/build).
    const resolved = resolveTargetFlags({ parsed: parseArgs(argv), target });
    if (resolved.refusal) {
        fail(resolved.refusal);
    }
    const parsed = resolved.parsed;

    if (!parsed.baselineStamp && !parsed.reset && !parsed.required && !parsed.example) {
        fail('Nothing to do: --no-reset --no-required --no-example were all passed.');
    }

    const repoRoot = resolveRepoRoot();
    if (!existsSync(repoRoot)) {
        fail(
            `Repo root '${repoRoot}' not found. Set HOPS_REPO_ROOT in .env.local or clone the repo at ~/hospeda.`
        );
    }
    if (!existsSync(join(repoRoot, '.git'))) {
        fail(`'${repoRoot}' is not a git repository.`);
    }

    const container = await findContainer('postgres');
    const credentials = getDbCredentials(target);
    const databaseUrl = await buildPostgresUrl({
        container,
        user: credentials.user,
        db: credentials.database
    });
    const seedArgs = buildSeedArgs(parsed);

    log.info(`Target  : ${target}`);
    log.info(`Repo    : ${repoRoot}`);
    log.info(`DB      : ${credentials.user}@${container} → ${credentials.database}`);
    log.info(`Flags   : ${formatFlagSummary(parsed)}`);

    // ── Pull step ────────────────────────────────────────────────────
    // Resolution: explicit --pull / --no-pull wins; otherwise ask.
    let shouldPull: boolean;
    if (parsed.pull === 'on') {
        shouldPull = true;
    } else if (parsed.pull === 'off') {
        shouldPull = false;
    } else {
        shouldPull = await confirm('Pull latest seed data from git first?', {
            defaultValue: true
        });
    }

    if (shouldPull) {
        await gitPullRepo(repoRoot);
        // A pulled commit may add a dependency; install before building/seeding
        // so a stale node_modules doesn't break the run (BETA-122, mirrors the
        // db-migrate BETA-102 fix).
        if (parsed.install) {
            await installDeps(repoRoot);
        } else {
            log.hint('Skipping pnpm install (--no-install).');
        }
    } else {
        log.hint('Skipping git pull.');
    }

    // ── Build workspace deps (opt-in, not default) ──────────────────
    // The seed runs from `./src/index.ts` via tsx with tsconfig path
    // resolution, so workspace deps resolve from their src/ directories
    // without a build step. Pass --build to force a turbo build first
    // (escape hatch for deps that need dist/ artifacts, or CI parity).
    if (parsed.build) {
        await buildSeedDependencies(repoRoot);
    } else {
        log.hint('Skipping build (default). Seed resolves deps from src/ via tsconfig paths.');
    }

    // ── Destructive confirmation (prod only by default) ──────────────
    // --reset is the destructive flag — drops every row before the run.
    // Confirm in prod unless --yes was passed. Staging is designed to be
    // reseeded freely, so no extra prompt there.
    const prodConfirmation = getProdConfirmation({ parsed, target });
    if (prodConfirmation.kind === 'wipe') {
        log.warn('THIS WILL WIPE THE PRODUCTION DATABASE.');
        log.warn('--reset drops every row before reseeding.');
        if (parsed.cleanImages) {
            log.warn(
                '--clean-images deletes Cloudinary assets under hospeda/<env>/seed/ before reseeding.'
            );
        }
        const ok = await confirm('Type yes to PROCEED with db-seed against PRODUCTION', {
            defaultValue: false
        });
        if (!ok) {
            log.warn('Aborted.');
            return;
        }
    } else if (prodConfirmation.kind === 'seed') {
        // Non-reset prod run is non-destructive but still worth a heads-up.
        const ok = await confirm('Run db-seed (no --reset) against PRODUCTION?', {
            defaultValue: false
        });
        if (!ok) {
            log.warn('Aborted.');
            return;
        }
    }

    // ── Optional migrate step ────────────────────────────────────────
    // When --migrate is passed, run drizzle-kit migrate (VERSIONED carril,
    // NOT push) + apply-extras before seeding. This is the correct schema
    // sync path for staging/prod. Without --migrate, db-seed assumes the
    // schema is already in sync (run `hops db-migrate` first if needed).
    if (parsed.migrate) {
        log.info('Running migrate sequence before seed (--migrate)...');
        await runMigrateSequence({
            repoRoot,
            databaseUrl,
            target,
            reset: false, // db-seed --migrate never resets; use db-migrate --reset for that
            applyExtras: parsed.applyExtras,
            backup: undefined // no pre-migrate backup from within db-seed
        });
    } else {
        log.hint(
            'Skipping schema migration (--migrate not passed). Run `hops db-migrate` first if the schema is out of sync.'
        );
    }

    // ── Seed ─────────────────────────────────────────────────────────
    // NODE_ENV controls billing seeds' `livemode`. For prod target we
    // want livemode: true (real MercadoPago plans); for staging we
    // want livemode: false (test mode plans the sandbox accepts).
    const cloudinaryEnv = collectCloudinaryEnv(parsed.cleanImages);
    const nodeEnv: 'production' | 'development' = target === 'prod' ? 'production' : 'development';
    await runSeed({ repoRoot, databaseUrl, seedArgs, cloudinaryEnv, nodeEnv });

    log.ok(`db-seed completed against ${target}.`);
    log.hint(
        'Verify with `hops db-counts`. If schema was not migrated, run `hops db-migrate` first.'
    );
}
