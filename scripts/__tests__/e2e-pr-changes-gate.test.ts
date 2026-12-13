/**
 * @fileoverview The docs-only gate of `.github/workflows/e2e-pr.yml` (HOS-2799 T-9.6).
 *
 * Pinned:
 *
 * - the `changes` job is ci.yml's, structurally identical (same filters file, same pinned
 *   dorny, same fail-closed derive script), so the two gates cannot drift apart;
 * - `E2E P0 Suite` keeps its name, needs `changes`, and runs unless `docs_only` is
 *   exactly "true";
 * - `E2E Pass` always runs and is executed here: the suite may be skipped only when
 *   `docs_only` is exactly "true"; a failure, a cancellation or a skip for any other
 *   reason (a failed `changes` job) fails it;
 * - the e2e Postgres gets ci.yml's T-1.1 tuning, the same script, before the migrations.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { findStep, loadCiWorkflow, runStepScript } from './helpers/ci-step-script';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const ci = loadCiWorkflow();
const e2e = loadCiWorkflow({
    text: readFileSync(path.join(repoRoot, '.github/workflows/e2e-pr.yml'), 'utf8')
});

/** A GitHub expression, `$` + `{{ inner }}`, spelled without a template placeholder. */
const expr = (inner: string): string => ['$', '{{ ', inner, ' }}'].join('');

/** The parts of a workflow job these tests read, loosely typed. */
interface LooseJob {
    readonly name?: string;
    readonly if?: string;
    readonly needs?: string | readonly string[];
    readonly steps?: readonly {
        readonly name?: string;
        readonly run?: string;
        readonly env?: Readonly<Record<string, unknown>>;
    }[];
}
const e2eJobs = e2e.jobs as unknown as Readonly<Record<string, LooseJob>>;
const ciJobs = ci.jobs as unknown as Readonly<Record<string, LooseJob>>;

const aggregate = findStep({ workflow: e2e, job: 'e2e-pass', step: 'Aggregate result' });

/** Exit status of the real `E2E Pass` aggregation script. */
function verdict({
    results = {},
    docsOnly
}: {
    readonly results?: Readonly<Record<string, string>>;
    readonly docsOnly?: string;
}): number {
    const env = docsOnly === undefined ? {} : { DOCS_ONLY: docsOnly };
    return runStepScript({ script: aggregate.run, results, env }).status;
}

describe('e2e-pr.yml: changes job', () => {
    it("is ci.yml's changes job, structurally identical", () => {
        expect(e2eJobs.changes).toBeDefined();
        expect(e2eJobs.changes).toEqual(ciJobs.changes);
    });

    it('its derive script marks a docs-only PR, and a full run as not docs-only', () => {
        const derive = findStep({ workflow: e2e, job: 'changes', step: 'derive' });
        const docsPr = runStepScript({
            script: derive.run,
            env: {
                FILTERED: 'true',
                PR_CHANGED_FILES: '2',
                ANY_COUNT: '2',
                DOCS_COUNT: '2',
                F_API: 'false',
                F_WEB: 'false',
                F_ADMIN: 'false',
                F_PACKAGES: 'false',
                F_DB_MIGRATIONS: 'false',
                F_SCRIPTS: 'false',
                F_WORKFLOWS: 'false'
            }
        });
        expect(docsPr.outputs.docs_only).toBe('true');
        const fullRun = runStepScript({ script: derive.run, env: { FILTERED: 'false' } });
        expect(fullRun.outputs.docs_only).toBe('false');
    });
});

describe('e2e-pr.yml: E2E P0 Suite', () => {
    it('keeps its check name, needs changes, and skips only a docs-only PR', () => {
        const job = e2eJobs['e2e-p0'];
        expect({ name: job?.name, needs: job?.needs, if: job?.if }).toEqual({
            name: 'E2E P0 Suite',
            needs: 'changes',
            if: "needs.changes.outputs.docs_only != 'true'"
        });
    });

    it("tunes the e2e Postgres with ci.yml's T-1.1 script, before the migrations", () => {
        const tuneName = 'Tune the e2e Postgres (locks, no durability)';
        const steps = e2eJobs['e2e-p0']?.steps ?? [];
        const tune = steps.find((step) => step.name === tuneName);
        const ciTune = ciJobs['test-integration']?.steps?.find(
            (step) => step.name === 'Tune the integration Postgres (locks, no durability)'
        );
        expect(ciTune?.run).toBeDefined();
        expect(tune?.run).toBe(ciTune?.run);
        const migrate = steps.findIndex((step) => step.name?.startsWith('Apply versioned Drizzle'));
        const tuneAt = steps.findIndex((step) => step.name === tuneName);
        expect(tuneAt).toBeGreaterThan(-1);
        expect(tuneAt).toBeLessThan(migrate);
    });

    it('the tuning turns off fsync, synchronous_commit and full_page_writes', () => {
        const run =
            e2eJobs['e2e-p0']?.steps?.find((step) => step.name?.startsWith('Tune the e2e'))?.run ??
            '';
        for (const setting of ['fsync', 'synchronous_commit', 'full_page_writes']) {
            expect(run).toContain(`ALTER SYSTEM SET ${setting} = off`);
            expect(run).toContain(`SHOW ${setting}" | grep -qx off`);
        }
    });
});

describe('e2e-pr.yml: E2E Pass', () => {
    it('always runs, needs both jobs, and reads docs_only through env', () => {
        const job = e2eJobs['e2e-pass'];
        expect({
            name: job?.name,
            if: job?.if,
            needs: job?.needs,
            env: job?.steps?.find((step) => step.name === 'Aggregate result')?.env
        }).toEqual({
            name: 'E2E Pass',
            if: 'always()',
            needs: ['changes', 'e2e-p0'],
            env: { DOCS_ONLY: expr('needs.changes.outputs.docs_only') }
        });
    });

    it('passes when both jobs succeeded', () => {
        expect(verdict({})).toBe(0);
        expect(verdict({ docsOnly: 'false' })).toBe(0);
    });

    it('passes a docs-only PR: the suite skipped by the filter', () => {
        expect(verdict({ results: { 'e2e-p0': 'skipped' }, docsOnly: 'true' })).toBe(0);
    });

    it.each([
        'false',
        '',
        'TRUE',
        'garbage'
    ])('fails when the suite is skipped with docs_only %j', (docsOnly) => {
        expect(verdict({ results: { 'e2e-p0': 'skipped' }, docsOnly })).not.toBe(0);
    });

    it('fails when the suite is skipped and docs_only is missing', () => {
        expect(verdict({ results: { 'e2e-p0': 'skipped' } })).not.toBe(0);
    });

    it.each(['failure', 'cancelled'])('fails on a suite %s, even on a docs-only PR', (result) => {
        expect(verdict({ results: { 'e2e-p0': result }, docsOnly: 'true' })).not.toBe(0);
    });

    it.each([
        'failure',
        'cancelled',
        'skipped'
    ])('fails when the changes job is %s (the suite skip it causes is not allowed)', (result) => {
        expect(
            verdict({ results: { changes: result, 'e2e-p0': 'skipped' }, docsOnly: '' })
        ).not.toBe(0);
        expect(verdict({ results: { changes: result }, docsOnly: 'true' })).not.toBe(0);
    });
});
