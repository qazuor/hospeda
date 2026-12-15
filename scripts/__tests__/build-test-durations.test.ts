/**
 * Tests for the test-durations builder (HOS-2799 F9, T-9.2).
 */
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    buildDurations,
    type DurationRow,
    durationsFileName,
    parseDurationsCsv,
    run
} from '../ci/build-test-durations';

const row = (pkg: string, file: string, durationMs: number): DurationRow => ({
    package: pkg,
    file,
    durationMs
});

describe('parseDurationsCsv', () => {
    it('reads the summarize-vitest-reports format by header name', () => {
        // Arrange
        const csv =
            'package,file,durationMs,tests,status\napps/web,test/a.test.ts,120,3,passed\n\n';

        // Act + Assert
        expect(parseDurationsCsv({ csv })).toEqual({
            rows: [row('apps/web', 'test/a.test.ts', 120)],
            rejected: 0
        });
    });

    it.each([
        [
            'a package that could leave test-durations/',
            '../../.github/workflows/x,test/a.test.ts,1'
        ],
        ['an absolute package path', '/etc,test/a.test.ts,1'],
        ['a package outside apps/ and packages/', 'scripts,test/a.test.ts,1'],
        ['a file with a ".." segment', 'apps/web,test/../../secret.ts,1'],
        ['an absolute file path', 'apps/web,/etc/passwd,1'],
        ['a non-finite duration', 'apps/web,test/a.test.ts,Infinity'],
        ['a negative duration', 'apps/web,test/a.test.ts,-5'],
        ['an implausible duration', 'apps/web,test/a.test.ts,99999999'],
        ['a non-numeric duration', 'apps/web,test/a.test.ts,slow']
    ])('drops and counts %s', (_label, line) => {
        // Arrange
        const csv = `package,file,durationMs\n${line}\napps/web,test/ok.test.ts,7\n`;

        // Act
        const parsed = parseDurationsCsv({ csv });

        // Assert
        expect(parsed.rows).toEqual([row('apps/web', 'test/ok.test.ts', 7)]);
        expect(parsed.rejected).toBe(1);
    });

    it('reads the optional totalMs column and leaves it out when the cell is empty', () => {
        // Arrange: the HOS-2884 format, one measured file and one without a cost
        const csv =
            'package,file,durationMs,tests,status,totalMs\n' +
            'apps/api,test/a.test.ts,120,3,passed,4100\n' +
            'apps/api,test/b.test.ts,80,1,passed,\n';

        // Act
        const parsed = parseDurationsCsv({ csv });

        // Assert
        expect(parsed).toEqual({
            rows: [
                { ...row('apps/api', 'test/a.test.ts', 120), totalMs: 4100 },
                row('apps/api', 'test/b.test.ts', 80)
            ],
            rejected: 0
        });
    });

    it('drops and counts a row with an invalid totalMs', () => {
        // Arrange
        const csv =
            'package,file,durationMs,totalMs\n' +
            'apps/api,test/a.test.ts,1,-3\n' +
            'apps/api,test/b.test.ts,1,slow\n' +
            'apps/api,test/c.test.ts,1,9\n';

        // Act
        const parsed = parseDurationsCsv({ csv });

        // Assert
        expect(parsed.rows).toEqual([{ ...row('apps/api', 'test/c.test.ts', 1), totalMs: 9 }]);
        expect(parsed.rejected).toBe(2);
    });

    it('fails on a missing column instead of guessing', () => {
        expect(() => parseDurationsCsv({ csv: 'package,file\napps/web,a\n' })).toThrow(
            /durationMs/
        );
    });
});

