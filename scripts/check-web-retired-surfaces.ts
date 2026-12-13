/**
 * @file check-web-retired-surfaces.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.3): retired apps/web surfaces stay retired, out
 * of vitest. Retired account primitives, the legacy listing media section and mobile menu
 * triggers stay deleted and unimported; nothing links to a superseded publish URL, a removed
 * old-billing page or a retired pricing URL.
 *
 * Each rule used to be a vitest file under `apps/web/test/static-guards` that read source
 * files. The rule modules under `scripts/web-source-contracts/` keep each original header,
 * including what it cannot see. Read a rule's header before trusting its green.
 *
 * What stays in vitest (the `static` project), because it imports runtime values:
 * `old-billing-client-removed`, `catalog-retired-slugs`, `partners-directory-removed` and
 * `no-legacy-trade-category-i18n`. The inventory is in
 * `.specs/HOS-2799-ci-fast-healthy-test-suite/docs/phase-7-guards-out-of-vitest.md`.
 *
 * A rule that throws is a violation, never a pass. Fixtures:
 * `scripts/__tests__/check-web-retired-surfaces.test.ts`.
 *
 * Exit codes: 0 = clean; 1 = a violation.
 */

import { invokedDirectly } from './lib/invoked-directly.js';
import type { TreeCache, TreeOverrides } from './package-scanners/core.js';
import { RETIRED_FILE_RULES } from './web-source-contracts/rules-retired-files.js';
import { RETIRED_URL_RULES } from './web-source-contracts/rules-retired-urls.js';
import {
    mainWebCluster,
    runWebCluster,
    type WebClusterRun,
    type WebContractRule
} from './web-source-contracts/runner.js';

/** Every retired-surface rule, in report order. */
export const WEB_RETIRED_SURFACE_RULES: readonly WebContractRule[] = [
    ...RETIRED_FILE_RULES,
    ...RETIRED_URL_RULES
];

/**
 * Runs the retired-surface rules.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.overrides - Overlay of replaced (string) or removed (`null`) files
 * @param args.rules - The rules to run; defaults to {@link WEB_RETIRED_SURFACE_RULES}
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
        title: 'apps/web retired surfaces (HOS-2808 T-7.3)',
        rules: args.rules ?? WEB_RETIRED_SURFACE_RULES,
        root: args.root,
        overrides: args.overrides,
        cache: args.cache
    });
}

if (invokedDirectly(import.meta.url)) mainWebCluster(() => run());
