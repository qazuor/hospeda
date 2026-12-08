/**
 * @fileoverview Tests for the flake-hunt report (HOS-2803, T-2.9): the per-attempt
 * sanitised summary and the merged per-test table, driven by fixture vitest JSON
 * reports. Covers a test flaky across attempts, a file that failed to load, an empty
 * report, an attempt with no report, an attempt with no summary at all, the rule
 * that zero tests is a failure, and the rule that an attempt must prove from turbo's
 * run summary that its test task executed (never a cache replay).
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    type AttemptSummary,
    aggregateAttempts,
    FILE_LEVEL_FAILURE,
    readSummaries,
    readTurboCacheStatus,
    renderSummary,
    summarizeAttempt
} from '../ci/aggregate-flake-reports.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const FIXTURES = path.join(import.meta.dirname, 'fixtures/flake-hunt');
const PACKAGE_DIR = '/home/runner/work/hospeda/hospeda/apps/api';
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Reads one fixture report. */
function fixture(name: string): string {
    return readFileSync(path.join(FIXTURES, name), 'utf8');
}

/** Summarises fixture `attempt-<n>.report.json` as attempt n. */
function summarizeFixture({ attempt }: { readonly attempt: number }): AttemptSummary {
    return summarizeAttempt({
        attempt,
        reportText: fixture(`attempt-${attempt}.report.json`),
        packageDir: PACKAGE_DIR,
        exitCode: attempt === 2 ? 1 : 0,
        turboCacheStatus: 'MISS'
    });
}

describe('summarizeAttempt', () => {
    it('keeps file, name and outcome per test, with package-relative paths', () => {
        const summary = summarizeFixture({ attempt: 1 });
        expect(summary).toMatchObject({ attempt: 1, reportFound: true, reportReadable: true });
        expect(summary.tests).toEqual([
            { file: 'test/a.test.ts', name: 'group > passes', status: 'passed', retried: false },
            { file: 'test/a.test.ts', name: 'group > sometimes', status: 'passed', retried: false },
            { file: 'test/a.test.ts', name: 'group > later', status: 'skipped', retried: false },
            { file: 'test/b.test.ts', name: 'loads', status: 'passed', retried: false }
        ]);
    });

    it('never carries failure messages out of the runner (public repo)', () => {
        const raw = fixture('attempt-2.report.json');
        expect(raw).toContain('SECRET_TOKEN=do-not-upload');
        const summary = JSON.stringify(summarizeFixture({ attempt: 2 }));
        expect(summary).not.toContain('SECRET_TOKEN');
        expect(summary).not.toContain('Cannot find module');
    });

    it('turns a file that failed to load into a file-level failed test', () => {
        const summary = summarizeFixture({ attempt: 2 });
        expect(summary.tests).toContainEqual({
            file: 'test/b.test.ts',
            name: FILE_LEVEL_FAILURE,
            status: 'failed',
            retried: false
        });
    });

    it('does not add a file-level failure when a test of that file failed', () => {
        const summary = summarizeFixture({ attempt: 2 });
        const fileLevel = summary.tests.filter(
            (item) => item.file === 'test/a.test.ts' && item.name === FILE_LEVEL_FAILURE
        );
        expect(fileLevel).toEqual([]);
    });

    it('marks a pass that needed a retry', () => {
        const summary = summarizeFixture({ attempt: 3 });
        expect(summary.tests.find((item) => item.name === 'group > sometimes')).toMatchObject({
            status: 'passed',
            retried: true
        });
    });

    it('records a missing report', () => {
        const summary = summarizeAttempt({
            attempt: 4,
            reportText: undefined,
            packageDir: PACKAGE_DIR
        });
        expect(summary).toMatchObject({ reportFound: false, reportReadable: false, tests: [] });
    });

    it.each([
        ['not JSON', '{"testResults": ['],
        ['the wrong shape', '{"testResults": [{"title": "x"}]}']
    ])('records an unreadable report (%s)', (_label, reportText) => {
        const summary = summarizeAttempt({ attempt: 1, reportText, packageDir: PACKAGE_DIR });
        expect(summary).toMatchObject({ reportFound: true, reportReadable: false, tests: [] });
    });
});

