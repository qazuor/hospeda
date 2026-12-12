/**
 * Builds `test-durations/<package>.json` from the `durations.csv` files that the unit
 * shards upload as `vitest-report-test-unit-<n>` artifacts (HOS-2799 F9, T-9.2).
 *
 * Usage:
 *   pnpm exec tsx scripts/ci/build-test-durations.ts <run-dir> [<run-dir> ...] [--max-samples 5]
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
 */
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { z } from 'zod';
import { median, TEST_DURATIONS_DIR } from '../../vitest.duration-sequencer';

/** One measured file from one run. */
export interface DurationRow {
    readonly package: string;
    readonly file: string;
    readonly durationMs: number;
}

const rowSchema = z.object({
    package: z.string().min(1),
    file: z.string().min(1),
    durationMs: z.coerce.number().nonnegative()
});

/**
 * Parses one `durations.csv` (header `package,file,durationMs,tests,status`). Cells
 * never contain commas or quotes (they are repo paths and numbers), as written by
 * `summarize-vitest-reports.ts`.
 *
 * @param input.csv - File contents
 * @returns The rows
 * @throws Error when the header lacks a required column or a row is malformed
 */
export function parseDurationsCsv({ csv }: { readonly csv: string }): readonly DurationRow[] {
    const lines = csv.split(/\r?\n/).filter((line) => line.trim() !== '');
    const header = lines[0]?.split(',') ?? [];
    const col = (name: string): number => {
        const index = header.indexOf(name);
        if (index < 0) throw new Error(`durations.csv has no "${name}" column`);
        return index;
    };
    const [pkg, file, ms] = [col('package'), col('file'), col('durationMs')];
    return lines.slice(1).map((line) => {
        const cells = line.split(',');
        return rowSchema.parse({ package: cells[pkg], file: cells[file], durationMs: cells[ms] });
    });
}

/**
 * Computes per-package, per-file median durations.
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
    const samples = new Map<string, Map<string, number[]>>();
    const used = new Map<string, number>();
    for (const rows of runs) {
        const packagesInRun = new Set(rows.map((row) => row.package));
        for (const pkg of packagesInRun) {
            const count = used.get(pkg) ?? 0;
            if (count >= maxSamples) continue;
            used.set(pkg, count + 1);
            const files = samples.get(pkg) ?? new Map<string, number[]>();
            samples.set(pkg, files);
            for (const row of rows) {
                if (row.package !== pkg) continue;
                files.set(row.file, [...(files.get(row.file) ?? []), row.durationMs]);
            }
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
    for (let i = 0; i < args.length; i++) {
        const arg = args[i] ?? '';
        if (arg === '--max-samples') {
            maxSamples = z.coerce.number().int().positive().parse(args[++i]);
        } else {
            dirs.push(arg);
        }
    }
    if (dirs.length === 0) {
        process.stderr.write('usage: build-test-durations.ts <run-dir>... [--max-samples N]\n');
        return 2;
    }
    const runs = dirs.map((dir) =>
        findCsvs({ dir: resolve(dir) }).flatMap((path) =>
            parseDurationsCsv({ csv: readFileSync(path, 'utf8') })
        )
    );
    const durations = buildDurations({ runs, maxSamples });
    const outDir = resolve(repoRoot, TEST_DURATIONS_DIR);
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
