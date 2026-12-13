/**
 * @file runner.ts
 * @description The shared runner of the `scripts/check-web-*.ts` cluster guards (HOS-2808 /
 * HOS-2799 T-7.3). Each cluster script is a list of rules plus this runner; the rules read
 * the repository through the overlay-able tree of `scripts/package-scanners/core.ts`
 * (T-7.4), so the fixture tests can make a rule fail without touching the real repository.
 *
 * Fail closed, as the T-7.2 and T-7.4 runners: a rule that throws (a moved file it reads, a
 * directory that is gone) is reported as a violation of that rule, never as a pass.
 */

import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    createSourceTree,
    type ScannerRule,
    type TreeCache,
    type TreeOverrides
} from '../package-scanners/core.js';

/** One ported web guard: an id, the vitest file it replaces, and its check. */
export type WebContractRule = ScannerRule;

/** The outcome of one rule. */
export interface WebRuleResult {
    readonly id: string;
    readonly origin: string;
    readonly violations: readonly string[];
}

/** The outcome of one cluster run. */
export interface WebClusterRun {
    readonly exitCode: 0 | 1;
    readonly output: string;
    readonly results: readonly WebRuleResult[];
}

/** The repository root, resolved from this file. */
export const WEB_CONTRACTS_REPO_ROOT = resolve(
    fileURLToPath(new URL('.', import.meta.url)),
    '..',
    '..'
);

/**
 * Runs a cluster's rules over a tree.
 *
 * @param args.title - The report header (the cluster name)
 * @param args.rules - The rules to run
 * @param args.root - Repository root; defaults to this repo
 * @param args.overrides - Overlay of replaced (string) or removed (`null`) files
 * @param args.cache - Reads shared between runs over the same root (tests)
 * @returns The exit code, the printable report and one result per rule
 */
export function runWebCluster(args: {
    readonly title: string;
    readonly rules: readonly WebContractRule[];
    readonly root?: string;
    readonly overrides?: TreeOverrides;
    readonly cache?: TreeCache;
}): WebClusterRun {
    const tree = createSourceTree({
        root: args.root ?? WEB_CONTRACTS_REPO_ROOT,
        overrides: args.overrides,
        cache: args.cache
    });
    const results = args.rules.map((rule): WebRuleResult => {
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
    const lines = [`=== ${args.title} ===`];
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

/**
 * The CLI body shared by every cluster script: runs, prints, exits.
 *
 * @param run - The cluster's `run()`
 */
export function mainWebCluster(run: () => WebClusterRun): never {
    const started = performance.now();
    const { exitCode, output } = run();
    const seconds = ((performance.now() - started) / 1000).toFixed(2);
    (exitCode === 0 ? console.log : console.error)(`${output}\n(${seconds} s)`);
    process.exit(exitCode);
}

/** Every `.astro` file under `dir` (recursive), sorted. Throws when `dir` is absent. */
export function astroFilesUnder(args: {
    readonly tree: Parameters<WebContractRule['check']>[0]['tree'];
    readonly dir: string;
}): readonly string[] {
    return args.tree.walk({ dir: args.dir }).filter((path) => path.endsWith('.astro'));
}
