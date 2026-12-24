/**
 * @fileoverview The template step, connection ceiling and resource log of the integration
 * legs (HOS-2799 T-5.7), in `.github/workflows/ci.yml` and `flake-hunt.yml`.
 *
 * Pinned:
 *
 * - `test-integration` runs `ensure-template` (the `@repo/test-db` CLI) in every leg
 *   (no `if:`), fatally (no `continue-on-error`), after the Postgres tuning and BEFORE
 *   every step that runs `test:integration`, against the same
 *   `HOSPEDA_TEST_DATABASE_URL` those steps use, with the workflow secret
 *   `HOSPEDA_DATABASE_URL` blanked;
 * - flake-hunt's `attempt-postgres` runs the same command before the attempt composite,
 *   with the same cluster URL as ci.yml;
 * - the tuning raises `max_connections` to 200 and checks it after the restart;
 * - the resource sampler starts before the template step and never fails the leg; the
 *   report and the artifact upload run `always()`, never fail the leg, and the artifact
 *   name is unique per leg with a 7-day retention;
 * - the sampler script itself: start/report against a real log, the peaks it reports,
 *   and exit 0 when there is nothing to report.
 *
 * Each ordering rule is proved with one mutation of the real file.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const read = (file: string): string => readFileSync(path.join(repoRoot, file), 'utf8');
const ciText = read('.github/workflows/ci.yml');
const flakeText = read('.github/workflows/flake-hunt.yml');
const sampler = path.join(repoRoot, 'scripts/ci/sample-runner-resources.sh');

const TEMPLATE_COMMAND = 'pnpm --filter @repo/test-db exec tsx src/cli.ts ensure-template';
const TEMPLATE_STEP = 'Build the integration template database';

/** The parts of a workflow step these tests read. */
interface Step {
    readonly name?: string;
    readonly uses?: string;
    readonly if?: string;
    readonly run?: string;
    readonly 'continue-on-error'?: boolean;
    readonly env?: Readonly<Record<string, string>>;
    readonly with?: Readonly<Record<string, string | number>>;
}
interface Job {
    readonly env?: Readonly<Record<string, string>>;
    readonly steps?: readonly Step[];
}
interface Workflow {
    readonly jobs: Readonly<Record<string, Job>>;
}

const load = (text: string): Workflow => parse(text) as Workflow;
const stepsOf = (text: string, job: string): readonly Step[] => load(text).jobs[job]?.steps ?? [];
const runsIntegration = (step: Step): boolean => /turbo run test:integration/.test(step.run ?? '');

/**
 * Lists what is wrong with the template step of `test-integration` in a ci.yml text.
 *
 * @returns One message per violation; empty when the wiring is right.
 */
function templateViolations(text: string): readonly string[] {
    const steps = stepsOf(text, 'test-integration');
    const out: string[] = [];
    const matches = steps.filter((step) => step.run === TEMPLATE_COMMAND);
    if (matches.length !== 1) out.push(`expected 1 template step, found ${matches.length}`);
    const at = steps.findIndex((step) => step.run === TEMPLATE_COMMAND);
    const template = steps[at];
    const tuneAt = steps.findIndex((step) =>
        step.name?.startsWith('Tune the integration Postgres')
    );
    if (template !== undefined) {
        if (template.if !== undefined) out.push('the template step has an `if:`');
        if (template['continue-on-error'] !== undefined) {
            out.push('the template step has `continue-on-error`');
        }
        if (template.env?.HOSPEDA_DATABASE_URL !== '') {
            out.push('the template step does not blank HOSPEDA_DATABASE_URL');
        }
        if (tuneAt < 0 || tuneAt > at) out.push('the template step runs before the tuning');
    }
    const vitestSteps = steps
        .map((step, index) => ({ step, index }))
        .filter(({ step }) => runsIntegration(step));
    if (vitestSteps.length === 0) out.push('no step runs test:integration');
    for (const { step, index } of vitestSteps) {
        if (at < 0 || index < at) out.push(`"${step.name}" runs before the template step`);
        const url = step.env?.HOSPEDA_TEST_DATABASE_URL;
        if (template !== undefined && url !== template.env?.HOSPEDA_TEST_DATABASE_URL) {
            out.push(`"${step.name}" uses another HOSPEDA_TEST_DATABASE_URL`);
        }
    }
    return out;
}

