/**
 * @file summarize-vitest-reports.ts
 * @description HOS-2801 (F0, T-0.1). Turns the per-package vitest JSON reports of
 * one CI job into a "slowest files" table for the job's step summary plus a
 * `durations.csv`, so per-file wall time is measured instead of rebuilt from log
 * timestamps.
 *
 * ## Input layout
 *
 * Run from the workspace root. Reports are looked up at:
 *
 *   - `apps/<name>/.vitest-report/*.json`
 *   - `packages/<name>/.vitest-report/*.json`
 *   - `.vitest-report/*.json` (root-level reports, e.g. `scripts.json`; the
 *     package is named after the file)
 *
 * A package whose `test` task was a turbo cache hit produced no report, and a
 * package with `--passWithNoTests` produced one with zero files. Neither adds a
 * row; the zero-file reports are counted in the summary so the gap is visible.
 *
 * ## Usage
 *
 * `tsx scripts/ci/summarize-vitest-reports.ts [rootDir] [--top 20] [--title <text>]`
 *
 * The table is appended to `$GITHUB_STEP_SUMMARY` when set, otherwise printed.
 * `durations.csv` is written to `<rootDir>/.vitest-report/durations.csv`, which
 * the artifact upload step already covers.
 *
 * ## Two durations per file (HOS-2884)
 *
 * - `durationMs` is the JSON report's `endTime - startTime`: the tests only.
 * - `totalMs` is the file's full cost (prepare, environment, setup files, collection,
 *   run), read from `file-costs.json`, which `scripts/ci/vitest-file-cost-reporter.ts`
 *   writes next to the JSON report. It is empty when that file is absent or does not
 *   name the file. The duration-balanced shards weigh files by `totalMs`
 *   (`scripts/ci/build-test-durations.ts`); `durationMs` stays for the table.
 */