describe('aggregateAttempts', () => {
    const three = [1, 2, 3].map((attempt) => summarizeFixture({ attempt }));

    it('counts a test flaky across attempts and fails the run', () => {
        const report = aggregateAttempts({ summaries: three, expectedAttempts: 3 });
        expect(report.ok).toBe(false);
        expect(report.tests.find((item) => item.name === 'group > sometimes')).toEqual({
            file: 'test/a.test.ts',
            name: 'group > sometimes',
            passed: 2,
            failed: 1,
            retriedPasses: 1,
            skipped: 0,
            absent: 0,
            verdict: 'flaky'
        });
        expect(report.tests.find((item) => item.name === 'group > passes')?.verdict).toBe('stable');
        expect(report.tests.find((item) => item.name === 'group > later')?.verdict).toBe('skipped');
    });

    it('reports the file that failed to load, and its tests as absent in that attempt', () => {
        const report = aggregateAttempts({ summaries: three, expectedAttempts: 3 });
        expect(report.tests.find((item) => item.name === FILE_LEVEL_FAILURE)).toMatchObject({
            file: 'test/b.test.ts',
            failed: 1,
            verdict: 'broken'
        });
        expect(report.tests.find((item) => item.name === 'loads')).toMatchObject({
            passed: 2,
            absent: 1
        });
    });

    it('lists the unhealthy tests first', () => {
        const report = aggregateAttempts({ summaries: three, expectedAttempts: 3 });
        expect(report.tests.slice(0, 2).map((item) => item.name)).toEqual([
            'group > sometimes',
            FILE_LEVEL_FAILURE
        ]);
    });

    it('fails on a plain failure with no retry and no attempt problem', () => {
        const report = aggregateAttempts({
            summaries: [1, 2].map((attempt) => summarizeFixture({ attempt })),
            expectedAttempts: 2
        });
        expect(report.attemptProblems).toEqual([]);
        expect(report.tests.every((item) => item.retriedPasses === 0)).toBe(true);
        expect(report.ok).toBe(false);
        expect(report.reasons).toEqual([
            '2 test(s) failed in at least one attempt or needed a retry'
        ]);
    });

    it('passes when every attempt is clean', () => {
        const clean = [1, 2].map((attempt) => ({ ...summarizeFixture({ attempt: 1 }), attempt }));
        const report = aggregateAttempts({ summaries: clean, expectedAttempts: 2 });
        expect(report).toMatchObject({ ok: true, reasons: [], attemptProblems: [] });
        expect(report.testsExecuted).toBe(6);
    });

    it('fails when every report is empty: zero tests is never a pass', () => {
        const empty = [1, 2].map((attempt) =>
            summarizeAttempt({
                attempt,
                reportText: fixture('empty.report.json'),
                packageDir: PACKAGE_DIR,
                exitCode: 0,
                turboCacheStatus: 'MISS'
            })
        );
        const report = aggregateAttempts({ summaries: empty, expectedAttempts: 2 });
        expect(report.ok).toBe(false);
        expect(report.testsExecuted).toBe(0);
        expect(report.reasons.join('\n')).toContain('0 tests ran');
        expect(report.attemptProblems.map((item) => item.problem)).toEqual([
            expect.stringContaining('ran 0 tests'),
            expect.stringContaining('ran 0 tests')
        ]);
    });

    it('fails a shard that holds no test file (real vitest 5 report, exit 0)', () => {
        // Measured: `VITEST_SHARD=3/5 turbo run test --filter=@repo/test-clock` (2 test
        // files) prints "No test files found, exiting with code 0" under
        // --passWithNoTests and still writes this report.
        const summary = summarizeAttempt({
            attempt: 1,
            reportText: fixture('empty-shard.report.json'),
            packageDir: PACKAGE_DIR,
            exitCode: 0,
            turboCacheStatus: 'MISS'
        });
        const report = aggregateAttempts({ summaries: [summary], expectedAttempts: 1 });
        expect(report.ok).toBe(false);
        expect(report.reasons.join('\n')).toContain('0 tests ran');
        expect(report.attemptProblems).toEqual([
            { attempt: 1, problem: expect.stringContaining('an empty shard') }
        ]);
    });

    it('fails on one empty attempt even when the others ran tests', () => {
        const summaries = [
            { ...summarizeFixture({ attempt: 1 }) },
            summarizeAttempt({
                attempt: 2,
                reportText: fixture('empty.report.json'),
                packageDir: PACKAGE_DIR,
                turboCacheStatus: 'MISS'
            })
        ];
        const report = aggregateAttempts({ summaries, expectedAttempts: 2 });
        expect(report.ok).toBe(false);
        expect(report.attemptProblems).toEqual([
            { attempt: 2, problem: expect.stringContaining('ran 0 tests') }
        ]);
    });

    it('fails on an attempt that wrote no report', () => {
        const summaries = [
            summarizeFixture({ attempt: 1 }),
            summarizeAttempt({
                attempt: 2,
                reportText: undefined,
                packageDir: PACKAGE_DIR,
                exitCode: 137
            })
        ];
        const report = aggregateAttempts({ summaries, expectedAttempts: 2 });
        expect(report.ok).toBe(false);
        expect(report.attemptProblems).toEqual([
            { attempt: 2, problem: expect.stringContaining('wrote no JSON report') }
        ]);
    });

    it('fails on an attempt that uploaded no summary at all', () => {
        const report = aggregateAttempts({
            summaries: [summarizeFixture({ attempt: 1 })],
            expectedAttempts: 2
        });
        expect(report.ok).toBe(false);
        expect(report.attemptProblems).toEqual([
            { attempt: 2, problem: expect.stringContaining('no summary was uploaded') }
        ]);
    });

    it('fails on a non-zero exit with no failed test (an unhandled error)', () => {
        const summaries = [{ ...summarizeFixture({ attempt: 1 }), exitCode: 1 }];
        const report = aggregateAttempts({ summaries, expectedAttempts: 1 });
        expect(report.ok).toBe(false);
        expect(report.attemptProblems[0]?.problem).toContain('without a failed test');
    });

    it('fails an attempt whose test task was replayed from the turbo cache', () => {
        const summaries = [{ ...summarizeFixture({ attempt: 1 }), turboCacheStatus: 'HIT' }];
        const report = aggregateAttempts({ summaries, expectedAttempts: 1 });
        expect(report.ok).toBe(false);
        expect(report.attemptProblems).toEqual([
            {
                attempt: 1,
                problem: expect.stringContaining('replayed the test task from its cache')
            }
        ]);
    });

    it('fails an attempt that cannot prove its test task executed (no turbo summary)', () => {
        const summaries = [{ ...summarizeFixture({ attempt: 1 }), turboCacheStatus: null }];
        const report = aggregateAttempts({ summaries, expectedAttempts: 1 });
        expect(report.ok).toBe(false);
        expect(report.attemptProblems[0]?.problem).toContain('cannot prove its tests ran');
    });

    it('fails when there are no summaries and nothing ran', () => {
        const report = aggregateAttempts({ summaries: [], expectedAttempts: 3 });
        expect(report.ok).toBe(false);
        expect(report.attemptProblems).toHaveLength(3);
        expect(report.testsExecuted).toBe(0);
    });
});