describe('buildDurations', () => {
    it('takes the median per file across runs', () => {
        // Arrange
        const runs = [
            [row('apps/web', 'a', 100)],
            [row('apps/web', 'a', 300)],
            [row('apps/web', 'a', 200)]
        ];

        // Act + Assert
        expect(buildDurations({ runs, maxSamples: 5 }).get('apps/web')).toEqual({ a: 200 });
    });

    it('counts samples per package, so a cached package reaches back to older runs', () => {
        // Arrange: newest first; web missed the cache in every run, api only in the oldest
        const runs = [
            [row('apps/web', 'w', 10)],
            [row('apps/web', 'w', 20)],
            [row('apps/web', 'w', 30), row('apps/api', 'x', 7)]
        ];

        // Act
        const result = buildDurations({ runs, maxSamples: 2 });

        // Assert: web uses only its 2 newest runs; api still gets its one run
        expect(result.get('apps/web')).toEqual({ w: 15 });
        expect(result.get('apps/api')).toEqual({ x: 7 });
    });

    it('drops files that no longer appear in the sampled runs', () => {
        // Arrange: "old" only exists in a run beyond the sample window
        const runs = [[row('apps/web', 'new', 5)], [row('apps/web', 'old', 9)]];

        // Act + Assert
        expect(buildDurations({ runs, maxSamples: 1 }).get('apps/web')).toEqual({ new: 5 });
    });

    it('weighs a file by its full cost (totalMs), not by its tests alone (HOS-2884)', () => {
        // Arrange: "heavy" imports for 9 s and runs its tests in 20 ms; "busy" is the
        // opposite. By durationMs "busy" looks 100x heavier; by full cost "heavy" is.
        const runs = [
            [
                { ...row('apps/api', 'heavy', 20), totalMs: 9000 },
                { ...row('apps/api', 'busy', 2000), totalMs: 2400 }
            ],
            [
                { ...row('apps/api', 'heavy', 30), totalMs: 11000 },
                { ...row('apps/api', 'busy', 1800), totalMs: 2200 }
            ]
        ];

        // Act
        const files = buildDurations({ runs, maxSamples: 5 }).get('apps/api');

        // Assert: the median of each file's totalMs
        expect(files).toEqual({ busy: 2300, heavy: 10000 });
    });

    it('never mixes units: once a run carries totalMs, rows without it are dropped', () => {
        // Arrange: the newest run has costs, the older one predates the cost reporter
        const runs = [
            [{ ...row('apps/api', 'a', 10), totalMs: 5000 }],
            [row('apps/api', 'a', 12), row('apps/api', 'old-only', 40)]
        ];

        // Act
        const files = buildDurations({ runs, maxSamples: 5 }).get('apps/api');

        // Assert: "a" from its cost only; "old-only" has no cost sample, so it drops out
        // and the sequencer weighs it with the package median
        expect(files).toEqual({ a: 5000 });
    });

    it('keeps durationMs for a package none of whose runs carries totalMs', () => {
        // Arrange: api has costs, web's reports are all older
        const runs = [[{ ...row('apps/api', 'a', 10), totalMs: 700 }, row('apps/web', 'w', 33)]];

        // Act
        const result = buildDurations({ runs, maxSamples: 5 });

        // Assert
        expect(result.get('apps/api')).toEqual({ a: 700 });
        expect(result.get('apps/web')).toEqual({ w: 33 });
    });

    it('sorts keys and rounds to whole milliseconds', () => {
        // Arrange
        const runs = [[row('apps/web', 'b', 1.4), row('apps/web', 'a', 2.6)]];

        // Act
        const files = buildDurations({ runs, maxSamples: 5 }).get('apps/web') ?? {};

        // Assert
        expect(Object.entries(files)).toEqual([
            ['a', 3],
            ['b', 1]
        ]);
    });
});

describe('durationsFileName', () => {
    it('joins the package directory with dashes', () => {
        expect(durationsFileName({ pkg: 'packages/service-core' })).toBe(
            'packages-service-core.json'
        );
    });
});

