/**
 * @file aggregate-flake-reports.ts
 * @description HOS-2803 (HOS-2799 phase 2, T-2.9). The two halves of the flake-hunt
 * report (`.github/workflows/flake-hunt.yml`):
 *
 * 1. `summarize` runs inside each attempt. It reads that attempt's vitest JSON report
 *    and writes a SANITISED attempt summary: per test, its file, name and outcome.
 *    Failure messages, stack traces and console output are dropped on purpose. The
 *    repository is public, so (as in `ci.yml`, "Upload vitest reports") a raw report
 *    never leaves the runner: a failure message can echo an env value. The messages
 *    stay readable in the attempt's job log, which the default reporter prints.
 * 2. `aggregate` runs once, after every attempt. It merges the summaries into one
 *    per-test pass/fail table, writes it to the step summary and to
 *    `flake-report.json`, and decides the run.
 *
 * ## The run fails (exit 1) when any of these holds
 *
 * - a test failed in at least one attempt, or passed only after a `--retry`;
 * - a test file failed as a whole (it did not load, or a file-level hook threw);
 * - an attempt left no summary, wrote no report, wrote one that does not parse, ran
 *   0 tests, or exited non-zero without any failed test (an unhandled error);
 * - an attempt cannot prove its tests really ran: turbo's run summary does not show
 *   the test task as a cache MISS (a HIT would replay an earlier pass without running
 *   anything; no summary at all proves nothing);
 * - no test ran at all, across all attempts. Zero tests is a failure, never a pass.
 *
 * ## Usage
 *
 * `tsx scripts/ci/aggregate-flake-reports.ts summarize --attempt <n> --report <path>
 *   --package-dir <abs dir> --out <path> [--exit-code <n>] [--seed <n>]
 *   [--turbo-summary-dir <dir> --task-id <pkg#task>]`
 *
 * `tsx scripts/ci/aggregate-flake-reports.ts aggregate --dir <dir> --expected <n>
 *   --out <path>` (appends to `$GITHUB_STEP_SUMMARY` when set, prints otherwise)
 */

import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';

/** Pseudo test name for a file that failed as a whole. */
export const FILE_LEVEL_FAILURE = '(file-level failure: the file did not load, or a hook threw)';

/**
 * File name of one attempt summary inside the downloaded artifacts. The composite
 * action writes `attempt-$FH_ATTEMPT.json`; flake-hunt-workflow.test.ts pins the two.
 */
export const ATTEMPT_SUMMARY_FILE = /^attempt-\d+\.json$/;

/** How many rows the step summary shows before it lists only the unhealthy tests. */
const FULL_TABLE_MAX_ROWS = 200;

/** Minimal vitest JSON report shape this tool reads (unknown keys are stripped). */
const vitestReportSchema = z.object({
    success: z.boolean().optional(),
    testResults: z.array(
        z.object({
            name: z.string(),
            status: z.string(),
            assertionResults: z
                .array(
                    z.object({
                        ancestorTitles: z.array(z.string()).default([]),
                        title: z.string(),
                        status: z.string(),
                        failureMessages: z.array(z.unknown()).default([])
                    })
                )
                .default([])
        })
    )
});

const attemptTestSchema = z.object({
    file: z.string(),
    name: z.string(),
    status: z.enum(['passed', 'failed', 'skipped']),
    /** Passed only after at least one failed try (`--retry` > 0). */
    retried: z.boolean()
});

/** Sanitised result of one attempt; the only thing an attempt uploads. */
export const attemptSummarySchema = z.object({
    attempt: z.number().int().positive(),
    reportFound: z.boolean(),
    reportReadable: z.boolean(),
    exitCode: z.number().int().nullable(),
    success: z.boolean().nullable(),
    seed: z.string().nullable(),
    /** turbo's cache status for the test task (`MISS` = it executed), or null if unknown. */
    turboCacheStatus: z.string().nullable(),
    tests: z.array(attemptTestSchema)
});

