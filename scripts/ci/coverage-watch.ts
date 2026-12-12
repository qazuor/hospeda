/**
 * @file coverage-watch.ts
 * @description HOS-2810 (F9, T-9.4). Weekly coverage watch: compares the merged
 * per-package line coverage of a `staging` CI run with the F0 baseline
 * (`scripts/ci/coverage-baseline.json`) and says which packages are a problem.
 *
 * ## Verdicts (one per package, first match wins)
 *
 * - `missing`: the baseline lists the package but the run produced no summary
 *   for it. A problem, never silently ok: a shard cut by its timeout makes a
 *   package vanish from the merge, and "no data" must not read as "no change".
 * - `below_floor`: lines % is under the package floor (the same floor the
 *   `Coverage Threshold` job enforces).
 * - `dropped`: lines % is MORE than {@link DROP_TOLERANCE_PT} under the baseline.
 *   A drop of exactly 0.5 pt is still `ok`. The comparison runs on thousandths
 *   of a point so float noise (95.57 - 95.07 = 0.5000000000000071) cannot flip it.
 * - `ok`: none of the above.
 * - `new`: a summary with no baseline entry. Informational, not a problem.
 *
 * ## Usage
 *
 * `pnpm exec tsx scripts/ci/coverage-watch.ts <merged-dir> [--baseline <file>] [--report-file <file>]`
 *
 * `<merged-dir>` is the output of `scripts/ci/merge-coverage.mjs`
 * (`<pkg-path>/coverage/coverage-summary.json`). The Markdown report goes to
 * stdout, to the step summary file when `GITHUB_STEP_SUMMARY` is set, and to
 * `--report-file` when given.
 * Exit 0: nothing to report. Exit 1: a package is below floor, dropped or
 * missing. Exit 2: bad usage or unreadable input (never a coverage verdict).
 */

import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { z } from 'zod';

/** A package may sit this many points under its baseline before it counts as dropped. */
export const DROP_TOLERANCE_PT = 0.5;

const DEFAULT_BASELINE_PATH = resolve(import.meta.dirname, 'coverage-baseline.json');

/** Percentage in [0, 100]. */
const PctSchema = z.number().min(0).max(100);

/** Shape of `coverage-baseline.json`. */
export const BaselineSchema = z.object({
    source: z.object({
        runId: z.number().int().positive(),
        branch: z.string().min(1),
        date: z.string().min(1),
        note: z.string().optional()
    }),
    packages: z.record(z.string().min(1), z.object({ lines: PctSchema, floor: PctSchema }))
});

/** A parsed coverage baseline. */
export type Baseline = z.infer<typeof BaselineSchema>;

/** Verdict of one package. */
export type CoverageVerdictKind = 'ok' | 'below_floor' | 'dropped' | 'missing' | 'new';

/** One package's verdict with the numbers it was decided on. */
export interface PackageVerdict {
    readonly pkg: string;
    readonly verdict: CoverageVerdictKind;
    /** Lines % measured in this run; `null` when the package is `missing`. */
    readonly current: number | null;
    /** Baseline lines %; `null` when the package is `new`. */
    readonly baseline: number | null;
    /** Floor; `null` when the package is `new`. */
    readonly floor: number | null;
    /** `current - baseline` in points; `null` when either side is absent. */
    readonly delta: number | null;
}

/** Verdicts, problems first. */
export interface CoverageEvaluation {
    readonly verdicts: readonly PackageVerdict[];
    /** True when any package is `below_floor`, `dropped` or `missing`. */
    readonly hasProblems: boolean;
}

const PROBLEM_KINDS: ReadonlySet<CoverageVerdictKind> = new Set([
    'below_floor',
    'dropped',
    'missing'
]);
const SORT_RANK: Readonly<Record<CoverageVerdictKind, number>> = {
    missing: 0,
    below_floor: 1,
    dropped: 2,
    new: 3,
    ok: 4
};

const EvaluateInputSchema = z.object({
    summaries: z.record(z.string(), PctSchema),
    baseline: BaselineSchema
});

/**
 * Decide a verdict for every package in the baseline and every measured package.
 *
 * @param input.summaries - Lines % per workspace-relative package path.
 * @param input.baseline - The parsed baseline.
 * @returns Verdicts sorted problems first, then by package path.
 */
export function evaluateCoverage(input: {
    readonly summaries: Readonly<Record<string, number>>;
    readonly baseline: Baseline;
}): CoverageEvaluation {
    const { summaries, baseline } = EvaluateInputSchema.parse(input);
    const verdicts: PackageVerdict[] = [];

    for (const [pkg, ref] of Object.entries(baseline.packages)) {
        const current = summaries[pkg];
        if (current === undefined) {
            verdicts.push({
                pkg,
                verdict: 'missing',
                current: null,
                baseline: ref.lines,
                floor: ref.floor,
                delta: null
            });
            continue;
        }
        // Thousandths of a point: integer comparison, immune to float noise.
        const dropMilli = Math.round((ref.lines - current) * 1000);
        let verdict: CoverageVerdictKind = 'ok';
        if (current < ref.floor) verdict = 'below_floor';
        else if (dropMilli > DROP_TOLERANCE_PT * 1000) verdict = 'dropped';
        verdicts.push({
            pkg,
            verdict,
            current,
            baseline: ref.lines,
            floor: ref.floor,
            delta: dropMilli === 0 ? 0 : -dropMilli / 1000
        });
    }

    for (const [pkg, current] of Object.entries(summaries)) {
        if (pkg in baseline.packages) continue;
        verdicts.push({
            pkg,
            verdict: 'new',
            current,
            baseline: null,
            floor: null,
            delta: null
        });
    }

    verdicts.sort(
        (a, b) => SORT_RANK[a.verdict] - SORT_RANK[b.verdict] || a.pkg.localeCompare(b.pkg)
    );
    return { verdicts, hasProblems: verdicts.some((v) => PROBLEM_KINDS.has(v.verdict)) };
}