describe('ci.yml test-integration: template step', () => {
    it('runs ensure-template once, fatally, in every leg, before every vitest step', () => {
        expect(templateViolations(ciText)).toEqual([]);
        const template = stepsOf(ciText, 'test-integration').find((s) => s.name === TEMPLATE_STEP);
        expect(template?.env?.HOSPEDA_TEST_DATABASE_URL).toMatch(/@localhost:5436\/postgres$/);
    });

    it('covers each leg: db, packages, service-core (both paths) and api', () => {
        const names = stepsOf(ciText, 'test-integration')
            .filter(runsIntegration)
            .map((step) => step.name ?? '');
        expect(names).toContain('Run integration tests (SPEC-061 db)');
        expect(names).toContain('Run integration tests (other packages)');
        expect(names.filter((name) => name.includes('service-core'))).toHaveLength(2);
        expect(names.some((name) => name.startsWith('Run API integration tests'))).toBe(true);
    });

    it('fails when the template step moves after a vitest step', () => {
        const lines = ciText.split('\n');
        const start = lines.indexOf(`      - name: ${TEMPLATE_STEP}`);
        const end = lines.findIndex((line, index) => index > start && /^ {6}- /.test(line));
        const block = lines.slice(start, end);
        const rest = [...lines.slice(0, start), ...lines.slice(end)];
        const after = rest.findIndex((line) => line.includes('- name: Warn when a build task'));
        const moved = [...rest.slice(0, after), ...block, ...rest.slice(after)].join('\n');
        expect(templateViolations(moved).join('\n')).toContain('runs before the template step');
    });

    it('fails when the template step is removed, gated or made non-fatal', () => {
        const removed = ciText.replace(TEMPLATE_COMMAND, 'echo skipped');
        expect(templateViolations(removed)).toContain('expected 1 template step, found 0');
        const gated = ciText.replace(
            `      - name: ${TEMPLATE_STEP}\n`,
            `      - name: ${TEMPLATE_STEP}\n        if: matrix.suite == 'packages'\n`
        );
        expect(templateViolations(gated)).toContain('the template step has an `if:`');
        const soft = ciText.replace(
            `      - name: ${TEMPLATE_STEP}\n`,
            `      - name: ${TEMPLATE_STEP}\n        continue-on-error: true\n`
        );
        expect(templateViolations(soft)).toContain('the template step has `continue-on-error`');
    });
});

describe('flake-hunt.yml attempt-postgres: template step', () => {
    it('runs the same command before the attempt composite, on the CI cluster URL', () => {
        const steps = stepsOf(flakeText, 'attempt-postgres');
        const at = steps.findIndex((step) => step.run === TEMPLATE_COMMAND);
        const attemptAt = steps.findIndex(
            (step) => step.uses === './.github/actions/flake-hunt-attempt'
        );
        expect(at).toBeGreaterThan(-1);
        expect(steps[at]?.['continue-on-error']).toBeUndefined();
        expect(at).toBeLessThan(attemptAt);
        const ciTemplate = stepsOf(ciText, 'test-integration').find(
            (s) => s.name === TEMPLATE_STEP
        );
        expect(load(flakeText).jobs['attempt-postgres']?.env?.HOSPEDA_TEST_DATABASE_URL).toBe(
            ciTemplate?.env?.HOSPEDA_TEST_DATABASE_URL
        );
    });
});

describe('ci.yml test-integration: connection ceiling', () => {
    it('raises max_connections to 200 before the restart and checks it after', () => {
        const run =
            stepsOf(ciText, 'test-integration').find((step) =>
                step.name?.startsWith('Tune the integration Postgres')
            )?.run ?? '';
        const set = run.indexOf('ALTER SYSTEM SET max_connections = 200');
        const restart = run.indexOf('docker restart "$PG"');
        const check = run.indexOf('SHOW max_connections" | grep -qx 200');
        expect(set).toBeGreaterThan(-1);
        expect(set).toBeLessThan(restart);
        expect(check).toBeGreaterThan(restart);
    });
});