/** The part of a `turbo run --summarize` file this tool reads. */
const turboRunSummarySchema = z.object({
    tasks: z.array(
        z.object({
            taskId: z.string(),
            cache: z.object({ status: z.string() })
        })
    )
});

/**
 * Finds the cache status of one task in `turbo run --summarize` output.
 *
 * @param input.summaryTexts - Content of every file in `.turbo/runs/`
 * @param input.taskId - The task, as turbo names it (`@repo/test-clock#test`)
 * @returns `MISS` when the task executed, `HIT` when turbo replayed it, or null when
 *   no readable summary names the task
 */
export function readTurboCacheStatus({
    summaryTexts,
    taskId
}: {
    readonly summaryTexts: readonly string[];
    readonly taskId: string;
}): string | null {
    for (const text of summaryTexts) {
        try {
            const summary = turboRunSummarySchema.parse(JSON.parse(text));
            const task = summary.tasks.find((item) => item.taskId === taskId);
            if (task) return task.cache.status;
        } catch {
            // Not a turbo run summary; keep looking.
        }
    }
    return null;
}

/** One test's outcome in one attempt. */
export type AttemptTest = z.infer<typeof attemptTestSchema>;
/** Sanitised result of one attempt. */
export type AttemptSummary = z.infer<typeof attemptSummarySchema>;

/** One test across every attempt. */
export interface TestTally {
    readonly file: string;
    readonly name: string;
    readonly passed: number;
    readonly failed: number;
    readonly retriedPasses: number;
    readonly skipped: number;
    /** Attempts with a readable report in which this test did not appear. */
    readonly absent: number;
    readonly verdict: 'stable' | 'flaky' | 'broken' | 'skipped';
}

/** The merged flake-hunt result (`flake-report.json`). */
export interface FlakeReport {
    readonly ok: boolean;
    readonly expectedAttempts: number;
    readonly attemptsReported: number;
    readonly testsExecuted: number;
    readonly reasons: readonly string[];
    readonly attemptProblems: readonly { readonly attempt: number; readonly problem: string }[];
    readonly tests: readonly TestTally[];
}

/** Maps a vitest status to the three outcomes the table counts. Unknown is a failure. */
function outcome(status: string): AttemptTest['status'] {
    if (status === 'passed') return 'passed';
    if (['skipped', 'pending', 'todo', 'disabled'].includes(status)) return 'skipped';
    return 'failed';
}

/** Repository- or package-relative file path, for a stable key across runners. */
function relativeFile({
    name,
    packageDir
}: {
    readonly name: string;
    readonly packageDir: string;
}): string {
    if (!isAbsolute(name)) return name;
    const rel = relative(packageDir, name);
    return rel.startsWith('..') ? name : rel;
}

/**
 * Turns one attempt's vitest JSON report into a sanitised summary.
 *
 * @param input.attempt - Attempt number (1-based)
 * @param input.reportText - Report file content, or `undefined` when vitest wrote none
 * @param input.packageDir - Absolute package directory, to make file paths relative
 * @param input.exitCode - vitest's exit code, or `null` when unknown
 * @param input.seed - The `--sequence.seed` used, when the attempt shuffled
 * @param input.turboCacheStatus - The test task's turbo cache status, when known
 * @returns The summary; an unreadable report yields `reportReadable: false` and no tests
 */