import {
    appendFileSync,
    existsSync,
    mkdirSync,
    readdirSync,
    readFileSync,
    writeFileSync
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { FILE_COSTS_NAME } from './vitest-file-cost-reporter.js';

/** One test file's measured result. */
export interface FileDuration {
    readonly package: string;
    readonly file: string;
    /** Tests only: the JSON report's `endTime - startTime`. */
    readonly durationMs: number;
    /** Full cost from `file-costs.json`; `undefined` when not measured. */
    readonly totalMs?: number;
    readonly tests: number;
    readonly status: string;
}

/** A parsed report: its package and the files it measured. */
export interface ParsedReport {
    readonly package: string;
    readonly files: readonly FileDuration[];
}

/** Minimal shape of a vitest JSON (jest-like) report that this tool reads. */
interface RawReport {
    readonly testResults?: readonly {
        readonly name?: string;
        readonly status?: string;
        readonly startTime?: number;
        readonly endTime?: number;
        readonly assertionResults?: readonly unknown[];
    }[];
}

const REPORT_DIR = '.vitest-report';
const CSV_NAME = 'durations.csv';

/**
 * Parses one vitest JSON report.
 *
 * @param input.packageName - Workspace-relative package path (`apps/api`) or a label
 * @param input.json - Raw report text
 * @param input.costs - Full cost per absolute file path (`file-costs.json`), if any
 * @returns The package and one row per test file; unparseable input yields no files
 */
export function parseReport({
    packageName,
    json,
    costs = {}
}: {
    readonly packageName: string;
    readonly json: string;
    readonly costs?: Readonly<Record<string, number>>;
}): ParsedReport {
    let raw: RawReport;
    try {
        raw = JSON.parse(json) as RawReport;
    } catch {
        return { package: packageName, files: [] };
    }
    const files: FileDuration[] = [];
    for (const result of raw.testResults ?? []) {
        if (typeof result.name !== 'string') continue;
        const durationMs = Math.max(0, (result.endTime ?? 0) - (result.startTime ?? 0));
        const marker = `${packageName}/`;
        const at = result.name.lastIndexOf(marker);
        const cost = costs[result.name];
        files.push({
            package: packageName,
            file: at >= 0 ? result.name.slice(at + marker.length) : result.name,
            durationMs: Math.round(durationMs),
            ...(typeof cost === 'number' && Number.isFinite(cost) && cost >= 0
                ? { totalMs: Math.round(cost) }
                : {}),
            tests: result.assertionResults?.length ?? 0,
            status: result.status ?? 'unknown'
        });
    }
    return { package: packageName, files };
}

/**
 * Finds every report under a workspace root.
 *
 * @param input.rootDir - Workspace root
 * @returns `{ package, path }` per report file, sorted by package then path
 */
export function findReports({
    rootDir
}: {
    readonly rootDir: string;
}): readonly { readonly package: string; readonly path: string }[] {
    const found: { package: string; path: string }[] = [];
    const jsonIn = (dir: string): string[] =>
        existsSync(dir)
            ? readdirSync(dir)
                  .filter((f) => f.endsWith('.json') && f !== FILE_COSTS_NAME)
                  .sort()
            : [];

    for (const group of ['apps', 'packages']) {
        const groupDir = join(rootDir, group);
        if (!existsSync(groupDir)) continue;
        for (const name of readdirSync(groupDir).sort()) {
            const dir = join(groupDir, name, REPORT_DIR);
            for (const f of jsonIn(dir)) {
                found.push({ package: `${group}/${name}`, path: join(dir, f) });
            }
        }
    }
    const rootReports = join(rootDir, REPORT_DIR);
    for (const f of jsonIn(rootReports)) {
        found.push({ package: basename(f, '.json'), path: join(rootReports, f) });
    }
    return found;
}

/**
 * Returns the rows ordered slowest first, cut to `top`.
 *
 * @param input.rows - All measured files
 * @param input.top - How many to keep
 */
export function slowestFiles({
    rows,
    top
}: {
    readonly rows: readonly FileDuration[];
    readonly top: number;
}): readonly FileDuration[] {
    return [...rows]
        .sort((a, b) => b.durationMs - a.durationMs || a.file.localeCompare(b.file))
        .slice(0, top);
}

function csvCell(value: string | number): string {
    const text = String(value);
    return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * Renders `package,file,durationMs,tests,status,totalMs` rows, header included.
 * `totalMs` is last so readers that pick columns by name keep working, and empty when
 * the file's full cost was not measured.
 *
 * @param input.rows - Rows to render, in the given order
 */
export function toCsv({ rows }: { readonly rows: readonly FileDuration[] }): string {
    const lines = ['package,file,durationMs,tests,status,totalMs'];
    for (const r of rows) {
        lines.push(
            [r.package, r.file, r.durationMs, r.tests, r.status, r.totalMs ?? '']
                .map(csvCell)
                .join(',')
        );
    }
    return `${lines.join('\n')}\n`;
}

/**
 * Reads the `file-costs.json` next to a report. Absent or malformed yields `{}`: the
 * summary is observability and must never fail on it.
 *
 * @param input.reportPath - Path of a JSON report
 * @returns Full cost per absolute file path
 */
export function readFileCosts({
    reportPath
}: {
    readonly reportPath: string;
}): Readonly<Record<string, number>> {
    const path = join(dirname(reportPath), FILE_COSTS_NAME);
    if (!existsSync(path)) return {};
    try {
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
        return Object.fromEntries(
            Object.entries(parsed).filter(
                (entry): entry is [string, number] => typeof entry[1] === 'number'
            )
        );
    } catch {
        return {};
    }
}

/**
 * Renders the markdown block for the job step summary.
 *
 * @param input.rows - All measured files
 * @param input.emptyReports - Reports that held zero files
 * @param input.top - Table length
 * @param input.title - Heading text
 */
export function toMarkdown({
    rows,
    emptyReports,
    top,
    title
}: {
    readonly rows: readonly FileDuration[];
    readonly emptyReports: number;
    readonly top: number;
    readonly title: string;
}): string {
    const failed = rows.filter((r) => r.status === 'failed').length;
    const totalMs = rows.reduce((sum, r) => sum + r.durationMs, 0);
    const out = [
        `### ${title}`,
        '',
        `${rows.length} test file(s), ${(totalMs / 1000).toFixed(1)} s summed file time, ${failed} failed file(s), ${emptyReports} report(s) with no files (cached or empty).`,
        ''
    ];
    if (rows.length === 0) {
        out.push('No per-file data: every package was a cache hit or ran no tests.', '');
        return out.join('\n');
    }
    out.push(`Top ${Math.min(top, rows.length)} slowest files:`, '');
    out.push(
        '| # | Package | File | Duration (s) | Tests | Status |',
        '|---|---|---|---:|---:|---|'
    );
    slowestFiles({ rows, top }).forEach((r, i) => {
        out.push(
            `| ${i + 1} | ${r.package} | ${r.file} | ${(r.durationMs / 1000).toFixed(2)} | ${r.tests} | ${r.status} |`
        );
    });
    out.push('');
    return out.join('\n');
}

/**
 * Summarizes every report under `rootDir`. Writes nothing.
 *
 * @param input.rootDir - Workspace root
 * @param input.top - Table length
 * @param input.title - Heading text
 * @returns All rows (slowest first), the markdown block and the csv text
 */
export function summarize({
    rootDir,
    top,
    title
}: {
    readonly rootDir: string;
    readonly top: number;
    readonly title: string;
}): { readonly rows: readonly FileDuration[]; readonly markdown: string; readonly csv: string } {
    const rows: FileDuration[] = [];
    let emptyReports = 0;
    for (const report of findReports({ rootDir })) {
        const parsed = parseReport({
            packageName: report.package,
            json: readFileSync(report.path, 'utf8'),
            costs: readFileCosts({ reportPath: report.path })
        });
        if (parsed.files.length === 0) emptyReports += 1;
        rows.push(...parsed.files);
    }
    const ordered = slowestFiles({ rows, top: rows.length });
    return {
        rows: ordered,
        markdown: toMarkdown({ rows, emptyReports, top, title }),
        csv: toCsv({ rows: ordered })
    };
}

function readFlag({
    args,
    name,
    fallback
}: {
    readonly args: readonly string[];
    readonly name: string;
    readonly fallback: string;
}): string {
    const at = args.indexOf(name);
    return at >= 0 && args[at + 1] ? (args[at + 1] as string) : fallback;
}

/**
 * CLI entry. Never fails the job: a summary is observability, not a gate, so
 * any unexpected error (fs, bad flags) is logged as a warning and the code stays 0.
 *
 * @param input.args - Arguments after the script name
 * @returns The process exit code
 */
export function run({ args }: { readonly args: readonly string[] }): number {
    const rootDir = args[0] && !args[0].startsWith('--') ? args[0] : '.';
    const top = Number(readFlag({ args, name: '--top', fallback: '20' })) || 20;
    const title = readFlag({ args, name: '--title', fallback: 'Slowest test files' });
    try {
        const { markdown, csv } = summarize({ rootDir, top, title });

        mkdirSync(join(rootDir, REPORT_DIR), { recursive: true });
        writeFileSync(join(rootDir, REPORT_DIR, CSV_NAME), csv);
        // biome-ignore lint/suspicious/noUndeclaredEnvVars: runner-provided file path, not a turbo task input
        const summaryPath = process.env['GITHUB_STEP_SUMMARY'];
        if (summaryPath) appendFileSync(summaryPath, `${markdown}\n`);
        else console.log(markdown);
    } catch (error) {
        // A summary is observability, not a gate: an unexpected fs error warns and
        // leaves the job's own result alone.
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`summarize-vitest-reports: skipped, ${reason}`);
    }
    return 0;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exit(run({ args: process.argv.slice(2) }));
}
