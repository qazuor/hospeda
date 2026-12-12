/**
 * @fileoverview Executes the `Aggregate result` step of `ci-pass` in
 * `.github/workflows/ci.yml` with fake job results and gate flags (HOS-2799 T-9.1,
 * AC-F9-3).
 *
 * A job gated by the `changes` job may be `skipped` only when its `run_*` flag is exactly
 * `false`. Skipped for any other reason, such as a failed build or a missing flag, it
 * fails CI Pass. `coverage-check` keeps its standing exception (skipped is accepted).
 * Every other job must succeed.
 */
import { describe, expect, it } from 'vitest';
import { findStep, loadCiWorkflow, runStepScript } from './helpers/ci-step-script';

const workflow = loadCiWorkflow();
const aggregate = findStep({ workflow, job: 'ci-pass', step: 'Aggregate result' });

/** Flags of a docs-only PR: every gated job was allowed to skip. */
const ALL_MAY_SKIP = { RUN_UNIT: 'false', RUN_INTEGRATION: 'false', RUN_CSP: 'false' } as const;
/** Flags of a full run. */
const ALL_MUST_RUN = { RUN_UNIT: 'true', RUN_INTEGRATION: 'true', RUN_CSP: 'true' } as const;

/** Exit status of the real aggregation script. */
function verdict({
    results = {},
    env = {}
}: {
    readonly results?: Readonly<Record<string, string>>;
    readonly env?: Readonly<Record<string, string>>;
}): number {
    return runStepScript({ script: aggregate.run, results, env }).status;
}

const GATED = [
    ['test-unit', 'RUN_UNIT'],
    ['test-integration', 'RUN_INTEGRATION'],
    ['csp-headers', 'RUN_CSP']
] as const;

const UNGATED = [
    'changes',
    'lint',
    'dependency-audit',
    'sast',
    'guards-1',
    'guards-2',
    'build',
    'typecheck'
] as const;

describe('ci-pass aggregation', () => {
    it('passes when every job succeeded', () => {
        expect(verdict({ env: ALL_MUST_RUN })).toBe(0);
        expect(verdict({})).toBe(0);
    });

    it('passes a docs-only PR: every gated job skipped by the filter, coverage skipped', () => {
        const results = {
            'test-unit': 'skipped',
            'test-integration': 'skipped',
            'csp-headers': 'skipped',
            'coverage-check': 'skipped'
        };
        expect(verdict({ results, env: ALL_MAY_SKIP })).toBe(0);
    });

    describe.each(GATED)('%s (flag %s)', (job, flag) => {
        it('may skip when its flag is exactly "false"', () => {
            expect(verdict({ results: { [job]: 'skipped' }, env: { [flag]: 'false' } })).toBe(0);
        });

        it.each([
            'true',
            '',
            'FALSE',
            'garbage'
        ])('fails when skipped with flag %j (not allowed to skip)', (value) => {
            expect(verdict({ results: { [job]: 'skipped' }, env: { [flag]: value } })).not.toBe(0);
        });

        it('fails when skipped and the flag is missing', () => {
            expect(verdict({ results: { [job]: 'skipped' } })).not.toBe(0);
        });

        it.each(['failure', 'cancelled'])('fails on %s even when allowed to skip', (result) => {
            expect(verdict({ results: { [job]: result }, env: { [flag]: 'false' } })).not.toBe(0);
        });
    });

    describe.each(UNGATED)('%s (never gated)', (job) => {
        it.each(['failure', 'cancelled', 'skipped'])('fails on %s', (result) => {
            expect(verdict({ results: { [job]: result }, env: ALL_MAY_SKIP })).not.toBe(0);
        });
    });

    it('AC-F9-3: a failed build skips the gated jobs, and CI Pass fails', () => {
        const results = {
            build: 'failure',
            typecheck: 'skipped',
            'test-unit': 'skipped',
            'test-integration': 'skipped',
            'csp-headers': 'skipped',
            'coverage-check': 'skipped'
        };
        expect(verdict({ results, env: ALL_MUST_RUN })).not.toBe(0);
    });

    it('AC-F9-3: gated jobs skipped by a failed dependency fail CI Pass even if build is green', () => {
        // The case the flag exists for: the only thing that tells this run apart from a
        // docs-only PR is that the filter said the jobs had to run.
        const results = { 'test-unit': 'skipped', 'test-integration': 'skipped' };
        expect(verdict({ results, env: ALL_MUST_RUN })).not.toBe(0);
    });

    it('a failed changes job fails CI Pass', () => {
        expect(verdict({ results: { changes: 'failure' }, env: ALL_MUST_RUN })).not.toBe(0);
    });

    it('coverage-check keeps its exception: skipped passes, failure fails', () => {
        expect(verdict({ results: { 'coverage-check': 'skipped' } })).toBe(0);
        expect(verdict({ results: { 'coverage-check': 'failure' } })).not.toBe(0);
    });

    it('judges every job it needs', () => {
        const needs = workflow.jobs['ci-pass']?.needs;
        const list = typeof needs === 'string' ? [needs] : (needs ?? []);
        expect([...list].sort()).toEqual(
            [...UNGATED, ...GATED.map(([job]) => job), 'coverage-check'].sort()
        );
    });

    it('always runs', () => {
        expect(workflow.jobs['ci-pass']?.if).toBe('always()');
    });
});
