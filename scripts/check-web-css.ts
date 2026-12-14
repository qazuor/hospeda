/**
 * @file check-web-css.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.3): apps/web vanilla-CSS contracts, out of vitest: the web-only
 * token import, the StatGrid columns, the TextLink font specificity, dialog centring and
 * padding, and click-only vendor stylesheets imported with `?url`.
 *
 * Each rule used to be a vitest file under `apps/web/test` that read source files. The rule
 * modules under `scripts/web-source-contracts/` keep each original header, including what it
 * cannot see. Read a rule's header before trusting its green.
 *
 * What stays in vitest (the `static` project): `driver-css-lazy` (imports `@/lib/load-driver`)
 * and `feedback-lazy-css` (a DOM test). No vitest file asserted "no Tailwind in web", so
 * there was no such rule to port. The inventory is in
 * `.specs/HOS-2799-ci-fast-healthy-test-suite/docs/phase-7-guards-out-of-vitest.md`.
 *
 * A rule that throws is a violation, never a pass. Fixtures:
 * `scripts/__tests__/check-web-css.test.ts`.
 *
 * Exit codes: 0 = clean; 1 = a violation.
 */

import { invokedDirectly } from './lib/invoked-directly.js';
import type { TreeCache, TreeOverrides } from './package-scanners/core.js';
import { CSS_RULES } from './web-source-contracts/rules-css.js';
import {
    mainWebCluster,
    runWebCluster,
    type WebClusterRun,
    type WebContractRule
} from './web-source-contracts/runner.js';

/** Every CSS rule, in report order. */
export const WEB_CSS_RULES: readonly WebContractRule[] = [...CSS_RULES];

/**
 * Runs the CSS rules.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.overrides - Overlay of replaced (string) or removed (`null`) files
 * @param args.rules - The rules to run; defaults to {@link WEB_CSS_RULES}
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
        title: 'apps/web CSS (HOS-2808 T-7.3)',
        rules: args.rules ?? WEB_CSS_RULES,
        root: args.root,
        overrides: args.overrides,
        cache: args.cache
    });
}

if (invokedDirectly(import.meta.url)) mainWebCluster(() => run());