describe('readTurboCacheStatus', () => {
    it('reads the status of the named task, not of another task in the run', () => {
        const summaryTexts = [fixture('turbo-run-summary.miss.json')];
        expect(readTurboCacheStatus({ summaryTexts, taskId: 'hospeda-api#test' })).toBe('MISS');
        expect(readTurboCacheStatus({ summaryTexts, taskId: 'hospeda-api#build' })).toBe('HIT');
    });

    it('reports a replay as HIT', () => {
        const summaryTexts = [fixture('turbo-run-summary.hit.json')];
        expect(readTurboCacheStatus({ summaryTexts, taskId: 'hospeda-api#test' })).toBe('HIT');
    });

    it('returns null when no readable summary names the task', () => {
        expect(readTurboCacheStatus({ summaryTexts: [], taskId: 'x#test' })).toBeNull();
        expect(
            readTurboCacheStatus({
                summaryTexts: ['not json', fixture('turbo-run-summary.miss.json')],
                taskId: 'hospeda-web#test'
            })
        ).toBeNull();
    });
});

describe('renderSummary', () => {
    it('renders the verdict, the problems and the per-test table', () => {
        const report = aggregateAttempts({
            summaries: [1, 2, 3].map((attempt) => summarizeFixture({ attempt })),
            expectedAttempts: 4
        });
        const markdown = renderSummary({ report, title: 'hospeda-api | x' });
        expect(markdown).toContain('**FAIL**: 3 of 4 attempt(s) reported');
        expect(markdown).toContain('hospeda-api \\| x');
        expect(markdown).toContain('| 4 | no summary was uploaded');
        expect(markdown).toContain(
            '| flaky | 2 | 1 | 1 | 0 | 0 | `test/a.test.ts` | group > sometimes |'
        );
    });
});

