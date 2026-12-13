/**
 * @file check-api-static-guards.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.2): the `apps/api` static guards, out of
 * vitest. Each rule used to be its own vitest file under `apps/api/test` that read source
 * files and asserted a pattern, with no app, no mocks and no runtime import. As vitest
 * files they paid the api unit shards' per-file setup for a text scan. They now run here,
 * one named rule each, in one process.
 *
 * ## What a rule is
 *
 * An entry of {@link API_STATIC_RULES}: an `id`, the `origin` vitest file it replaces, and a
 * `check` that returns one message per violation. The rule modules under
 * `scripts/api-static-guards/` keep each original file's header, including what it cannot
 * see. Read a rule's header before trusting its green: most of them are text predicates,
 * and say which spellings walk past them.
 *
 * ## What it cannot see, as a whole
 *
 * - Anything a rule's own header lists as a blind spot.
 * - Behaviour: these rules read text. A route that names the right symbol and does the
 *   wrong thing passes.
 * - Guards that import runtime values, need TypeScript AST semantics or resolve installed
 *   packages: they stay in vitest (HOS-2808 T-7.6). The inventory is in
 *   `.specs/HOS-2799-ci-fast-healthy-test-suite/docs/phase-7-guards-out-of-vitest.md`.
 *
 * A rule that throws (a moved file it reads) is reported as a violation of that rule, so
 * a rename fails closed instead of skipping the rule.
 *
 * `run({ root, overrides, rules })` takes any tree and an overlay of replaced files;
 * `scripts/__tests__/check-api-static-guards.test.ts` gives every rule one passing and
 * one failing fixture.
 *
 * Exit codes: 0 = clean; 1 = a violation.
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    type ApiStaticRule,
    createSourceTree,
    type TreeCache,
    type TreeOverrides
} from './api-static-guards/core.js';
import { AI_RULES } from './api-static-guards/rules-ai.js';
import { BILLING_RULES } from './api-static-guards/rules-billing.js';
import { LISTING_RULES } from './api-static-guards/rules-listing.js';
import { LISTING_SHAPE_RULES } from './api-static-guards/rules-listing-shape.js';
import { PARTNER_RULES } from './api-static-guards/rules-partners.js';
import { PUBLIC_RULES } from './api-static-guards/rules-public.js';
import { ROUTE_INVENTORY_RULES } from './api-static-guards/rules-route-inventory.js';
import { WIRING_RULES } from './api-static-guards/rules-wiring.js';
import { WIRING_SCAN_RULES } from './api-static-guards/rules-wiring-scan.js';
import { invokedDirectly } from './lib/invoked-directly.js';

/** Every api static rule, in report order. */
export const API_STATIC_RULES: readonly ApiStaticRule[] = [
    ...WIRING_RULES,
    ...WIRING_SCAN_RULES,
    ...BILLING_RULES,
    ...LISTING_RULES,
    ...LISTING_SHAPE_RULES,
    ...ROUTE_INVENTORY_RULES,
    ...PUBLIC_RULES,
    ...PARTNER_RULES,
    ...AI_RULES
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
 * @param args.rules - The rules to run; defaults to {@link API_STATIC_RULES}
 * @param args.cache - Reads shared between runs over the same root (tests)
 * @returns The exit code, the printable report and one result per rule
 */
export function run(
    args: {
        readonly root?: string;
        readonly overrides?: TreeOverrides;
        readonly rules?: readonly ApiStaticRule[];
        readonly cache?: TreeCache;
    } = {}
): { readonly exitCode: 0 | 1; readonly output: string; readonly results: readonly RuleResult[] } {
    const root = args.root ?? resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
    const rules = args.rules ?? API_STATIC_RULES;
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
    const lines = ['=== api static guards (HOS-2808 T-7.2) ==='];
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
