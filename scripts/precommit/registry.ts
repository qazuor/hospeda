/**
 * @file registry.ts
 * @description The guards the pre-commit runner may run (HOS-2808, HOS-2799 T-7.1).
 *
 * An entry qualifies under spec section 6.4: its scope is computable from the staged
 * paths, it takes < 2 s, it is deterministic (no network, database, build output or
 * clock) and its message names the file and the fix. Every entry here is a staged-scoped
 * form of a CI guard that keeps running repo-wide in a Guards job: pre-commit is a fast
 * subset, never the gate.
 *
 * Not registered (spec section 6.4 "CI-only"): guards that need a diff base, a build or
 * the whole tree. `check-one-test-location` (F6, HOS-2864) is not registered: a staged
 * test file is a violation only against ANOTHER test of the same module, which can live
 * anywhere in `apps/{admin,web}/{src,test}`, so the check needs the whole tree.
 */

import {
    countPermissiveAsserts,
    BASELINE_PATH as PERMISSIVE_BASELINE,
    SCANNED_FILE as PERMISSIVE_FILE,
    SCAN_ROOT as PERMISSIVE_ROOT,
    SKIPPED_DIRS as PERMISSIVE_SKIPPED
} from '../check-permissive-status-asserts.js';
import {
    countMissingDelay,
    isScannedFile as isUserEventFile,
    BASELINE_PATH as USER_EVENT_BASELINE,
    SCAN_ROOTS as USER_EVENT_ROOTS,
    SKIPPED_DIRS as USER_EVENT_SKIPPED
} from '../check-user-event-delay.js';
import { isDisabledTestsScope, noDisabledTestsGuard } from './guards/no-disabled-tests.js';
import { createRatchetGuard } from './guards/ratchet.js';
import { isUnsafeIlikeScope, unsafeIlikeGuard } from './guards/unsafe-ilike.js';
import { isWorkerCapScope, vitestWorkerCapGuard } from './guards/vitest-worker-cap.js';
import type { GuardEntry } from './types.js';

/** The ceiling for any entry's `budgetMs` (spec section 6.4). */
export const MAX_BUDGET_MS = 2000;

function hasSkippedDir({
    path,
    skipped
}: {
    readonly path: string;
    readonly skipped: ReadonlySet<string>;
}): boolean {
    return path
        .split('/')
        .slice(0, -1)
        .some((segment) => skipped.has(segment));
}

/** The exact scope of `check-permissive-status-asserts`. */
function isPermissiveScope({ path }: { readonly path: string }): boolean {
    return (
        path.startsWith(`${PERMISSIVE_ROOT}/`) &&
        PERMISSIVE_FILE.test(path) &&
        !hasSkippedDir({ path, skipped: PERMISSIVE_SKIPPED })
    );
}

/** The exact scope of `check-user-event-delay`. */
function isUserEventScope({ path }: { readonly path: string }): boolean {
    return (
        USER_EVENT_ROOTS.some((root) => path.startsWith(`${root}/`)) &&
        isUserEventFile({ path }) &&
        !hasSkippedDir({ path, skipped: USER_EVENT_SKIPPED })
    );
}

const permissiveStatusAssertsGuard = createRatchetGuard({
    spec: {
        id: 'permissive-status-asserts',
        globs: [`${PERMISSIVE_ROOT}/**/*.{ts,tsx}`, PERMISSIVE_BASELINE],
        budgetMs: 500,
        baselinePath: PERMISSIVE_BASELINE,
        inScope: isPermissiveScope,
        count: ({ source }) => countPermissiveAsserts({ source }),
        what: 'permissive status assertion(s)',
        fix: 'Assert the exact status the route returns.',
        updateCommand: 'pnpm check:permissive-status-asserts --update'
    }
});

const userEventDelayGuard = createRatchetGuard({
    spec: {
        id: 'user-event-delay',
        globs: [
            `{${USER_EVENT_ROOTS.join(',')}}/**/*.test.{ts,tsx}`,
            `{${USER_EVENT_ROOTS.join(',')}}/**/{test,__tests__}/**/*.{ts,tsx}`,
            USER_EVENT_BASELINE
        ],
        budgetMs: 500,
        baselinePath: USER_EVENT_BASELINE,
        inScope: isUserEventScope,
        count: ({ source }) => countMissingDelay({ source }),
        what: 'userEvent.setup() call(s) without delay',
        fix: 'Use userEvent.setup({ delay: null }).',
        updateCommand: 'pnpm check:user-event-delay --update'
    }
});

/** Every registered pre-commit guard, in run order. */
export const GUARDS: readonly GuardEntry[] = [
    unsafeIlikeGuard,
    noDisabledTestsGuard,
    vitestWorkerCapGuard,
    permissiveStatusAssertsGuard,
    userEventDelayGuard
];

/**
 * Per guard id, the exact file scope of its CI guard (built from the CI guard's own
 * exported constants). The parity test requires every tracked path in a scope to match
 * that guard's registry globs, so a hand-written glob cannot drift from CI.
 */
export const CI_SCOPES: Readonly<Record<string, (input: { readonly path: string }) => boolean>> = {
    'unsafe-ilike': isUnsafeIlikeScope,
    'no-disabled-tests': isDisabledTestsScope,
    'vitest-worker-cap': isWorkerCapScope,
    'permissive-status-asserts': isPermissiveScope,
    'user-event-delay': isUserEventScope
};