const fmt = (value: number | null): string => (value === null ? 'n/a' : value.toFixed(2));
const fmtDelta = (value: number | null): string =>
    value === null ? 'n/a' : `${value > 0 ? '+' : ''}${value.toFixed(2)}`;

/**
 * Render the evaluation as a Markdown report (a step summary and a Linear comment).
 *
 * @param input.evaluation - Result of {@link evaluateCoverage}.
 * @param input.baseline - The baseline the run was compared with.
 * @returns Markdown text, with a table of every package.
 */
export function renderReport(input: {
    readonly evaluation: CoverageEvaluation;
    readonly baseline: Baseline;
}): string {
    const { evaluation, baseline } = input;
    const { source } = baseline;
    const problems = evaluation.verdicts.filter((v) => PROBLEM_KINDS.has(v.verdict));
    const lines: string[] = [
        '## Coverage watch (staging)',
        '',
        `Baseline: run ${source.runId} on \`${source.branch}\`, ${source.date}. A package is flagged when it is below its floor, more than ${DROP_TOLERANCE_PT} pt under its baseline, or has no coverage data.`,
        ''
    ];

    if (problems.length === 0) {
        lines.push('Result: no regressions.', '');
    } else {
        lines.push(`Result: ${problems.length} package(s) need attention.`, '');
        for (const p of problems) {
            if (p.verdict === 'missing') {
                lines.push(
                    `- \`${p.pkg}\`: MISSING. No coverage summary in this run (baseline ${fmt(p.baseline)}%). A shard was probably cut or did not upload.`
                );
            } else if (p.verdict === 'below_floor') {
                lines.push(
                    `- \`${p.pkg}\`: BELOW FLOOR. ${fmt(p.current)}% is under the ${fmt(p.floor)}% floor (baseline ${fmt(p.baseline)}%).`
                );
            } else {
                lines.push(
                    `- \`${p.pkg}\`: DROPPED. ${fmt(p.current)}% vs baseline ${fmt(p.baseline)}% (${fmtDelta(p.delta)} pt).`
                );
            }
        }
        lines.push('');
    }

    lines.push(
        '| Package | Verdict | Lines % | Baseline % | Delta (pt) | Floor % |',
        '|---|---|---|---|---|---|'
    );
    for (const v of evaluation.verdicts) {
        lines.push(
            `| \`${v.pkg}\` | ${v.verdict} | ${fmt(v.current)} | ${fmt(v.baseline)} | ${fmtDelta(v.delta)} | ${fmt(v.floor)} |`
        );
    }
    lines.push('');
    return lines.join('\n');
}

const SummaryFileSchema = z.object({
    total: z.object({ lines: z.object({ pct: PctSchema }) })
});

/**
 * Read every `<pkg-path>/coverage/coverage-summary.json` under a merged dir.
 *
 * @param input.dir - Output directory of `merge-coverage.mjs`.
 * @returns Lines % per workspace-relative package path.
 * @throws When the directory is unreadable or a summary has no valid `total.lines.pct`.
 */
export function readSummaries(input: { readonly dir: string }): Record<string, number> {
    const result: Record<string, number> = {};
    const walk = (current: string): void => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
            const full = join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile() && entry.name === 'coverage-summary.json') {
                const pkg = dirname(dirname(relative(input.dir, full)));
                const parsed = SummaryFileSchema.parse(JSON.parse(readFileSync(full, 'utf-8')));
                result[pkg] = parsed.total.lines.pct;
            }
        }
    };
    walk(input.dir);
    return result;
}

/**
 * CLI entry point.
 *
 * @param input.args - Arguments after the script name.
 * @returns Process exit code: 0 clean, 1 regression found, 2 usage or input error.
 */
export function run(input: { readonly args: readonly string[] }): number {
    const positional: string[] = [];
    let baselinePath = DEFAULT_BASELINE_PATH;
    let reportFile: string | undefined;
    for (let i = 0; i < input.args.length; i++) {
        const arg = input.args[i] as string;
        if (arg === '--baseline') baselinePath = resolve(input.args[++i] ?? '');
        else if (arg === '--report-file') reportFile = resolve(input.args[++i] ?? '');
        else positional.push(arg);
    }
    const dir = positional[0];
    if (!dir || positional.length !== 1 || !existsSync(dir)) {
        console.error(
            'Usage: coverage-watch.ts <merged-dir> [--baseline <file>] [--report-file <file>] (merged-dir must exist)'
        );
        return 2;
    }

    try {
        const baseline = BaselineSchema.parse(JSON.parse(readFileSync(baselinePath, 'utf-8')));
        const summaries = readSummaries({ dir });
        const evaluation = evaluateCoverage({ summaries, baseline });
        const report = renderReport({ evaluation, baseline });
        console.log(report);
        if (reportFile) writeFileSync(reportFile, report);
        // biome-ignore lint/suspicious/noUndeclaredEnvVars: runner-provided file path, not a turbo task input
        const stepSummary = process.env.GITHUB_STEP_SUMMARY;
        if (stepSummary) appendFileSync(stepSummary, report);
        return evaluation.hasProblems ? 1 : 0;
    } catch (error) {
        console.error(`coverage-watch: ${error instanceof Error ? error.message : String(error)}`);
        return 2;
    }
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exit(run({ args: process.argv.slice(2) }));
}
