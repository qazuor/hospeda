/**
 * @file no-disabled-tests.ts
 * @description Staged-scoped form of `check-no-disabled-tests` (HOS-2801 T-0.7) for the
 * pre-commit runner (HOS-2808, HOS-2799 T-7.1). The predicate, the scope constants and
 * the allowlist are imported from the CI guard; nothing is copied.
 *
 * ## What it cannot see
 *
 * - An allowlisted file that now holds FEWER skips than recorded (the shrink verdict):
 *   that compares the whole allowlist with the tree, so it stays CI only.
 * - Files that are not staged.
 */

import {
    ALLOWLIST,
    EXCLUDED_PREFIXES,
    findDisabledTests,
    SCAN_ROOTS,
    SKIPPED_DIRS,
    TEST_FILE
} from '../../check-no-disabled-tests.js';
import type { GuardEntry, GuardResult } from '../types.js';

/**
 * True when the CI guard scans this path.
 *
 * @param input.path - Repo-relative path
 */
export function isDisabledTestsScope({ path }: { readonly path: string }): boolean {
    if (!SCAN_ROOTS.some((root) => path.startsWith(`${root}/`))) return false;
    if (EXCLUDED_PREFIXES.some((prefix) => path.startsWith(`${prefix}/`))) return false;
    const segments = path.split('/');
    if (segments.slice(0, -1).some((segment) => SKIPPED_DIRS.has(segment))) return false;
    return TEST_FILE.test(segments[segments.length - 1] ?? '');
}

/** The registry entry. */
export const noDisabledTestsGuard: GuardEntry = {
    id: 'no-disabled-tests',
    globs: [
        '{apps,packages}/**/*.{test,spec}.{ts,tsx}',
        'scripts/__tests__/**/*.{test,spec}.{ts,tsx}'
    ],
    budgetMs: 500,
    run: async ({ files }): Promise<GuardResult> => {
        const messages: string[] = [];
        for (const file of files) {
            if (file.content === null || !isDisabledTestsScope({ path: file.path })) continue;
            const entry = Object.hasOwn(ALLOWLIST, file.path) ? ALLOWLIST[file.path] : undefined;
            let skips = 0;
            for (const v of findDisabledTests({ file: file.path, source: file.content })) {
                if (v.kind === 'skip' && entry) {
                    skips += 1;
                    if (skips <= entry.skips) continue;
                }
                messages.push(`${v.file}:${v.line} (.${v.kind}) ${v.snippet}`);
            }
        }
        if (messages.length === 0) return { ok: true, messages: [] };
        return {
            ok: false,
            messages: [
                ...messages,
                'Remove them: .only() isolates a suite and a hard .skip() hides one. Use it.skipIf(condition) for a legitimate conditional skip.'
            ]
        };
    }
};