describe('run', () => {
    let root: string | undefined;
    afterEach(() => {
        if (root) rmSync(root, { recursive: true, force: true });
        root = undefined;
    });

    it('writes one file per package found and leaves other packages untouched', () => {
        // Arrange
        root = mkdtempSync(join(tmpdir(), 'build-durations-'));
        const runDir = join(root, 'run1', 'vitest-report-test-unit-1');
        mkdirSync(runDir, { recursive: true });
        writeFileSync(
            join(runDir, 'durations.csv'),
            'package,file,durationMs,tests,status\napps/web,test/a.test.ts,40,1,passed\n'
        );
        mkdirSync(join(root, 'test-durations'));
        writeFileSync(join(root, 'test-durations', 'apps-api.json'), '{"keep": 1}\n');

        // Act
        const code = run({ args: [join(root, 'run1')], repoRoot: root });

        // Assert
        expect(code).toBe(0);
        expect(readdirSync(join(root, 'test-durations')).sort()).toEqual([
            'apps-api.json',
            'apps-web.json'
        ]);
        expect(
            JSON.parse(readFileSync(join(root, 'test-durations', 'apps-web.json'), 'utf8'))
        ).toEqual({ 'test/a.test.ts': 40 });
        expect(readFileSync(join(root, 'test-durations', 'apps-api.json'), 'utf8')).toBe(
            '{"keep": 1}\n'
        );
    });

    it('writes the totalMs weights from a CSV that carries them', () => {
        // Arrange
        root = mkdtempSync(join(tmpdir(), 'build-durations-'));
        const runDir = join(root, 'run1', 'vitest-report-test-unit-2');
        mkdirSync(runDir, { recursive: true });
        writeFileSync(
            join(runDir, 'durations.csv'),
            'package,file,durationMs,tests,status,totalMs\napps/web,test/a.test.ts,40,1,passed,3100\n'
        );

        // Act
        const code = run({ args: [join(root, 'run1')], repoRoot: root });

        // Assert
        expect(code).toBe(0);
        expect(
            JSON.parse(readFileSync(join(root, 'test-durations', 'apps-web.json'), 'utf8'))
        ).toEqual({ 'test/a.test.ts': 3100 });
    });

    it('writes --suite integration under test-durations/integration and leaves unit files alone', () => {
        // Arrange: an integration leg's report for the same package a unit file exists for
        root = mkdtempSync(join(tmpdir(), 'build-durations-'));
        const runDir = join(root, 'run1', 'vitest-report-test-integration-3');
        mkdirSync(runDir, { recursive: true });
        writeFileSync(
            join(runDir, 'durations.csv'),
            'package,file,durationMs,tests,status\napps/api,test/integration/a.test.ts,9000,4,passed\n'
        );
        mkdirSync(join(root, 'test-durations'));
        writeFileSync(join(root, 'test-durations', 'apps-api.json'), '{"test/u.test.ts": 3}\n');

        // Act
        const code = run({
            args: [join(root, 'run1'), '--suite', 'integration'],
            repoRoot: root
        });

        // Assert
        expect(code).toBe(0);
        expect(
            JSON.parse(
                readFileSync(join(root, 'test-durations', 'integration', 'apps-api.json'), 'utf8')
            )
        ).toEqual({ 'test/integration/a.test.ts': 9000 });
        expect(readFileSync(join(root, 'test-durations', 'apps-api.json'), 'utf8')).toBe(
            '{"test/u.test.ts": 3}\n'
        );
    });

    /** A temp repo with one integration report, for the --suite validation cases. */
    const suiteFixture = (): { readonly repo: string; readonly runDir: string } => {
        const repo = mkdtempSync(join(tmpdir(), 'build-durations-'));
        const runDir = join(repo, 'run1');
        mkdirSync(join(runDir, 'vitest-report-test-integration-1'), { recursive: true });
        writeFileSync(
            join(runDir, 'vitest-report-test-integration-1', 'durations.csv'),
            'package,file,durationMs,tests,status\napps/api,test/integration/a.test.ts,900,1,passed\n'
        );
        return { repo, runDir };
    };

    it('rejects an unknown --suite with a validation error and writes nothing', () => {
        // Arrange: a real run dir, so only the --suite validation can stop the run
        const { repo, runDir } = suiteFixture();
        root = repo;

        // Act + Assert
        expect(() => run({ args: [runDir, '--suite', 'e2e'], repoRoot: repo })).toThrow(
            /Invalid option: expected one of [^\n]*unit[^\n]*integration/
        );
        expect(existsSync(join(repo, 'test-durations'))).toBe(false);
    });

    it.each(['unit', 'integration'])('accepts --suite %s on the same fixture', (suite) => {
        // Arrange
        const { repo, runDir } = suiteFixture();
        root = repo;

        // Act
        const code = run({ args: [runDir, '--suite', suite], repoRoot: repo });

        // Assert
        expect(code).toBe(0);
        const dir =
            suite === 'unit'
                ? join(repo, 'test-durations')
                : join(repo, 'test-durations', 'integration');
        expect(JSON.parse(readFileSync(join(dir, 'apps-api.json'), 'utf8'))).toEqual({
            'test/integration/a.test.ts': 900
        });
    });

    it('exits 2 without run directories', () => {
        expect(run({ args: [], repoRoot: '/nonexistent' })).toBe(2);
    });
});
