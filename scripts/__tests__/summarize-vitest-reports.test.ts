/**
 * Unit tests for the vitest report summarizer (HOS-2801 T-0.1).
 *
 * The fixture tree has 2 measured packages (apps/api with one failed file and a
 * filename containing a comma, packages/payments) and 1 package whose report
 * holds zero files, which is what a cached or `--passWithNoTests` package yields.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    findReports,
    parseReport,
    readFileCosts,
    run,
    slowestFiles,
    summarize,
    toCsv
} from '../ci/summarize-vitest-reports.js';

const FIXTURE = resolve(import.meta.dirname, 'fixtures/summarize-vitest-reports');
const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.unstubAllEnvs();
});

describe('parseReport', () => {
    it('measures each file as endTime - startTime and strips the runner prefix', () => {
        const json = readFileSync(join(FIXTURE, 'apps/api/.vitest-report/report.json'), 'utf8');
        const { files } = parseReport({ packageName: 'apps/api', json });
        expect(files).toHaveLength(3);
        expect(files[0]).toEqual({
            package: 'apps/api',
            file: 'test/routes/slow.test.ts',
            durationMs: 4200,
            tests: 12,
            status: 'passed'
        });
        expect(files[1]?.status).toBe('failed');
    });

    it('returns no files for malformed json instead of throwing', () => {
        expect(parseReport({ packageName: 'apps/api', json: '{nope' }).files).toEqual([]);
    });

    it('adds totalMs from the file costs, matched by absolute path (HOS-2884)', () => {
        // Arrange
        const json = readFileSync(join(FIXTURE, 'apps/api/.vitest-report/report.json'), 'utf8');
        const costs = { '/home/runner/work/h/h/apps/api/test/routes/slow.test.ts': 9100.4 };

        // Act
        const { files } = parseReport({ packageName: 'apps/api', json, costs });

        // Assert: the span stays durationMs; only the costed file gets totalMs
        expect(files[0]).toMatchObject({ durationMs: 4200, totalMs: 9100 });
        expect(files[1]).not.toHaveProperty('totalMs');
    });

    it('never reports a negative duration', () => {
        const json = JSON.stringify({
            testResults: [{ name: 'x.test.ts', status: 'passed', startTime: 10, endTime: 5 }]
        });
        expect(parseReport({ packageName: 'p', json }).files[0]?.durationMs).toBe(0);
    });
});

describe('findReports', () => {
    it('finds reports of apps and packages, including the empty one', () => {
        const found = findReports({ rootDir: FIXTURE }).map((r) => r.package);
        expect(found).toEqual(['apps/api', 'packages/cached', 'packages/payments']);
    });

    it('never takes file-costs.json for a report', () => {
        const paths = findReports({ rootDir: FIXTURE }).map((r) => r.path);
        expect(paths.some((p) => p.endsWith('file-costs.json'))).toBe(false);
    });

    it('returns nothing for a root without reports', () => {
        expect(findReports({ rootDir: resolve(FIXTURE, '..') })).toEqual([]);
    });
});

describe('summarize', () => {
    const result = summarize({ rootDir: FIXTURE, top: 20, title: 'Unit shard 1' });

    it('orders every file slowest first across packages', () => {
        expect(result.rows.map((r) => r.file)).toEqual([
            'test/routes/slow.test.ts',
            'test/fake-lists.test.ts',
            'test/routes/broken.test.ts',
            'test/fast, odd.test.ts'
        ]);
    });

    it('counts the failed file and the report with no files in the summary', () => {
        expect(result.markdown).toContain('4 test file(s)');
        expect(result.markdown).toContain('1 failed file(s)');
        expect(result.markdown).toContain('1 report(s) with no files');
        expect(result.markdown).toContain(
            '| 1 | apps/api | test/routes/slow.test.ts | 4.20 | 12 | passed |'
        );
    });

    it('quotes csv cells that contain a comma', () => {
        expect(result.csv.split('\n')[0]).toBe('package,file,durationMs,tests,status,totalMs');
        expect(result.csv).toContain('apps/api,"test/fast, odd.test.ts",50,1,passed,\n');
    });

    it('writes each file total cost from file-costs.json, empty where unmeasured', () => {
        expect(result.csv).toContain('apps/api,test/routes/slow.test.ts,4200,12,passed,9100\n');
        expect(result.csv).toContain('apps/api,test/routes/broken.test.ts,900,3,failed,1500\n');
        expect(result.csv).toMatch(/^packages\/payments,[^\n]*,passed,$/m);
    });

    it('cuts the table to top N but keeps every row in the csv', () => {
        const cut = summarize({ rootDir: FIXTURE, top: 2, title: 't' });
        expect(cut.markdown.match(/^\| \d+ \|/gm)).toHaveLength(2);
        expect(cut.rows).toHaveLength(4);
    });
});

describe('scrubbing (public repo: only derived data leaves the runner)', () => {
    it('never carries failure messages, stack traces or console output', () => {
        const result = summarize({ rootDir: FIXTURE, top: 20, title: 'Unit shard 1' });
        const output = `${result.markdown}\n${result.csv}\n${JSON.stringify(result.rows)}`;
        // The fixture's failed file holds these in message / failureMessages / console.
        for (const leaked of [
            'FAKE_FIXTURE_PASSWORD',
            'FAKE_FIXTURE_TOKEN',
            'FAKE_FIXTURE_AUTH_VALUE',
            'AssertionError',
            'postgresql://'
        ]) {
            expect(output).not.toContain(leaked);
        }
        expect(result.csv).toContain('apps/api,test/routes/broken.test.ts,900,3,failed');
    });

    it('writes a durations.csv with only the six derived columns', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'vitest-scrub-'));
        dirs.push(tmp);
        cpSync(FIXTURE, tmp, { recursive: true });
        run({ args: [tmp] });
        const csv = readFileSync(join(tmp, '.vitest-report/durations.csv'), 'utf8');
        expect(csv).not.toContain('FAKE_FIXTURE_');
        for (const line of csv.trim().split('\n')) {
            // quoted cells aside, the fixture rows have exactly 6 columns
            if (!line.includes('"')) expect(line.split(',')).toHaveLength(6);
        }
    });
});

describe('run never fails the job', () => {
    it('warns and returns 0 on an unexpected fs error', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'vitest-fserr-'));
        dirs.push(tmp);
        // A FILE where the report directory should be: readdir throws ENOTDIR.
        writeFileSync(join(tmp, '.vitest-report'), 'not a directory');
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        const code = run({ args: [tmp] });

        expect(code).toBe(0);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('summarize-vitest-reports: skipped')
        );
        warn.mockRestore();
    });
});

describe('slowestFiles / toCsv', () => {
    it('breaks duration ties by file name so the table is stable', () => {
        const row = { package: 'p', durationMs: 5, tests: 1, status: 'passed' };
        const out = slowestFiles({
            rows: [
                { ...row, file: 'b.ts' },
                { ...row, file: 'a.ts' }
            ],
            top: 5
        });
        expect(out.map((r) => r.file)).toEqual(['a.ts', 'b.ts']);
    });

    it('renders a header-only csv for no rows', () => {
        expect(toCsv({ rows: [] })).toBe('package,file,durationMs,tests,status,totalMs\n');
    });
});

describe('readFileCosts', () => {
    it('reads the costs next to a report and yields {} when absent or malformed', () => {
        // Arrange
        const tmp = mkdtempSync(join(tmpdir(), 'vitest-costs-'));
        dirs.push(tmp);
        const report = join(tmp, 'report.json');

        // Act + Assert: absent
        expect(readFileCosts({ reportPath: report })).toEqual({});

        // malformed json, and an array, never throw
        writeFileSync(join(tmp, 'file-costs.json'), '{nope');
        expect(readFileCosts({ reportPath: report })).toEqual({});
        writeFileSync(join(tmp, 'file-costs.json'), '[1]');
        expect(readFileCosts({ reportPath: report })).toEqual({});

        // valid, with a non-numeric entry dropped
        writeFileSync(join(tmp, 'file-costs.json'), '{"/a.test.ts": 12, "/b.test.ts": "x"}');
        expect(readFileCosts({ reportPath: report })).toEqual({ '/a.test.ts': 12 });
    });
});

describe('run', () => {
    it('writes durations.csv under .vitest-report and appends to the step summary', () => {
        const tmp = mkdtempSync(join(tmpdir(), 'vitest-summary-'));
        dirs.push(tmp);
        cpSync(FIXTURE, tmp, { recursive: true });
        const summaryFile = join(tmp, 'step-summary.md');
        vi.stubEnv('GITHUB_STEP_SUMMARY', summaryFile);

        const code = run({ args: [tmp, '--title', 'Unit shard 1'] });

        expect(code).toBe(0);
        expect(existsSync(join(tmp, '.vitest-report/durations.csv'))).toBe(true);
        expect(readFileSync(summaryFile, 'utf8')).toContain('### Unit shard 1');
    });
});
