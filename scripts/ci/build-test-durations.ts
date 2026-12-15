/**
 * Builds `test-durations/<package>.json` from the `durations.csv` files that the unit
 * shards upload as `vitest-report-test-unit-<n>` artifacts, and
 * `test-durations/integration/<package>.json` from the integration legs'
 * `vitest-report-test-integration-<n>` artifacts (HOS-2799 F9, T-9.2).
 *
 * Usage:
 *   pnpm exec tsx scripts/ci/build-test-durations.ts <run-dir> [<run-dir> ...] \
 *     [--max-samples 5] [--suite unit|integration]
 *
 * - **One suite per invocation.** `--suite` (default `unit`) only picks the output
 *   directory: the caller passes run directories holding that suite's reports alone
 *   (`scripts/ci/fetch-test-durations.sh <dir> <runs> <suite>`). The suites never share
 *   a file, because a package's unit and integration files share one vitest root and
 *   weigh orders of magnitude apart, and the package median is the fallback weight.
 *
 * - **One directory per CI run**, newest first. Every `durations.csv` under it (any depth)
 *   counts as that run's data; the five shards of one run never share a file.
 * - **A turbo cache hit writes no report**, so a run only carries the packages that
 *   missed the cache. Samples are therefore collected per package: a package takes its
 *   rows from the newest `--max-samples` runs that have it, and a file's duration is the
 *   median of its samples.
 * - **A package with no rows in any run keeps its current file untouched.** A package
 *   with rows gets its file rewritten, so deleted test files drop out.
 *
 * Output keys are paths relative to the package (the CSV's `file` column) and values
 * are whole milliseconds, sorted by key so the diff of a refresh stays readable.
 *
 * ## The weight is the file's full cost (HOS-2884)
 *
 * A row's weight is its `totalMs` (prepare + environment + setup files + collection +
 * run, see `scripts/ci/vitest-file-cost-reporter.ts`), not its `durationMs` (the tests
 * only). In CI the tests were 1-22% of the big packages' phase time, so a durationMs
 * plan balanced a small, noisy slice of the cost. Reports written before the cost
 * reporter carry no `totalMs`: a package uses `totalMs` as soon as one of its selected
 * runs carries it, and then drops the rows without it, so one package is never weighed
 * in two units. A package none of whose runs carries it keeps `durationMs`.
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import {
    DURATION_SUITES,
    type DurationSuite,
    durationsDirFor,
    median
} from '../../vitest.duration-sequencer';

/** One measured file from one run. */
export interface DurationRow {
    readonly package: string;
    readonly file: string;
    /** Tests only (`endTime - startTime`). */
    readonly durationMs: number;
    /** Full cost of the file; absent in reports older than the cost reporter. */
    readonly totalMs?: number;
}

/** One hour: no unit file comes near it, so anything above is not a real measurement. */
const MAX_DURATION_MS = 3_600_000;

/**
 * The artifacts are inputs from CI runs, so every cell is validated before use. The
 * package becomes an output file name, so it must be a workspace directory
 * (`apps/<name>` or `packages/<name>`), never a path that could leave
 * `test-durations/`.
 */
const rowSchema = z.object({
    package: z.string().regex(/^(apps|packages)\/[a-z0-9][a-z0-9-]*$/),
    file: z
        .string()
        .min(1)
        .max(300)
        .regex(/^[\w@.()[\]+-][\w@.()[\]/+ -]*$/)
        .refine((path) => !path.split('/').includes('..'), 'no ".." segments'),
    durationMs: z.coerce.number().finite().nonnegative().max(MAX_DURATION_MS),
    totalMs: z.preprocess(
        (value) => (value === undefined || value === '' ? undefined : value),
        z.coerce.number().finite().nonnegative().max(MAX_DURATION_MS).optional()
    )
});

/**
 * Parses one `durations.csv` (header `package,file,durationMs,tests,status[,totalMs]`).
 * Cells never contain commas or quotes (they are repo paths and numbers), as written by
 * `summarize-vitest-reports.ts`. A row that fails validation is dropped and counted,
 * so one bad artifact cannot block the refresh. The `totalMs` column is optional: an
 * older CSV has none, and an empty cell means the cost was not measured.
 *
 * @param input.csv - File contents
 * @returns The valid rows and how many were rejected
 * @throws Error when the header lacks a required column
 */
export function parseDurationsCsv({ csv }: { readonly csv: string }): {
    readonly rows: readonly DurationRow[];
    readonly rejected: number;
} {
    const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '');
    const header = lines[0]?.split(',') ?? [];
    const col = (name: string): number => {
        const index = header.indexOf(name);
        if (index < 0) throw new Error(`durations.csv has no "${name}" column`);
        return index;
    };
    const [pkg, file, ms] = [col('package'), col('file'), col('durationMs')];
    const total = header.indexOf('totalMs');
    const rows: DurationRow[] = [];
    let rejected = 0;
    for (const line of lines.slice(1)) {
        const cells = line.split(',');
        const parsed = rowSchema.safeParse({
            package: cells[pkg],
            file: cells[file],
            durationMs: cells[ms],
            totalMs: total >= 0 ? cells[total] : undefined
        });
        if (!parsed.success) {
            rejected++;
            continue;
        }
        const { totalMs, ...row } = parsed.data;
        rows.push(totalMs === undefined ? row : { ...row, totalMs });
    }
    return { rows, rejected };
}

