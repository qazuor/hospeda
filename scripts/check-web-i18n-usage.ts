/**
 * @file check-web-i18n-usage.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.3): i18n keys apps/web relies on, out of
 * vitest: key presence in every locale (the listing-gone notice, the unplaced pin notice, the
 * event no-access states) and an `authors` namespace that holds only keys the app reads.
 *
 * Each rule used to be a vitest file under `apps/web/test` that read source files. The rule
 * modules under `scripts/web-source-contracts/` keep each original header, including what it
 * cannot see. Read a rule's header before trusting its green.
 *
 * What stays in vitest (the `static` project), because it imports runtime i18n modules:
 * `i18n-client-namespaces`, `i18n-critical-prefixes`, `i18n-namespace-prefix`,
 * `i18n-client-data-coverage`, `billing-limit-key-i18n-coverage` and
 * `no-legacy-trade-category-i18n`. `i18n-plural-shape` (595 lines, a locale-wide plural
 * audit with its own parser) also stays there: porting it is a rewrite, not a move. No
 * node-only vitest file asserted "no hardcoded strings" in apps/web. The inventory is in
 * `.specs/HOS-2799-ci-fast-healthy-test-suite/docs/phase-7-guards-out-of-vitest.md`.
 *
 * A rule that throws is a violation, never a pass. Fixtures:
 * `scripts/__tests__/check-web-i18n-usage.test.ts`.
 *
 * Exit codes: 0 = clean; 1 = a violation.
 */

import { invokedDirectly } from './lib/invoked-directly.js';
import type { TreeCache, TreeOverrides } from './package-scanners/core.js';
import { I18N_RULES } from './web-source-contracts/rules-i18n.js';
import {
    mainWebCluster,
    runWebCluster,
    type WebClusterRun,
    type WebContractRule
} from './web-source-contracts/runner.js';

/** Every i18n-usage rule, in report order. */
export const WEB_I18N_USAGE_RULES: readonly WebContractRule[] = [...I18N_RULES];

/**
 * Runs the i18n-usage rules.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.overrides - Overlay of replaced (string) or removed (`null`) files
 * @param args.rules - The rules to run; defaults to {@link WEB_I18N_USAGE_RULES}
 * @param args.cache - Reads shared between runs (tests)
 * @returns The exit code, the report and one result per rule
 */
export function run(
    args: {
        readonly root?: string;
        readonly overrides?: TreeOverrides;
        readonly rules?: readonly WebContractRule[];
        readonly cache?: TreeCache;
    } = {}
): WebClusterRun {
    return runWebCluster({
        title: 'apps/web i18n usage (HOS-2808 T-7.3)',
        rules: args.rules ?? WEB_I18N_USAGE_RULES,
        root: args.root,
        overrides: args.overrides,
        cache: args.cache
    });
}

if (invokedDirectly(import.meta.url)) mainWebCluster(() => run());
