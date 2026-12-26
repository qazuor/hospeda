/**
 * @file check-package-scanners.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.4): the `packages/*` static scanners and the
 * seed fixture checks, out of vitest. Each rule used to be its own vitest file under
 * `packages/<name>/test` (or `src/__tests__`) that read source or data files and asserted
 * a rule, with no mocks and no product code executed. As vitest files they paid their
 * package's per-file setup for a text scan. They now run here, one named rule each, in
 * one process.
 *
 * ## What a rule is
 *
 * An entry of {@link PACKAGE_SCANNER_RULES}: an `id`, the `origin` vitest file it replaces,
 * and a `check` that returns one message per violation. The rule modules under
 * `scripts/package-scanners/` keep each original file's header, including what it cannot
 * see. Read a rule's header before trusting its green: most of them are text predicates.
 *
 * ## What it cannot see, as a whole
 *
 * - Anything a rule's own header lists as a blind spot.
 * - Behaviour: these rules read text and JSON. Code that names the right symbol and does
 *   the wrong thing passes.
 * - Scanners that import runtime values, need TypeScript AST semantics or execute product
 *   code: they stay in vitest (HOS-2808 T-7.6). The inventory is in
 *   `.specs/HOS-2799-ci-fast-healthy-test-suite/docs/phase-7-guards-out-of-vitest.md`.
 *
 * A rule that throws (a moved file it reads, a directory that is gone, unparsable JSON) is
 * reported as a violation of that rule, so a rename fails closed instead of skipping it.
 *
 * `run({ root, overrides, rules })` takes any tree and an overlay of replaced files;
 * `scripts/__tests__/check-package-scanners.test.ts` runs the real tree and the absent and
 * emptied directories; `check-package-scanners.mutations.test.ts` gives every rule one
 * failing fixture.
 *
 * Exit codes: 0 = clean; 1 = a violation.
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { invokedDirectly } from './lib/invoked-directly.js';
import {
    createSourceTree,
    type ScannerRule,
    type TreeCache,
    type TreeOverrides
} from './package-scanners/core.js';
import { BILLING_RULES } from './package-scanners/rules-billing.js';
import { BOUNDARY_RULES } from './package-scanners/rules-boundaries.js';
import { DB_RULES } from './package-scanners/rules-db.js';
import { FEEDBACK_RULES } from './package-scanners/rules-feedback.js';
import { I18N_RULES } from './package-scanners/rules-i18n.js';
import { VENUE_FUNNEL_RULES } from './package-scanners/rules-i18n-venue.js';
import { PAGE_SIZE_WITHIN_CAP } from './package-scanners/rules-page-size.js';
import { REPO_SCAN_RULES } from './package-scanners/rules-repo-scan.js';
import { SCHEMAS_RULES } from './package-scanners/rules-schemas.js';
import { SEED_CATALOG_RULES } from './package-scanners/rules-seed-catalog.js';
import { SEED_FIXTURE_RULES } from './package-scanners/rules-seed-fixtures.js';
import { SERVICE_CORE_RULES } from './package-scanners/rules-service-core.js';
import { SERVICE_CORE_SITE_RULES } from './package-scanners/rules-service-core-sites.js';

/** Every package scanner rule, in report order. */
export const PACKAGE_SCANNER_RULES: readonly ScannerRule[] = [
    ...REPO_SCAN_RULES,
    ...BILLING_RULES,
    ...SERVICE_CORE_RULES,
    ...SERVICE_CORE_SITE_RULES,
    ...DB_RULES,
    PAGE_SIZE_WITHIN_CAP,
    ...SCHEMAS_RULES,
    ...BOUNDARY_RULES,
    ...I18N_RULES,
    ...VENUE_FUNNEL_RULES,
    ...SEED_FIXTURE_RULES,
    ...SEED_CATALOG_RULES,
    ...FEEDBACK_RULES
];

/** The outcome of one rule. */
export interface RuleResult {
    readonly id: string;
    readonly origin: string;
    readonly violations: readonly string[];
}

/**
 * Runs the rules over a tree.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.overrides - Overlay of replaced (string) or removed (`null`) files
 * @param args.rules - The rules to run; defaults to {@link PACKAGE_SCANNER_RULES}
 * @param args.cache - Reads shared between runs over the same root (tests)
 * @returns The exit code, the printable report and one result per rule
 */
export function run(
    args: {
        readonly root?: string;
        readonly overrides?: TreeOverrides;
        readonly rules?: readonly ScannerRule[];
        readonly cache?: TreeCache;
    } = {}
): { readonly exitCode: 0 | 1; readonly output: string; readonly results: readonly RuleResult[] } {
    const root = args.root ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
    const rules = args.rules ?? PACKAGE_SCANNER_RULES;
    const tree = createSourceTree({ root, overrides: args.overrides, cache: args.cache });
    const results = rules.map((rule): RuleResult => {
        let violations: readonly string[];
        try {
            violations = rule.check({ tree });
        } catch (error) {
            violations = [
                `the rule threw: ${error instanceof Error ? error.message : String(error)}`
            ];
        }
        return { id: rule.id, origin: rule.origin, violations };
    });
    const failing = results.filter((result) => result.violations.length > 0);
    const lines = ['=== package scanners (HOS-2808 T-7.4) ==='];
    for (const result of failing) {
        lines.push('', `FAIL ${result.id} (was ${result.origin})`);
        for (const violation of result.violations) lines.push(`  ${violation}`);
    }
    if (failing.length > 0) {
        lines.push('', `${failing.length} of ${results.length} rule(s) failed.`);
        return { exitCode: 1, output: lines.join('\n'), results };
    }
    lines.push(`OK: ${results.length} rule(s) passed.`);
    return { exitCode: 0, output: lines.join('\n'), results };
}

if (invokedDirectly(import.meta.url)) {
    const started = performance.now();
    const { exitCode, output } = run();
    const seconds = ((performance.now() - started) / 1000).toFixed(2);
    (exitCode === 0 ? console.log : console.error)(`${output}\n(${seconds} s)`);
    process.exit(exitCode);
}
