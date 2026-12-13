/**
 * Post-build Sentry source-map upload for hospeda-api.
 *
 * Why this exists instead of `@sentry/esbuild-plugin`: tsup writes its output
 * itself, so the esbuild plugin never saw the emitted files ("Didn't find any
 * matching sources for debug ID upload") and, by default, never failed the
 * build when an upload broke.
 *
 * Behaviour:
 * - `SENTRY_AUTH_TOKEN` empty or unset: logs and exits 0 (local builds work).
 * - Token set: `sentry-cli sourcemaps inject ./dist` then `sentry-cli
 *   sourcemaps upload ./dist`. Any failure exits non-zero so the build fails.
 *
 * `inject` rewrites the JS files (adds a debug ID), so run it BEFORE the dist
 * directory is copied to the runtime image. Debug IDs match stack frames to
 * maps, so no release name is needed.
 *
 * Must run through `pnpm run` so `sentry-cli` is on PATH.
 */
import { spawnSync } from 'node:child_process';

const ORG = 'qazuor';
const PROJECT = 'hospeda-api';
const DIST = './dist';

if (!process.env.SENTRY_AUTH_TOKEN) {
    console.log('[sentry-sourcemaps] SENTRY_AUTH_TOKEN is empty: skipping source map upload.');
    process.exit(0);
}

/**
 * Runs one sentry-cli subcommand and exits the process on failure.
 *
 * @param args - Arguments passed to `sentry-cli`.
 */
const runCli = (args) => {
    console.log(`[sentry-sourcemaps] sentry-cli ${args.join(' ')}`);
    const result = spawnSync('sentry-cli', args, { stdio: 'inherit' });
    if (result.error || result.status !== 0) {
        console.error(
            `[sentry-sourcemaps] FAILED (${result.error?.message ?? `exit ${result.status}`}).`
        );
        process.exit(1);
    }
};

runCli(['sourcemaps', 'inject', DIST]);
runCli(['sourcemaps', 'upload', '--org', ORG, '--project', PROJECT, DIST]);
console.log('[sentry-sourcemaps] source maps uploaded.');
