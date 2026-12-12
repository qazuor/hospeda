/**
 * @fileoverview Executes the `Derive gate outputs` step of the `changes` job in
 * `.github/workflows/ci.yml` (HOS-2799 T-9.1) with fake filter results.
 *
 * Pinned:
 *
 * - a run that is not filtered (push, PR to main, dispatch) is a full run: `all=true`,
 *   every filter and every `run_*` true, `docs_only=false` (AC-F9-2);
 * - a docs-only PR skips unit, integration and CSP (AC-F9-1);
 * - a web-only PR keeps unit and CSP and skips integration (AC-F9-1);
 * - fail-closed: a missing count, an empty file list, a list shorter than the PR reports
 *   (API truncation) and a filter value other than exactly `false` all mean "run";
 * - the gated jobs read the `run_*` outputs, and nothing else, in their `if:`.
 */
import { describe, expect, it } from 'vitest';
import { findStep, loadCiWorkflow, runStepScript } from './helpers/ci-step-script';

const workflow = loadCiWorkflow();
const derive = findStep({ workflow, job: 'changes', step: 'derive' });

/** Filter values of a filtered PR where nothing matched; override per case. */
const NOTHING: Readonly<Record<string, string>> = {
    FILTERED: 'true',
    PR_CHANGED_FILES: '2',
    ANY_COUNT: '2',
    DOCS_COUNT: '0',
    F_API: 'false',
    F_WEB: 'false',
    F_ADMIN: 'false',
    F_PACKAGES: 'false',
    F_DB_MIGRATIONS: 'false',
    F_SCRIPTS: 'false',
    F_WORKFLOWS: 'false'
};

/** Runs the real derive script and returns its outputs. */
function deriveWith(env: Readonly<Record<string, string>>): Readonly<Record<string, string>> {
    const run = runStepScript({ script: derive.run, env });
    expect(run.status, run.stdout).toBe(0);
    return run.outputs;
}

const FILTER_OUTPUTS = [
    'api',
    'web',
    'admin',
    'packages',
    'db_migrations',
    'scripts',
    'workflows'
] as const;

describe('changes job: derive step', () => {
    it.each([
        ['a push / PR to main / dispatch (FILTERED=false)', { FILTERED: 'false' }],
        ['FILTERED unset', {}]
    ])('%s is a full run', (_label, env) => {
        const out = deriveWith(env);
        expect(out.all).toBe('true');
        expect(out.code).toBe('true');
        expect(out.docs_only).toBe('false');
        for (const name of FILTER_OUTPUTS) expect(out[name], name).toBe('true');
        expect([out.run_unit, out.run_integration, out.run_csp]).toEqual(['true', 'true', 'true']);
    });

    it('a docs-only PR skips unit, integration and CSP', () => {
        const out = deriveWith({ ...NOTHING, DOCS_COUNT: '2' });
        expect(out).toMatchObject({
            all: 'false',
            code: 'false',
            docs_only: 'true',
            run_unit: 'false',
            run_integration: 'false',
            run_csp: 'false'
        });
    });

    it('a web-only PR runs unit and CSP, and skips integration', () => {
        const out = deriveWith({ ...NOTHING, F_WEB: 'true' });
        expect(out).toMatchObject({
            all: 'false',
            code: 'true',
            docs_only: 'false',
            web: 'true',
            api: 'false',
            run_unit: 'true',
            run_integration: 'false',
            run_csp: 'true'
        });
    });

    it.each([
        ['F_API', 'run_integration'],
        ['F_PACKAGES', 'run_integration'],
        ['F_DB_MIGRATIONS', 'run_integration'],
        ['F_WORKFLOWS', 'run_integration'],
        ['F_WEB', 'run_csp'],
        ['F_WORKFLOWS', 'run_csp']
    ])('%s=true turns %s on', (filter, gate) => {
        expect(deriveWith({ ...NOTHING, [filter]: 'true' })[gate]).toBe('true');
    });

    it.each([
        ['F_ADMIN', 'run_integration'],
        ['F_SCRIPTS', 'run_integration'],
        ['F_ADMIN', 'run_csp'],
        ['F_API', 'run_csp']
    ])('%s=true alone leaves %s off', (filter, gate) => {
        expect(deriveWith({ ...NOTHING, [filter]: 'true' })[gate]).toBe('false');
    });

    describe('fail-closed: any doubt is a full run', () => {
        it.each([
            ['ANY_COUNT missing', { ANY_COUNT: '' }],
            ['DOCS_COUNT not a number', { DOCS_COUNT: 'x' }],
            ['PR_CHANGED_FILES missing', { PR_CHANGED_FILES: '' }],
            ['the filter saw no file', { ANY_COUNT: '0', DOCS_COUNT: '0', PR_CHANGED_FILES: '0' }],
            ['the API list is truncated', { ANY_COUNT: '3000', PR_CHANGED_FILES: '3500' }]
        ])('%s', (_label, override) => {
            const out = deriveWith({ ...NOTHING, ...override });
            expect(out.all).toBe('true');
            expect([out.run_unit, out.run_integration, out.run_csp]).toEqual([
                'true',
                'true',
                'true'
            ]);
            expect(out.docs_only).toBe('false');
        });

        it('a rename (dorny lists old and new name) is not mistaken for truncation', () => {
            expect(deriveWith({ ...NOTHING, ANY_COUNT: '3', PR_CHANGED_FILES: '2' }).all).toBe(
                'false'
            );
        });

        it.each(['', 'TRUE', 'unknown'])('a filter value of %j counts as true', (value) => {
            const out = deriveWith({ ...NOTHING, F_API: value });
            expect(out.api).toBe('true');
            expect(out.run_integration).toBe('true');
        });
    });
});

describe('gated jobs read the run_* outputs', () => {
    it.each([
        ['test-unit', 'run_unit'],
        ['test-integration', 'run_integration'],
        ['csp-headers', 'run_csp']
    ])('%s needs changes and runs only when %s is true', (job, output) => {
        const def = workflow.jobs[job];
        const needs = typeof def?.needs === 'string' ? [def.needs] : (def?.needs ?? []);
        expect(needs).toContain('changes');
        expect(def?.if).toBe(`needs.changes.outputs.${output} == 'true'`);
    });

    it('the changes job exposes every run_* output from the derive step', () => {
        const outputs = (
            workflow.jobs.changes as unknown as { outputs: Readonly<Record<string, string>> }
        ).outputs;
        for (const name of ['all', 'code', 'docs_only', 'run_unit', 'run_integration', 'run_csp']) {
            expect(outputs[name], name).toBe(`\${{ steps.derive.outputs.${name} }}`);
        }
    });

    it('Guards, Lint, Typecheck and Build are never gated', () => {
        for (const job of ['guards-1', 'guards-2', 'lint', 'typecheck', 'build']) {
            expect(workflow.jobs[job]?.if, job).toBeUndefined();
        }
    });
});
