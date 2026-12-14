/**
 * @fileoverview The pnpm store cache key of the shared setup action hashes the root
 * lockfile by its literal path (HOS-2802, T-1.6).
 *
 * With `hashFiles('**\/pnpm-lock.yaml')` the runner evaluates the glob again in the cache
 * action's post step, after the install, and walks the whole `node_modules` tree: about
 * 10 s per job (median of 114 jobs) to learn what the main step already stored. A literal
 * path costs nothing. The literal is only equivalent while the repo has a single lockfile,
 * so this also pins that.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const action = readFileSync(path.join(repoRoot, '.github/actions/setup/action.yml'), 'utf8');

/**
 * Workflows that do not use the composite action and keep their own pnpm store cache step.
 * They must carry the same literal key, or they pay the same post-step tree walk.
 */
const inlineCacheWorkflows = [
    'validate-docs.yml',
    'lighthouse.yml',
    'e2e-nightly.yml',
    'e2e-pr.yml',
    'e2e-local.self-hosted.yml'
] as const;

/** `hashFiles(...)` arguments of every non-comment line of the action. */
function hashFilesCalls({ text }: { readonly text: string }): readonly string[] {
    return text
        .split('\n')
        .filter((line) => !/^\s*#/.test(line))
        .flatMap((line) => [...line.matchAll(/hashFiles\(([^)]*)\)/g)].map((m) => m[1] as string));
}

describe('setup action cache key (T-1.6)', () => {
    it('hashes the root lockfile by its literal path, with no glob', () => {
        expect(hashFilesCalls({ text: action })).toEqual(["'pnpm-lock.yaml'"]);
    });

    it('is the same hash as the recursive form only while one lockfile is tracked', () => {
        const tracked = execFileSync(
            'git',
            ['ls-files', '--', '**/pnpm-lock.yaml', 'pnpm-lock.yaml'],
            {
                cwd: repoRoot,
                encoding: 'utf8'
            }
        )
            .split('\n')
            .filter((line) => line.length > 0);
        expect(tracked).toEqual(['pnpm-lock.yaml']);
    });

    it('fails on the recursive glob (mutation)', () => {
        const mutated = action.replace(
            "hashFiles('pnpm-lock.yaml')",
            "hashFiles('**/pnpm-lock.yaml')"
        );
        expect(mutated).not.toBe(action);
        expect(hashFilesCalls({ text: mutated })).not.toEqual(["'pnpm-lock.yaml'"]);
    });

    describe.each(inlineCacheWorkflows)('workflow %s', (file) => {
        const text = readFileSync(path.join(repoRoot, '.github/workflows', file), 'utf8');

        it('hashes the root lockfile by its literal path, with no glob', () => {
            expect(hashFilesCalls({ text })).toEqual(["'pnpm-lock.yaml'"]);
        });

        it('fails on the recursive glob (mutation)', () => {
            const mutated = text.replace(
                "hashFiles('pnpm-lock.yaml')",
                "hashFiles('**/pnpm-lock.yaml')"
            );
            expect(mutated).not.toBe(text);
            expect(hashFilesCalls({ text: mutated })).not.toEqual(["'pnpm-lock.yaml'"]);
        });
    });
});