export function summarizeAttempt({
    attempt,
    reportText,
    packageDir,
    exitCode = null,
    seed = null,
    turboCacheStatus = null
}: {
    readonly attempt: number;
    readonly reportText: string | undefined;
    readonly packageDir: string;
    readonly exitCode?: number | null;
    readonly seed?: string | null;
    readonly turboCacheStatus?: string | null;
}): AttemptSummary {
    const base = { attempt, exitCode, seed, turboCacheStatus };
    if (reportText === undefined) {
        return { ...base, reportFound: false, reportReadable: false, success: null, tests: [] };
    }
    let parsed: z.infer<typeof vitestReportSchema>;
    try {
        parsed = vitestReportSchema.parse(JSON.parse(reportText));
    } catch {
        return { ...base, reportFound: true, reportReadable: false, success: null, tests: [] };
    }
    const tests: AttemptTest[] = [];
    for (const file of parsed.testResults) {
        const path = relativeFile({ name: file.name, packageDir });
        const own = file.assertionResults.map(
            (item): AttemptTest => ({
                file: path,
                name: [...item.ancestorTitles, item.title].join(' > '),
                status: outcome(item.status),
                retried: item.status === 'passed' && item.failureMessages.length > 0
            })
        );
        tests.push(...own);
        // A failed file with no failed test of its own failed as a whole: it did not
        // load (no assertions at all) or a beforeAll/afterAll hook threw.
        if (outcome(file.status) === 'failed' && !own.some((item) => item.status === 'failed')) {
            tests.push({ file: path, name: FILE_LEVEL_FAILURE, status: 'failed', retried: false });
        }
    }
    return {
        ...base,
        reportFound: true,
        reportReadable: true,
        success: parsed.success ?? null,
        tests
    };
}

/** What is wrong with one attempt, if anything (missing summaries are handled apart). */
function attemptProblem({ summary }: { readonly summary: AttemptSummary }): string | undefined {
    if (summary.turboCacheStatus === 'HIT') {
        return 'turbo replayed the test task from its cache: the tests did not run in this attempt';
    }
    if (!summary.reportFound) {
        return 'vitest wrote no JSON report (crash, out of memory, job timeout or config error); see the attempt log';
    }
    if (!summary.reportReadable) return 'the JSON report does not parse as a vitest report';
    if (summary.turboCacheStatus !== 'MISS') {
        return `turbo's run summary does not show the test task as executed (cache status ${summary.turboCacheStatus ?? 'unknown'}), so the attempt cannot prove its tests ran`;
    }
    const executed = summary.tests.filter((item) => item.status !== 'skipped');
    if (executed.length === 0)
        return 'ran 0 tests (a filter that matches nothing, an empty shard, or an empty suite)';
    const hasFailure = summary.tests.some((item) => item.status === 'failed' || item.retried);
    if (!hasFailure && ((summary.exitCode ?? 0) !== 0 || summary.success === false)) {
        return `vitest failed (exit ${summary.exitCode ?? 'unknown'}) without a failed test: an unhandled error or rejection; see the attempt log`;
    }
    return undefined;
}

/**
 * Merges every attempt summary into the per-test table and decides the run.
 *
 * @param input.summaries - The summaries that were uploaded (any order)
 * @param input.expectedAttempts - The `repeat` the run was dispatched with
 * @returns The merged report; `ok` is false when any failure condition holds
 */
