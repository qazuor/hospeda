/**
 * @file check-no-flake-hunt-request.ts
 * @description GUARD (HOS-2803 / HOS-2799 T-2.9): the flake-hunt request file never
 * lands on `staging` or `main`.
 *
 * A push to a `flake-hunt/**` branch starts `.github/workflows/flake-hunt.yml`, which
 * reads its request from {@link REQUEST_FILE} on that branch. The file belongs to that
 * throwaway branch alone. On an integration branch it would mean nothing to CI, and a
 * later `flake-hunt/**` branch cut from there would silently inherit a stale request.
 * So a PR that carries it fails here.
 *
 * ## Predicate
 *
 * No tracked file is named `flake-hunt.request.json`, at the path the workflow reads
 * or anywhere else (a copy elsewhere is the same mistake one rename away).
 *
 * ## What it cannot see
 *
 * - Untracked files: only what git tracks can reach a branch.
 * - A request under another file name: the workflow reads one fixed path, so another
 *   name starts nothing.
 *
 * Exit codes: 0 = clean; 1 = the file is tracked.
 */

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

/** The path flake-hunt.yml reads on a push (mirrors scripts/ci/flake-hunt-inputs.ts). */
export const REQUEST_FILE = '.github/flake-hunt.request.json';
const REQUEST_NAME = /(?:^|\/)flake-hunt\.request\.json$/;

/**
 * Runs the guard over a tree.
 *
 * @param input - Optional repo root (injectable for tests).
 * @returns The exit code and the report text.
 */
export function run({ root }: { readonly root?: string } = {}): {
    readonly exitCode: 0 | 1;
    readonly output: string;
} {
    const repoRoot = root ?? resolve(import.meta.dirname, '..');
    const tracked = execFileSync('git', ['ls-files', '-z'], {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024
    })
        .split('\0')
        .filter((file) => REQUEST_NAME.test(file));
    const lines = ['=== GUARD: no flake-hunt request file on an integration branch (HOS-2803) ==='];
    if (tracked.length > 0) {
        for (const file of tracked) {
            lines.push(
                `FAIL ${file}: a flake-hunt request belongs to its flake-hunt/** branch only. Remove it from this branch (git rm ${file}); to hunt, use scripts/ci/start-flake-hunt.sh, which never touches your branch.`
            );
        }
        return { exitCode: 1, output: lines.join('\n') };
    }
    lines.push(`OK: no tracked ${REQUEST_FILE}.`);
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
