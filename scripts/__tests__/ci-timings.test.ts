/**
 * Unit tests for the pure parts of the CI timing tool (HOS-2801 T-0.2).
 *
 * The fixture is the job list of one real green staging push run (job names and
 * timestamps only): 21 jobs, one of them skipped (Coverage Threshold).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    aggregateJobs,
    isCut,
    jobDurationS,
    median,
    parseJobTimeouts,
    percentile,
    type RawJob,
    type RunJobs,
    runStats,
    timeoutFor,
    toMarkdown
} from '../ci/ci-timings.js';

const run = JSON.parse(
    readFileSync(resolve(import.meta.dirname, 'fixtures/ci-timings/jobs-47610853803.json'), 'utf8')
) as RunJobs;

const WORKFLOW = `
name: CI
jobs:
  guards:
    name: Guards
    runs-on: ubuntu-latest
    timeout-minutes: 15
  test-unit:
    name: Unit Tests (shard \${{ matrix.shard }}/5)
    timeout-minutes: 30
  test-integration:
    name: Integration Tests (\${{ matrix.suite }})
    timeout-minutes: 30
  no-timeout:
    name: Lint
  ci-pass:
    timeout-minutes: 5
`;

describe('median / percentile', () => {
    it('averages the two middle values for an even count', () => {
        expect(median({ values: [4, 1, 3, 2] })).toBe(2.5);
    });

    it('takes the middle value for an odd count and 0 for none', () => {
        expect(median({ values: [9, 1, 5] })).toBe(5);
        expect(median({ values: [] })).toBe(0);
    });

    it('uses nearest-rank for p90 so the result is an observed value', () => {
        const values = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
        expect(percentile({ values, percentile: 90 })).toBe(9);
        expect(percentile({ values: [7], percentile: 90 })).toBe(7);
        expect(percentile({ values: [], percentile: 90 })).toBe(0);
    });
});

describe('jobDurationS', () => {
    const job = (patch: Partial<RawJob>): RawJob => ({
        name: 'j',
        startedAt: '2026-01-01T00:00:00Z',
        completedAt: '2026-01-01T00:01:30Z',
        conclusion: 'success',
        ...patch
    });

    it('measures completedAt - startedAt in seconds', () => {
        expect(jobDurationS({ job: job({}) })).toBe(90);
    });

    it.each([
        ['a skipped job', { conclusion: 'skipped' }],
        ['a job that never started', { startedAt: null }],
        ['a job that never completed', { completedAt: undefined }],
        ['a job whose end precedes its start', { completedAt: '2025-12-31T23:00:00Z' }]
    ])('ignores %s', (_name, patch) => {
        expect(jobDurationS({ job: job(patch as Partial<RawJob>) })).toBeNull();
    });
});

describe('cut detection', () => {
    it('counts a job within 30 s of its ceiling as cut', () => {
        expect(isCut({ durationS: 30 * 60, timeoutMinutes: 30 })).toBe(true);
        expect(isCut({ durationS: 30 * 60 - 30, timeoutMinutes: 30 })).toBe(true);
        expect(isCut({ durationS: 30 * 60 - 31, timeoutMinutes: 30 })).toBe(false);
    });

    it('reads ceilings from workflow text and matches matrix labels', () => {
        const timeouts = parseJobTimeouts({ workflowText: WORKFLOW });
        expect(timeoutFor({ name: 'Guards', timeouts })).toBe(15);
        expect(timeoutFor({ name: 'Unit Tests (shard 3/5)', timeouts })).toBe(30);
        expect(timeoutFor({ name: 'Integration Tests (api 1/4)', timeouts })).toBe(30);
        expect(timeoutFor({ name: 'ci-pass', timeouts })).toBe(5);
        expect(timeoutFor({ name: 'Lint', timeouts })).toBeNull();
        expect(timeoutFor({ name: 'Unknown', timeouts })).toBeNull();
    });

    it('reads the real ci.yml ceilings for the jobs that matter', () => {
        const text = readFileSync(
            resolve(import.meta.dirname, '../../.github/workflows/ci.yml'),
            'utf8'
        );
        const timeouts = parseJobTimeouts({ workflowText: text });
        expect(timeoutFor({ name: 'Integration Tests (api 4/4)', timeouts })).not.toBeNull();
        expect(timeoutFor({ name: 'Guards (1/2)', timeouts })).toBe(15);
        expect(timeoutFor({ name: 'Guards (2/2)', timeouts })).toBe(15);
    });
});

describe('runStats (fixture run)', () => {
    it('computes wall time from the first start to the last end', () => {
        // 04:59:44 -> 05:26:52
        expect(runStats({ run }).wallS).toBe(1628);
    });

    it('sums job durations as runner-minutes and leaves the skipped job out', () => {
        expect(runStats({ run }).runnerMinutes).toBeCloseTo(134.25, 5);
    });

    it('returns zeros for a run with no usable job', () => {
        expect(runStats({ run: { databaseId: 1, jobs: [] } })).toEqual({
            runId: 1,
            wallS: 0,
            runnerMinutes: 0
        });
    });
});

describe('aggregateJobs (fixture run)', () => {
    const timeouts = parseJobTimeouts({ workflowText: WORKFLOW });
    const stats = aggregateJobs({ runs: [run], timeouts });
    const byName = (name: string) => stats.find((s) => s.name === name);

    it('reports the slowest job first and drops the skipped one', () => {
        expect(stats[0]?.name).toBe('Integration Tests (api 4/4)');
        expect(byName('Coverage Threshold')).toBeUndefined();
        expect(stats).toHaveLength(20);
    });

    it('carries n, median, p90 and max per job', () => {
        expect(byName('Guards')).toMatchObject({
            n: 1,
            medianS: 349,
            p90S: 349,
            maxS: 349,
            cuts: 0
        });
        expect(byName('Integration Tests (api 4/4)')?.medianS).toBe(1550);
    });

    it('aggregates one job across several runs', () => {
        const slower: RunJobs = {
            databaseId: 2,
            jobs: [
                {
                    name: 'Guards',
                    startedAt: '2026-01-01T00:00:00Z',
                    completedAt: '2026-01-01T00:15:00Z',
                    conclusion: 'cancelled'
                }
            ]
        };
        const out = aggregateJobs({ runs: [run, slower], timeouts }).find(
            (s) => s.name === 'Guards'
        );
        expect(out).toMatchObject({
            n: 2,
            medianS: (349 + 900) / 2,
            p90S: 900,
            maxS: 900,
            cuts: 1
        });
    });

    it('filters by job name regex', () => {
        const only = aggregateJobs({ runs: [run], timeouts, jobFilter: /^Unit Tests/ });
        expect(only).toHaveLength(5);
    });

    it('does not report a cut for a job with no known ceiling', () => {
        const out = aggregateJobs({ runs: [run], timeouts: [] });
        expect(out.every((s) => s.cuts === 0)).toBe(true);
    });
});

describe('toMarkdown', () => {
    it('renders a job table and a run table in minutes', () => {
        const timeouts = parseJobTimeouts({ workflowText: WORKFLOW });
        const md = toMarkdown({
            jobs: aggregateJobs({ runs: [run], timeouts }),
            runs: [runStats({ run })]
        });
        expect(md).toContain('| Integration Tests (api 4/4) | 1 | 25.8 | 25.8 | 25.8 | 0 |');
        expect(md).toContain('| 47610853803 | 27.1 | 134.3 |');
    });
});