export function aggregateAttempts({
    summaries,
    expectedAttempts
}: {
    readonly summaries: readonly AttemptSummary[];
    readonly expectedAttempts: number;
}): FlakeReport {
    const byAttempt = new Map(summaries.map((summary) => [summary.attempt, summary]));
    const attemptProblems: { attempt: number; problem: string }[] = [];
    for (let attempt = 1; attempt <= expectedAttempts; attempt += 1) {
        const summary = byAttempt.get(attempt);
        const problem = summary
            ? attemptProblem({ summary })
            : 'no summary was uploaded (the attempt job failed before reporting, or was cancelled)';
        if (problem) attemptProblems.push({ attempt, problem });
    }

    const tallies = new Map<
        string,
        { file: string; name: string; counts: number[]; seen: Set<number> }
    >();
    for (const summary of summaries) {
        for (const test of summary.tests) {
            const key = `${test.file}\u0000${test.name}`;
            const entry = tallies.get(key) ?? {
                file: test.file,
                name: test.name,
                counts: [0, 0, 0, 0],
                seen: new Set<number>()
            };
            const slot = test.status === 'failed' ? 1 : test.status === 'skipped' ? 3 : 0;
            entry.counts[slot] = (entry.counts[slot] ?? 0) + 1;
            if (test.retried) entry.counts[2] = (entry.counts[2] ?? 0) + 1;
            entry.seen.add(summary.attempt);
            tallies.set(key, entry);
        }
    }
    const readable = summaries.filter((summary) => summary.reportReadable);
    const tests: TestTally[] = [...tallies.values()].map(({ file, name, counts, seen }) => {
        const [passed = 0, failed = 0, retriedPasses = 0, skipped = 0] = counts;
        // `passed` includes the passes that needed a retry, so any pass next to a
        // failure (or a retried pass alone) is a flake; failures alone are broken.
        const verdict: TestTally['verdict'] =
            failed > 0 || retriedPasses > 0
                ? passed > 0
                    ? 'flaky'
                    : 'broken'
                : passed > 0
                  ? 'stable'
                  : 'skipped';
        const absent = readable.filter((summary) => !seen.has(summary.attempt)).length;
        return { file, name, passed, failed, retriedPasses, skipped, absent, verdict };
    });
    tests.sort(
        (a, b) =>
            b.failed + b.retriedPasses - (a.failed + a.retriedPasses) ||
            a.file.localeCompare(b.file) ||
            a.name.localeCompare(b.name)
    );

    const testsExecuted = tests.reduce((sum, item) => sum + item.passed + item.failed, 0);
    const unhealthy = tests.filter((item) => item.failed > 0 || item.retriedPasses > 0);
    const reasons: string[] = [];
    if (unhealthy.length > 0) {
        reasons.push(
            `${unhealthy.length} test(s) failed in at least one attempt or needed a retry`
        );
    }
    if (attemptProblems.length > 0)
        reasons.push(`${attemptProblems.length} attempt(s) did not report cleanly`);
    if (testsExecuted === 0)
        reasons.push('0 tests ran across all attempts; a run with no tests is a failure');
    return {
        ok: reasons.length === 0,
        expectedAttempts,
        attemptsReported: summaries.length,
        testsExecuted,
        reasons,
        attemptProblems,
        tests
    };
}

/** Escapes a value for one markdown table cell. */
function cell(value: string): string {
    return value.replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ');
}

/**
 * Renders the report as markdown for the step summary.
 *
 * @param input.report - The merged report
 * @param input.title - Heading text (package, config and filters of the run)
 * @returns Markdown text
 */
export function renderSummary({
    report,
    title
}: {
    readonly report: FlakeReport;
    readonly title: string;
}): string {
    const lines = [
        `## Flake hunt: ${cell(title)}`,
        '',
        `**${report.ok ? 'PASS' : 'FAIL'}**: ${report.attemptsReported} of ${report.expectedAttempts} attempt(s) reported, ${report.tests.length} test(s), ${report.testsExecuted} execution(s).`,
        ''
    ];
    for (const reason of report.reasons) lines.push(`- ${cell(reason)}`);
    if (report.attemptProblems.length > 0) {
        lines.push('', '| Attempt | Problem |', '|---:|---|');
        for (const item of report.attemptProblems)
            lines.push(`| ${item.attempt} | ${cell(item.problem)} |`);
    }
    const unhealthy = report.tests.filter(
        (item) => item.verdict === 'flaky' || item.verdict === 'broken'
    );
    const rows = report.tests.length <= FULL_TABLE_MAX_ROWS ? report.tests : unhealthy;
    if (rows.length > 0) {
        if (rows !== report.tests) {
            lines.push(
                '',
                `Only the ${rows.length} unhealthy test(s) of ${report.tests.length} are listed; \`flake-report.json\` has every test.`
            );
        }
        lines.push(
            '',
            '| Verdict | Passed | Failed | Passed on retry | Skipped | Absent | File | Test |',
            '|---|---:|---:|---:|---:|---:|---|---|'
        );
        for (const item of rows) {
            lines.push(
                `| ${item.verdict} | ${item.passed} | ${item.failed} | ${item.retriedPasses} | ${item.skipped} | ${item.absent} | \`${cell(item.file)}\` | ${cell(item.name)} |`
            );
        }
    }
    return `${lines.join('\n')}\n`;
}

