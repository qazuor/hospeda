/**
 * @fileoverview Pins the path filter that lets the Guards job skip its own test suites
 * (HOS-2799 T-7.7, AC-F7-5).
 *
 * `Guards (2/2)` ends with three suites: `pnpm test:scripts` (scripts/__tests__) and the
 * bun suites of scripts/server-tools and scripts/client-tools. On a pull request to a base
 * other than main they run only when `run_scripts_tests` is not exactly `false`. That
 * flag comes from the `scripts_tests` filter in `scripts/ci/paths-filters.yml`. A filter
 * that misses an input skips a suite that should have run, so this file fails when:
 *
 * 1. the filter is gone, stops covering `scripts/**` or another input the suites always
 *    read, gains an exclusion, or starts matching a web-only change (AC-F7-5);
 * 2. a test reads a repo file by fixed path that the filter does not match and that is
 *    not an accepted gap below (and an accepted gap that the filter now matches, or that
 *    no test reads any more, fails too, so the list cannot rot);
 * 3. the wiring drifts: guards-2 stops needing `changes`, a suite step loses its
 *    condition, the condition stops being fail-closed (`!= 'false'`), or a guard step
 *    (`check:*`) gets gated. A guard must run on every event.
 *
 * Each rule is also run against a mutated input, so a rule that stopped looking turns red
 * here instead of passing for the wrong reason.
 *
 * What the derive step does with the flag (push, PR to main and dispatch always run;
 * an empty or unexpected value runs) is executed in `ci-changes-gates.test.ts`.
 */
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadCiWorkflow } from './helpers/ci-step-script';
import { type FixedPathRead, fixedPathReads } from './helpers/fixed-path-reads';
import { type Filters, loadPathsFilters, matches } from './helpers/paths-filters';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const filters = loadPathsFilters();

/** The filter that drives `run_scripts_tests`. */
const FILTER = 'scripts_tests';

/** The exact `if:` of every gated step. Only an exact 'false' skips. */
const STEP_GATE = "needs.changes.outputs.run_scripts_tests != 'false'";

/** The test sources of the three suites. */
const TEST_DIRS = ['scripts/__tests__', 'scripts/server-tools/test', 'scripts/client-tools/test'];

/** Inputs every suite reads, whatever the scan finds. */
const ALWAYS_READ = [
    'scripts/__tests__/ci-scripts-suites-gate.test.ts',
    'scripts/vitest.config.ts',
    'scripts/server-tools/src/index.ts',
    'scripts/server-tools/bun.lock',
    'scripts/client-tools/test/verify.test.ts',
    'package.json',
    'pnpm-lock.yaml',
    'vitest.shared.config.ts',
    'turbo.json',
    '.github/workflows/ci.yml',
    '.github/actions/setup/action.yml'
] as const;

/** Changes that touch none of the suites' inputs: the filter must stay off (AC-F7-5). */
const NOT_READ = [
    'apps/web/src/pages/index.astro',
    'apps/web/src/components/shared/Button.tsx',
    'apps/web/src/styles/global.css',
    'docs/guides/x.md'
] as const;

/**
 * Fixed-path reads the filter does not match on purpose. Key: the repo-relative target.
 * Every entry must still be read by some test, and still be unmatched.
 */
const ACCEPTED_GAPS: ReadonlyMap<string, string> = new Map([
    ['.hoja/tmp', 'a scratch directory the test creates and writes, not an input'],
    ['.hoja/tmp/g19-', 'the mkdtemp prefix inside that scratch directory'],
    [
        ['node', 'modules/.bin/tsx'].join('_'),
        'the installed tsx binary; its version comes from pnpm-lock.yaml, which is in the filter'
    ],
    ['src/a.ts', 'source TEXT of a check-turbo-test-inputs fixture, never opened'],
    ['src/migrations/0001.sql', 'source TEXT of a check-turbo-test-inputs fixture, never opened'],
    [
        'apps/admin/src/routes',
        'check-admin-paths runs the same rule over the real tree in Guards (2/2), on every PR'
    ],
    [
        'apps/admin/src/config/ia/create-actions.ts',
        'check-admin-paths runs the same rule over the real tree in Guards (2/2), on every PR'
    ]
]);

