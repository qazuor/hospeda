/**
 * @fileoverview Executes the `Derive gate outputs` step of the `changes` job in
 * `.github/workflows/ci.yml` (HOS-2799 T-9.1) with fake filter results.
 *
 * Pinned:
 *
 * - a run that is not filtered (push, PR to main, dispatch) is a full run: `all=true`,
 *   every filter and every `run_*` true, `docs_only=false` (AC-F9-2);
 * - a docs-only PR skips unit, integration and CSP (AC-F9-1);
 * - a web-only PR keeps unit and CSP and skips integration (AC-F9-1), and skips the script
 *   and bun suites of the Guards job (AC-F7-5);
 * - fail-closed: a missing count, an empty file list, a list shorter than the PR reports
 *   (API truncation) and a filter value other than exactly `false` all mean "run";
 * - the gated jobs read the `run_*` outputs, and nothing else, in their `if:`. The steps
 *   gated by `run_scripts_tests` are pinned in `ci-scripts-suites-gate.test.ts`.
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
    F_WORKFLOWS: 'false',
    F_SCRIPTS_TESTS: 'false',
    F_MOBILE: 'false',
    F_E2E: 'false',
    F_OUTSIDE_APPS: 'true'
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
    'workflows',
    'scripts_tests'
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
        expect(out.run_scripts_tests).toBe('true');
    });

    it('a docs-only PR skips unit, integration and CSP', () => {
        const out = deriveWith({ ...NOTHING, DOCS_COUNT: '2' });
        expect(out).toMatchObject({
            all: 'false',
            code: 'false',
            docs_only: 'true',
            run_unit: 'false',
            run_integration: 'false',
            run_csp: 'false',
            run_scripts_tests: 'false'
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
            run_csp: 'true',
            run_scripts_tests: 'false'
        });
    });

    it.each([
        ['F_API', 'run_integration'],
        ['F_PACKAGES', 'run_integration'],
        ['F_DB_MIGRATIONS', 'run_integration'],
        ['F_WORKFLOWS', 'run_integration'],
        ['F_WEB', 'run_csp'],
        ['F_WORKFLOWS', 'run_csp'],
        ['F_SCRIPTS_TESTS', 'run_scripts_tests']
    ])('%s=true turns %s on', (filter, gate) => {
        expect(deriveWith({ ...NOTHING, [filter]: 'true' })[gate]).toBe('true');
    });

    it.each([
        ['F_ADMIN', 'run_integration'],
        ['F_SCRIPTS', 'run_integration'],
        ['F_ADMIN', 'run_csp'],
        ['F_API', 'run_csp'],
        // run_scripts_tests reads its own filter only: dorny sets it for these paths.
        ['F_WEB', 'run_scripts_tests'],
        ['F_SCRIPTS', 'run_scripts_tests'],
        ['F_WORKFLOWS', 'run_scripts_tests']
    ])('%s=true alone leaves %s off', (filter, gate) => {
        expect(deriveWith({ ...NOTHING, [filter]: 'true' })[gate]).toBe('false');
    });

    describe('fail-closed: any doubt is a full run', () => {
        it.each([
            ['ANY_COUNT missing', { ANY_COUNT: '' }],
            ['DOCS_COUNT not a number', { DOCS_COUNT: 'x' }],
            ['PR_CHANGED_FILES missing', { PR_CHANGED_FILES: '' }],
            ['the filter saw no file', { ANY_COUNT: '0', DOCS_COUNT: '0', PR_CHANGED_FILES: '0' }],
            ['the API list is truncated', { ANY_COUNT: '3000', PR_CHANGED_FILES: '3500' }],
            [
                'the PR is at the 3000-file API cap (renames doubled hide truncation)',
                { ANY_COUNT: '3200', DOCS_COUNT: '3200', PR_CHANGED_FILES: '3000' }
            ],
            [
                'the dorny step failed (continue-on-error): every output empty',
                {
                    ANY_COUNT: '',
                    DOCS_COUNT: '',
                    F_API: '',
                    F_WEB: '',
                    F_ADMIN: '',
                    F_PACKAGES: '',
                    F_DB_MIGRATIONS: '',
                    F_SCRIPTS: '',
                    F_WORKFLOWS: '',
                    F_SCRIPTS_TESTS: ''
                }
            ]
        ])('%s', (_label, override) => {
            const out = deriveWith({ ...NOTHING, ...override });
            expect(out.all).toBe('true');
            expect([out.run_unit, out.run_integration, out.run_csp]).toEqual([
                'true',
                'true',
                'true'
            ]);
            expect(out.run_scripts_tests).toBe('true');
            expect(out.docs_only).toBe('false');
        });

        it('2999 changed files is still filtered (the cap check is not off by one)', () => {
            const out = deriveWith({
                ...NOTHING,
                ANY_COUNT: '2999',
                DOCS_COUNT: '2999',
                PR_CHANGED_FILES: '2999'
            });
            expect(out.all).toBe('false');
            expect(out.docs_only).toBe('true');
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

        it.each([
            '',
            'TRUE',
            'unknown'
        ])('a scripts_tests value of %j runs the script and bun suites', (value) => {
            expect(deriveWith({ ...NOTHING, F_SCRIPTS_TESTS: value }).run_scripts_tests).toBe(
                'true'
            );
        });
    });
});

describe('changes job: unit_filter (HOS-2883)', () => {
    /** A PR whose files are all inside the apps. */
    const APPS_ONLY = { ...NOTHING, F_OUTSIDE_APPS: 'false' };

    it.each([
        ['a web-only PR', { F_WEB: 'true' }, '--filter=hospeda-web'],
        [
            'an api + web PR',
            { F_API: 'true', F_WEB: 'true' },
            '--filter=hospeda-api --filter=hospeda-web'
        ],
        ['an admin-only PR', { F_ADMIN: 'true' }, '--filter=admin'],
        [
            'a mobile + e2e PR',
            { F_MOBILE: 'true', F_E2E: 'true' },
            '--filter=mobile --filter=hospeda-e2e'
        ]
    ])('%s narrows to the changed apps', (_label, env, filter) => {
        expect(deriveWith({ ...APPS_ONLY, ...env }).unit_filter).toBe(filter);
    });

    // A packages/, root lockfile, scripts/ or workflow file all make `outside_apps` true;
    // ci-paths-filters.test.ts pins which paths do.
    it.each([
        ['a file outside the apps changed', { F_OUTSIDE_APPS: 'true' }],
        ['outside_apps is empty', { F_OUTSIDE_APPS: '' }],
        ['one app flag is unreadable', { F_ADMIN: '' }],
        ['no app flag is true', { F_WEB: 'false' }],
        ['the file list is truncated', { ANY_COUNT: '2', PR_CHANGED_FILES: '5' }],
        ['the PR is at the API cap', { ANY_COUNT: '3200', PR_CHANGED_FILES: '3000' }],
        ['a count is missing', { ANY_COUNT: '' }],
        ['the run is not filtered (PR to main, push, dispatch)', { FILTERED: 'false' }]
    ])('runs every workspace when %s', (_label, override) => {
        const out = deriveWith({ ...APPS_ONLY, F_WEB: 'true', ...override });
        expect(out.unit_filter).toBe('');
    });

    it('feeds the no-coverage step only; the coverage path runs everything', () => {
        const steps = (workflow.jobs['test-unit'] as unknown as LooseJob).steps ?? [];
        const filtered = steps.filter((step) => step.env?.UNIT_FILTER !== undefined);
        expect(filtered).toHaveLength(1);
        expect(filtered[0]?.name).toContain('Run tests without coverage');
        expect(filtered[0]?.env?.UNIT_FILTER).toBe(expr('needs.changes.outputs.unit_filter'));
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
        for (const name of [
            'all',
            'code',
            'docs_only',
            'run_unit',
            'run_integration',
            'run_csp',
            'scripts_tests',
            'run_scripts_tests',
            'unit_filter'
        ]) {
            expect(outputs[name], name).toBe(`\${{ steps.derive.outputs.${name} }}`);
        }
    });

    it('Guards, Lint, Typecheck and Build are never gated', () => {
        for (const job of ['guards-1', 'lint', 'typecheck', 'build']) {
            expect(workflow.jobs[job]?.if, job).toBeUndefined();
        }
        // guards-2 needs `changes` for the step flags (T-7.7) and runs whatever it concluded.
        expect(workflow.jobs['guards-2']?.if).toBe(expr('!cancelled()'));
    });
});