describe('ci.yml test-integration: resource log', () => {
    const steps = stepsOf(ciText, 'test-integration');
    const index = (predicate: (step: Step) => boolean): number => steps.findIndex(predicate);

    it('starts the sampler before the template step, and it can never fail the leg', () => {
        const start = index((step) =>
            (step.run ?? '').includes('sample-runner-resources.sh start')
        );
        expect(start).toBeGreaterThan(-1);
        expect(steps[start]?.['continue-on-error']).toBe(true);
        expect(steps[start]?.if).toBeUndefined();
        expect(start).toBeLessThan(index((step) => step.run === TEMPLATE_COMMAND));
    });

    it('reports and uploads always, without failing, under a per-leg name kept 7 days', () => {
        const report =
            steps[index((step) => (step.run ?? '').includes('sample-runner-resources.sh report'))];
        const upload = steps.find(
            (step) =>
                step.uses?.startsWith('actions/upload-artifact') &&
                `${step.with?.name}`.startsWith('resource-usage-')
        );
        for (const step of [report, upload]) {
            expect(step?.if).toBe('always()');
            expect(step?.['continue-on-error']).toBe(true);
        }
        expect(`${upload?.with?.name}`).toContain('strategy.job-index');
        expect(upload?.with?.['retention-days']).toBe(7);
        expect(upload?.with?.['if-no-files-found']).toBe('ignore');
    });
});

describe('sample-runner-resources.sh', () => {
    const tempDirs: string[] = [];
    afterEach(() => {
        for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
    });
    const tempDir = (): string => {
        const dir = mkdtempSync(path.join(tmpdir(), 'resource-sampler-'));
        tempDirs.push(dir);
        return dir;
    };
    const run = (args: readonly string[], env: Readonly<Record<string, string>> = {}) =>
        spawnSync('bash', [sampler, ...args], {
            encoding: 'utf8',
            env: { PATH: process.env.PATH ?? '', ...env }
        });

    it('reports the peak memory and the peak connections of a log into the summary', () => {
        const dir = tempDir();
        const log = path.join(dir, 'resource-usage.log');
        const summary = path.join(dir, 'summary.md');
        writeFileSync(
            log,
            [
                '# sampler started 2026-12-13T00:00:00Z, every 10s',
                '# max_connections=200',
                '1000 400 1000 5',
                '1010 900 1000 42',
                '1020 700 1000 -',
                '1030 600 1000 30'
            ].join('\n')
        );
        const result = run(['report', log, 'Runner resources (integration api 1/4)'], {
            GITHUB_STEP_SUMMARY: summary
        });
        expect(result.status).toBe(0);
        const written = readFileSync(summary, 'utf8');
        expect(written).toContain('### Runner resources (integration api 1/4)');
        expect(written).toContain('- samples: 4 over 30s');
        expect(written).toContain('- peak used memory: **900 MB** of 1000 MB (at +10s)');
        expect(written).toContain(
            '- peak Postgres client connections: **42** of max_connections 200 (at +10s)'
        );
    });

    it('exits 0 and says so when there is no log', () => {
        const dir = tempDir();
        const result = run(['report', path.join(dir, 'missing.log')], {
            GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md')
        });
        expect(result.status).toBe(0);
        expect(readFileSync(path.join(dir, 'summary.md'), 'utf8')).toContain('no samples recorded');
    });

    it('exits 0 on a bad call', () => {
        expect(run([]).status).toBe(0);
        expect(run(['bogus', '/nonexistent/log']).status).toBe(0);
    });

    it('samples /proc/meminfo in the background and stops on report', async () => {
        const dir = tempDir();
        const log = path.join(dir, 'resource-usage.log');
        const started = run(['start', log], { SAMPLE_INTERVAL_SECONDS: '1' });
        expect(started.status).toBe(0);
        const pid = Number(readFileSync(`${log}.pid`, 'utf8').trim());
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const result = run(['report', log, 'local']);
        expect(result.status).toBe(0);
        expect(result.stdout).toMatch(/peak used memory: \*\*\d+ MB\*\* of \d+ MB/);
        // No container given: the connection column is `-`, reported as unknown.
        expect(result.stdout).toContain('peak Postgres client connections: unknown');
        const alive = (): boolean => {
            try {
                process.kill(pid, 0);
                return true;
            } catch {
                return false;
            }
        };
        for (let i = 0; i < 20 && alive(); i++) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        expect(alive()).toBe(false);
    });
});