/**
 * Reads every attempt summary in a directory (`attempt-<n>.json`). A file that does
 * not parse is skipped, so its attempt is reported as missing.
 *
 * @param input.dir - Directory the attempt artifacts were downloaded into
 * @returns The summaries found
 */
export function readSummaries({ dir }: { readonly dir: string }): readonly AttemptSummary[] {
    if (!existsSync(dir)) return [];
    const out: AttemptSummary[] = [];
    for (const file of readdirSync(dir)
        .filter((name) => ATTEMPT_SUMMARY_FILE.test(name))
        .sort()) {
        try {
            out.push(attemptSummarySchema.parse(JSON.parse(readFileSync(join(dir, file), 'utf8'))));
        } catch {
            // An unreadable summary counts as a missing attempt in aggregateAttempts.
        }
    }
    return out;
}

/** Parses a non-negative integer CLI value, or exits. */
function intArg({
    name,
    value
}: {
    readonly name: string;
    readonly value: string | undefined;
}): number {
    if (value === undefined || !/^\d+$/.test(value)) {
        console.error(`--${name} must be a non-negative integer, got ${JSON.stringify(value)}`);
        process.exit(2);
    }
    return Number(value);
}

/** Reads the turbo cache status from the CLI's summary dir and task id, if given. */
function readTurboStatusArgs({
    dir,
    taskId
}: {
    readonly dir: string | undefined;
    readonly taskId: string | undefined;
}): string | null {
    if (!dir || !taskId || !existsSync(dir)) return null;
    const summaryTexts = readdirSync(dir)
        .filter((name) => name.endsWith('.json'))
        .map((name) => readFileSync(join(dir, name), 'utf8'));
    return readTurboCacheStatus({ summaryTexts, taskId });
}

/** CLI entry point. */
function main(argv: readonly string[]): number {
    const [command, ...rest] = argv;
    const { values } = parseArgs({
        args: [...rest],
        options: {
            attempt: { type: 'string' },
            report: { type: 'string' },
            'package-dir': { type: 'string' },
            'exit-code': { type: 'string' },
            seed: { type: 'string' },
            'turbo-summary-dir': { type: 'string' },
            'task-id': { type: 'string' },
            out: { type: 'string' },
            dir: { type: 'string' },
            expected: { type: 'string' },
            title: { type: 'string' }
        }
    });
    if (command === 'summarize' && values.report && values['package-dir'] && values.out) {
        const exitText = values['exit-code'];
        const summary = summarizeAttempt({
            attempt: intArg({ name: 'attempt', value: values.attempt }),
            reportText: existsSync(values.report) ? readFileSync(values.report, 'utf8') : undefined,
            packageDir: values['package-dir'],
            exitCode: exitText && /^\d+$/.test(exitText) ? Number(exitText) : null,
            seed: values.seed || null,
            turboCacheStatus: readTurboStatusArgs({
                dir: values['turbo-summary-dir'],
                taskId: values['task-id']
            })
        });
        writeFileSync(values.out, `${JSON.stringify(summary)}\n`);
        console.log(
            `attempt ${summary.attempt}: ${summary.tests.length} test result(s), report ${summary.reportFound ? 'found' : 'MISSING'}, turbo cache ${summary.turboCacheStatus ?? 'UNKNOWN'}`
        );
        return 0;
    }
    if (command === 'aggregate' && values.dir && values.out) {
        const report = aggregateAttempts({
            summaries: readSummaries({ dir: values.dir }),
            expectedAttempts: intArg({ name: 'expected', value: values.expected })
        });
        writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);
        const markdown = renderSummary({ report, title: values.title ?? 'flake-hunt' });
        const { env } = process;
        if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, markdown);
        console.log(markdown);
        return report.ok ? 0 : 1;
    }
    console.error(
        'usage: aggregate-flake-reports.ts summarize|aggregate ... (see the file header)'
    );
    return 2;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exit(main(process.argv.slice(2)));
}