/** Whether the filter turns on for a target (a directory counts by any file inside it). */
function covered({ set, target }: { readonly set: Filters; readonly target: string }): boolean {
    const patterns = set[FILTER] ?? [];
    return [target, `${target}/sample.ts`].some((file) => matches({ patterns, file }));
}

/** Targets the filter misses that are not accepted gaps. */
function uncoveredReads({
    set,
    reads
}: {
    readonly set: Filters;
    readonly reads: readonly FixedPathRead[];
}): string[] {
    return reads
        .filter(({ target }) => !ACCEPTED_GAPS.has(target) && !covered({ set, target }))
        .map(({ target, file }) => `${target} (read by ${file})`);
}

/** The same filters with one pattern of `scripts_tests` removed. */
function without(pattern: string): Filters {
    const patterns = filters[FILTER] ?? [];
    expect(patterns, `mutation anchor not found: ${pattern}`).toContain(pattern);
    return { ...filters, [FILTER]: patterns.filter((p) => p !== pattern) };
}

describe('the scripts_tests filter', () => {
    it('exists and lists scripts/** as a plain pattern', () => {
        expect(filters[FILTER]).toContain('scripts/**');
    });

    it('has no exclusion (an exclusion would carve a hole in a suite input)', () => {
        expect((filters[FILTER] ?? []).filter((p) => p.startsWith('!'))).toEqual([]);
    });

    it.each(ALWAYS_READ)('covers %s', (target) => {
        expect(covered({ set: filters, target })).toBe(true);
    });

    it.each(NOT_READ)('stays off for %s (a web-only or docs-only PR skips)', (target) => {
        expect(covered({ set: filters, target })).toBe(false);
    });

    it('mutation: without scripts/** the suites themselves are no longer covered', () => {
        const mutated = without('scripts/**');
        expect(covered({ set: mutated, target: 'scripts/check-x.ts' })).toBe(false);
        expect(covered({ set: mutated, target: 'scripts/__tests__/x.test.ts' })).toBe(false);
    });
});

describe('every repo file a suite test reads by fixed path', () => {
    const reads = fixedPathReads({ repoRoot, testDirs: TEST_DIRS });

    it('is found by the scan (it still sees reads, in all three suites)', () => {
        expect(reads.length).toBeGreaterThan(100);
        const targets = new Set(reads.map((read) => read.target));
        for (const known of [
            '.github/workflows/ci.yml',
            'CLAUDE.md',
            'docs/billing/smoke-checklist.md',
            'packages/payments/src/index.ts',
            'tools/qz/fixtures/generic-project'
        ]) {
            expect(targets.has(known), known).toBe(true);
        }
        const files = new Set(reads.map((read) => read.file.split('/').slice(0, 2).join('/')));
        expect(files).toEqual(
            new Set(['scripts/__tests__', 'scripts/server-tools', 'scripts/client-tools'])
        );
    });

    it('is matched by the filter or is an accepted gap', () => {
        expect(uncoveredReads({ set: filters, reads })).toEqual([]);
    });

    it('every accepted gap is still read and still unmatched (the list cannot rot)', () => {
        const targets = new Set(reads.map((read) => read.target));
        const stale = [...ACCEPTED_GAPS.keys()].filter(
            (target) => !targets.has(target) || covered({ set: filters, target })
        );
        expect(stale).toEqual([]);
    });

    it.each([
        ['.github/**', '.github/workflows/ci.yml'],
        ['packages/**', 'packages/payments/src/index.ts'],
        ['CLAUDE.md', 'CLAUDE.md'],
        ['tools/**', 'tools/qz/fixtures/generic-project']
    ])('mutation: without %s, %s is reported uncovered', (pattern, target) => {
        expect(uncoveredReads({ set: without(pattern), reads }).join('\n')).toContain(target);
    });
});