/** The parts of ci.yml the scripts above trust, read loosely. */
interface LooseStep {
    readonly id?: string;
    readonly name?: string;
    readonly if?: string;
    readonly uses?: string;
    readonly with?: Readonly<Record<string, unknown>>;
    readonly env?: Readonly<Record<string, unknown>>;
    readonly 'continue-on-error'?: boolean;
}
interface LooseJob {
    readonly env?: Readonly<Record<string, unknown>>;
    readonly steps?: readonly LooseStep[];
}

/** A GitHub expression, `$` + `{{ inner }}`, spelled without a template placeholder. */
const expr = (inner: string): string => ['$', '{{ ', inner, ' }}'].join('');

describe('wiring the executed scripts trust, pinned literally', () => {
    // The derive and aggregate scripts are executed above with env values the test
    // chooses. These pins make sure ci.yml feeds them the right values: a wrong mapping
    // (DOCS_COUNT from any_count, FILTERED with `== 'main'`, swapped RUN_* flags) or
    // dorny falling back to the `some` quantifier (where `!CLAUDE.md` matches every
    // other file, so docs matches everything and the unit shards are skipped) would
    // otherwise stay green.
    const jobs = workflow.jobs as unknown as Readonly<Record<string, LooseJob>>;
    const changes = jobs.changes;
    const stepOf = (job: LooseJob | undefined, key: string) =>
        job?.steps?.find((step) => step.id === key || step.name === key);

    it('the changes job filters only PRs to a base other than main', () => {
        expect(changes?.env).toEqual({
            FILTERED: expr("github.event_name == 'pull_request' && github.base_ref != 'main'")
        });
    });

    it('the filter step: pinned action, its whole `with`, its condition', () => {
        const step = stepOf(changes, 'filter');
        expect({
            if: step?.if,
            uses: step?.uses,
            with: step?.with,
            continueOnError: step?.['continue-on-error']
        }).toEqual({
            if: "env.FILTERED == 'true'",
            uses: 'dorny/paths-filter@ceb8a2b8f2d89434be7ff52d3de7ec3738c5cc9d',
            with: {
                filters: 'scripts/ci/paths-filters.yml',
                'predicate-quantifier': 'some-with-excludes'
            },
            continueOnError: true
        });
    });

    it('the checkout feeds the filters file to the filter step', () => {
        const checkout = changes?.steps?.[0];
        expect(checkout).toEqual({
            uses: 'actions/checkout@v7',
            if: "env.FILTERED == 'true'",
            with: {
                'sparse-checkout': 'scripts/ci/paths-filters.yml',
                'sparse-checkout-cone-mode': false
            }
        });
    });

    it('the derive step reads each value from the right source', () => {
        expect(stepOf(changes, 'derive')?.env).toEqual({
            PR_CHANGED_FILES: expr('github.event.pull_request.changed_files'),
            ANY_COUNT: expr('steps.filter.outputs.any_count'),
            DOCS_COUNT: expr('steps.filter.outputs.docs_count'),
            F_API: expr('steps.filter.outputs.api'),
            F_WEB: expr('steps.filter.outputs.web'),
            F_ADMIN: expr('steps.filter.outputs.admin'),
            F_PACKAGES: expr('steps.filter.outputs.packages'),
            F_DB_MIGRATIONS: expr('steps.filter.outputs.db_migrations'),
            F_SCRIPTS: expr('steps.filter.outputs.scripts'),
            F_WORKFLOWS: expr('steps.filter.outputs.workflows'),
            F_SCRIPTS_TESTS: expr('steps.filter.outputs.scripts_tests'),
            F_MOBILE: expr('steps.filter.outputs.mobile'),
            F_E2E: expr('steps.filter.outputs.e2e'),
            F_OUTSIDE_APPS: expr('steps.filter.outputs.outside_apps')
        });
    });

    it("ci-pass's aggregate step reads each RUN_* flag from its own output", () => {
        expect(stepOf(jobs['ci-pass'], 'Aggregate result')?.env).toEqual({
            RUN_UNIT: expr('needs.changes.outputs.run_unit'),
            RUN_INTEGRATION: expr('needs.changes.outputs.run_integration'),
            RUN_CSP: expr('needs.changes.outputs.run_csp')
        });
    });
});
