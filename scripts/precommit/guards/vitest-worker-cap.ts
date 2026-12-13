/**
 * @file vitest-worker-cap.ts
 * @description Staged-scoped form of `check-vitest-worker-cap` (HOS-2801 T-0.3,
 * HOS-2803 T-2.9) for the pre-commit runner (HOS-2808, HOS-2799 T-7.1). The predicates
 * and scope constants are imported from the CI guard.
 *
 * ## What it cannot see
 *
 * - The floor on the number of configs and stale `RETRY_ALLOWLIST` entries: both are
 *   repo-wide, CI only.
 * - Files that are not staged.
 */

import {
    CONFIG_FILE,
    checkConfigSource,
    checkRetrySource,
    ROOT_RETRY_CONFIGS,
    SCAN_ROOTS,
    TEST_FILE
} from '../../check-vitest-worker-cap.js';
import type { GuardEntry, GuardResult } from '../types.js';

/** True for a root config that only predicate (c) reads. */
function isRootRetryConfig({ path }: { readonly path: string }): boolean {
    return (ROOT_RETRY_CONFIGS as readonly string[]).includes(path);
}

/** True for a config that predicates (a), (b) and (c) read. */
function isRootedConfig({ path }: { readonly path: string }): boolean {
    return (
        SCAN_ROOTS.some((root) => path.startsWith(root)) &&
        CONFIG_FILE.test(path) &&
        !TEST_FILE.test(path)
    );
}

/**
 * True when the CI guard reads this path under any predicate.
 *
 * @param input.path - Repo-relative path
 */
export function isWorkerCapScope({ path }: { readonly path: string }): boolean {
    return isRootedConfig({ path }) || isRootRetryConfig({ path });
}

/** The registry entry. */
export const vitestWorkerCapGuard: GuardEntry = {
    id: 'vitest-worker-cap',
    globs: [
        '{apps,packages,scripts,infra}/**/vitest*.config*.{ts,mts,cts,js,mjs,cjs}',
        ...ROOT_RETRY_CONFIGS
    ],
    budgetMs: 500,
    run: async ({ files }): Promise<GuardResult> => {
        const messages: string[] = [];
        for (const file of files) {
            if (file.content === null) continue;
            const isRoot = isRootRetryConfig({ path: file.path });
            const inRoots = isRootedConfig({ path: file.path });
            const violations = [
                ...(inRoots ? checkConfigSource({ file: file.path, source: file.content }) : []),
                ...(inRoots || isRoot
                    ? checkRetrySource({ file: file.path, source: file.content })
                    : [])
            ];
            for (const v of violations) messages.push(`${v.file} (${v.predicate}): ${v.detail}`);
        }
        return { ok: messages.length === 0, messages };
    }
};