/**
 * Computes per-package, per-file median weights. The weight is `totalMs` for a package
 * whose selected runs carry it (rows without it are then dropped) and `durationMs`
 * otherwise; see the file header.
 *
 * @param input.runs - Rows per run, newest run first
 * @param input.maxSamples - How many runs per package to use at most
 * @returns Package → (file → median ms, rounded)
 */
export function buildDurations({
    runs,
    maxSamples
}: {
    readonly runs: readonly (readonly DurationRow[])[];
    readonly maxSamples: number;
}): ReadonlyMap<string, Readonly<Record<string, number>>> {
    const selected = new Map<string, DurationRow[]>();
    const used = new Map<string, number>();
    for (const rows of runs) {
        const packagesInRun = new Set(rows.map((row) => row.package));
        for (const pkg of packagesInRun) {
            const count = used.get(pkg) ?? 0;
            if (count >= maxSamples) continue;
            used.set(pkg, count + 1);
            const kept = selected.get(pkg) ?? [];
            selected.set(pkg, kept);
            kept.push(...rows.filter((row) => row.package === pkg));
        }
    }
    const samples = new Map<string, Map<string, number[]>>();
    for (const [pkg, rows] of selected) {
        const byTotal = rows.some((row) => row.totalMs !== undefined);
        const files = new Map<string, number[]>();
        samples.set(pkg, files);
        for (const row of rows) {
            const weight = byTotal ? row.totalMs : row.durationMs;
            if (weight === undefined) continue;
            files.set(row.file, [...(files.get(row.file) ?? []), weight]);
        }
    }
    const result = new Map<string, Record<string, number>>();
    for (const [pkg, files] of [...samples].sort(([a], [b]) => (a < b ? -1 : 1))) {
        const entries = [...files]
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([file, values]) => [file, Math.round(median({ values }) ?? 0)] as const);
        result.set(pkg, Object.fromEntries(entries));
    }
    return result;
}

/**
 * File name of a package's durations file (`apps/web` → `apps-web.json`).
 *
 * @param input.pkg - Package directory relative to the repo root
 */
export function durationsFileName({ pkg }: { readonly pkg: string }): string {
    return `${pkg.split('/').filter(Boolean).join('-')}.json`;
}

function findCsvs({ dir }: { readonly dir: string }): string[] {
    const found: string[] = [];
    for (const name of readdirSync(dir).sort()) {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) found.push(...findCsvs({ dir: path }));
        else if (name === 'durations.csv') found.push(path);
    }
    return found;
}

/**
 * CLI entry point.
 *
 * @param input.args - Arguments after the script path
 * @param input.repoRoot - Where `test-durations/` lives
 * @returns Process exit code
 */
export function run({
    args,
    repoRoot
}: {
    readonly args: readonly string[];
    readonly repoRoot: string;
}): number {
    const dirs: string[] = [];
    let maxSamples = 5;
    let suite: DurationSuite = 'unit';
    for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? '';
        if (arg === '--max-samples') {
            maxSamples = z.coerce.number().int().positive().parse(args[++i]);
        } else if (arg === '--suite') {
            suite = z.enum(DURATION_SUITES).parse(args[++i]);
        } else {
            dirs.push(arg);
        }
    }
    if (dirs.length === 0) {
        process.stderr.write(
            'usage: build-test-durations.ts <run-dir>... [--max-samples N] [--suite unit|integration]\n'
        );
        return 2;
    }
    let rejected = 0;
    const runs = dirs.map((dir) =>
        findCsvs({ dir: resolve(dir) }).flatMap((path) => {
            const parsed = parseDurationsCsv({ csv: readFileSync(path, 'utf8') });
            rejected += parsed.rejected;
            return parsed.rows;
        })
    );
    if (rejected > 0) process.stderr.write(`rejected ${rejected} invalid row(s)\n`);
    const durations = buildDurations({ runs, maxSamples });
    const outDir = resolve(repoRoot, durationsDirFor({ suite }));
    mkdirSync(outDir, { recursive: true });
    for (const [pkg, files] of durations) {
        const path = join(outDir, durationsFileName({ pkg }));
        writeFileSync(path, `${JSON.stringify(files, null, 4)}\n`);
        process.stdout.write(`${path}: ${Object.keys(files).length} files\n`);
    }
    if (durations.size === 0) process.stdout.write('no duration rows found; nothing written\n');
    return 0;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exitCode = run({
        args: process.argv.slice(2),
        repoRoot: resolve(import.meta.dirname, '../..')
    });
}