describe('CLI', () => {
    it('summarizes each attempt, aggregates them and exits 1 on a flake', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'flake-hunt-'));
        tempDirs.push(dir);
        const tsx = path.join(repoRoot, 'node_modules/.bin/tsx');
        const script = path.join(repoRoot, 'scripts/ci/aggregate-flake-reports.ts');
        const turboDir = path.join(dir, 'turbo-runs');
        mkdirSync(turboDir);
        writeFileSync(path.join(turboDir, 'run.json'), fixture('turbo-run-summary.miss.json'));
        for (const attempt of [1, 2, 3]) {
            execFileSync(tsx, [
                script,
                'summarize',
                '--attempt',
                String(attempt),
                '--report',
                path.join(FIXTURES, `attempt-${attempt}.report.json`),
                '--package-dir',
                PACKAGE_DIR,
                '--exit-code',
                attempt === 2 ? '1' : '0',
                '--turbo-summary-dir',
                turboDir,
                '--task-id',
                'hospeda-api#test',
                '--out',
                path.join(dir, `attempt-${attempt}.json`)
            ]);
        }
        expect(readSummaries({ dir })).toHaveLength(3);
        expect(readSummaries({ dir }).map((item) => item.turboCacheStatus)).toEqual([
            'MISS',
            'MISS',
            'MISS'
        ]);
        const out = path.join(dir, 'flake-report.json');
        const env = { ...process.env, GITHUB_STEP_SUMMARY: path.join(dir, 'summary.md') };
        let status = 0;
        try {
            execFileSync(
                tsx,
                [script, 'aggregate', '--dir', dir, '--expected', '3', '--out', out],
                {
                    env,
                    stdio: 'pipe'
                }
            );
        } catch (error) {
            status = (error as { status: number }).status;
        }
        expect(status).toBe(1);
        const report = JSON.parse(readFileSync(out, 'utf8')) as { ok: boolean; tests: unknown[] };
        expect(report.ok).toBe(false);
        expect(report.tests).toHaveLength(5);
        expect(readFileSync(path.join(dir, 'summary.md'), 'utf8')).toContain('## Flake hunt');
    });

    it('ignores a summary file that does not parse (its attempt counts as missing)', () => {
        const dir = mkdtempSync(path.join(tmpdir(), 'flake-hunt-'));
        tempDirs.push(dir);
        writeFileSync(path.join(dir, 'attempt-1.json'), '{"attempt": "one"}');
        expect(readSummaries({ dir })).toEqual([]);
    });
});