/** The parts of ci.yml read below. */
interface LooseStep {
    readonly name?: string;
    readonly if?: string;
    readonly uses?: string;
    readonly run?: string;
    readonly 'working-directory'?: string;
}
interface LooseJob {
    readonly if?: string;
    readonly needs?: string | readonly string[];
    readonly outputs?: Readonly<Record<string, string>>;
    readonly steps?: readonly LooseStep[];
}

/** The suite steps: the vitest run, the bun setup, and every bun install/test. */
function isSuiteStep(step: LooseStep): boolean {
    return (
        /\bpnpm test:scripts\b/.test(step.run ?? '') ||
        (step.uses ?? '').startsWith('oven-sh/setup-bun@') ||
        /^bun (?:install|test)\b/.test(step.run ?? '')
    );
}

/** Wiring violations of the gate, for the real workflow or a mutated one. */
function wiringViolations(jobs: Readonly<Record<string, LooseJob>>): string[] {
    const violations: string[] = [];
    const guards2 = jobs['guards-2'];
    const needs = typeof guards2?.needs === 'string' ? [guards2.needs] : (guards2?.needs ?? []);
    if (!needs.includes('changes')) violations.push('guards-2 does not need changes');
    if (jobs.changes?.outputs?.run_scripts_tests === undefined) {
        violations.push('changes does not expose run_scripts_tests');
    }
    const suite = (guards2?.steps ?? []).filter(isSuiteStep);
    if (suite.length !== 6)
        violations.push(`expected 6 suite steps in guards-2, found ${suite.length}`);
    for (const step of suite) {
        if (step.if !== STEP_GATE) {
            violations.push(`suite step "${step.name ?? step.uses}" has if: ${step.if}`);
        }
    }
    for (const [id, job] of Object.entries(jobs)) {
        for (const step of job.steps ?? []) {
            const gated = (step.if ?? '').includes('run_scripts_tests');
            if (gated && !(id === 'guards-2' && isSuiteStep(step))) {
                violations.push(`${id}: "${step.name ?? step.run}" reads run_scripts_tests`);
            }
        }
    }
    return violations;
}

describe('ci.yml wiring of the gate', () => {
    const jobs = loadCiWorkflow().jobs as unknown as Readonly<Record<string, LooseJob>>;

    it('is sound on the real workflow', () => {
        expect(wiringViolations(jobs)).toEqual([]);
    });

    it('the gated suites are the vitest run and both bun suites', () => {
        const suite = (jobs['guards-2']?.steps ?? []).filter(isSuiteStep);
        expect(suite.map((step) => step['working-directory'] ?? '.')).toEqual([
            '.',
            '.',
            'scripts/server-tools',
            'scripts/server-tools',
            'scripts/client-tools',
            'scripts/client-tools'
        ]);
    });

    const guards2 = jobs['guards-2'] as LooseJob;
    const steps = guards2.steps ?? [];
    const firstSuite = steps.findIndex(isSuiteStep);
    const withStep = (index: number, patch: Partial<LooseStep>) => ({
        ...jobs,
        'guards-2': {
            ...guards2,
            steps: steps.map((step, i) => (i === index ? { ...step, ...patch } : step))
        }
    });
    const guardIndex = steps.findIndex((step) => /^pnpm check:/.test(step.run ?? ''));

    it.each([
        ['guards-2 without needs', { ...jobs, 'guards-2': { ...guards2, needs: undefined } }],
        ['a suite step without its if', withStep(firstSuite, { if: undefined })],
        [
            'a fail-open condition (== true skips on an empty flag)',
            withStep(firstSuite, { if: "needs.changes.outputs.run_scripts_tests == 'true'" })
        ],
        ['a guard step gated by the flag', withStep(guardIndex, { if: STEP_GATE })]
    ])('mutation: %s is reported', (_label, mutated) => {
        expect(firstSuite).toBeGreaterThan(-1);
        expect(guardIndex).toBeGreaterThan(-1);
        expect(wiringViolations(mutated as Readonly<Record<string, LooseJob>>)).not.toEqual([]);
    });
});
