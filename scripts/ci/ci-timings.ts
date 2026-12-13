/**
 * @file ci-timings.ts
 * @description HOS-2801 (F0, T-0.2). Read-only CI timing report: per job
 * median / p90 / max duration and the number of jobs cut by their
 * `timeout-minutes`, plus per run wall time and runner-minutes. It turns run
 * history into numbers two measurements can be compared on.
 *
 * It only reads: `gh run list` and `gh run view --json jobs`. Nothing is
 * created, cancelled or re-run.
 *
 * ## Definitions
 *
 * - **Duration** of a job is `completedAt - startedAt`. Skipped jobs and jobs
 *   with no valid timestamps are ignored.
 * - **Median** averages the two middle values for an even count. **p90** is
 *   nearest-rank (`ceil(0.9 * n)`-th smallest), so it is always an observed value.
 * - **Cut**: a job whose duration reached `timeout-minutes * 60 - 30` seconds.
 *   GitHub reports the cut at the ceiling, give or take scheduling, so a job
 *   within 30 s of it is counted as cut. Timeouts are read from the workflow
 *   file; a job that matches none is never reported as cut.
 * - **Wall** time of a run is first job start to last job end. **Runner
 *   minutes** is the sum of the job durations.
 *
 * ## Usage
 *
 * `pnpm exec tsx scripts/ci/ci-timings.ts --branch staging --event push --runs 10`
 *
 * Flags: `--branch`, `--event`, `--runs N` (default 10), `--workflow ci.yml`,
 * `--jobs <regex>`, `--status success` (a `gh run list` status/conclusion,
 * `any` for no filter), `--format md|json`.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { z } from 'zod';

/** Shape of `gh run list --json databaseId,createdAt,...` (only the fields used). */
const RunListSchema = z.array(z.object({ databaseId: z.number(), createdAt: z.string() }));

/** Shape of `gh run view <id> --json jobs` (only the fields used). */
const RunViewSchema = z.object({
    jobs: z.array(
        z.object({
            name: z.string(),
            startedAt: z.string().nullish(),
            completedAt: z.string().nullish(),
            conclusion: z.string().nullish()
        })
    )
});

/** One job as `gh run view --json jobs` returns it (only the fields used). */
export interface RawJob {
    readonly name: string;
    readonly startedAt?: string | null;
    readonly completedAt?: string | null;
    readonly conclusion?: string | null;
}

/** One run with its jobs. */
export interface RunJobs {
    readonly databaseId: number;
    readonly createdAt?: string;
    readonly jobs: readonly RawJob[];
}

/** A job name pattern and the ceiling of the workflow job that carries it. */
export interface JobTimeout {
    readonly pattern: RegExp;
    readonly timeoutMinutes: number;
}

/** Aggregated numbers for one job name. */
export interface JobStats {
    readonly name: string;
    readonly n: number;
    readonly medianS: number;
    readonly p90S: number;
    readonly maxS: number;
    readonly cuts: number;
}

/** Wall time and runner-minutes of one run. */
export interface RunStats {
    readonly runId: number;
    readonly wallS: number;
    readonly runnerMinutes: number;
}

/** Seconds below the ceiling at which a job still counts as cut. */
export const CUT_MARGIN_S = 30;

/**
 * Duration of one job in seconds.
 *
 * @param input.job - The job
 * @returns Seconds, or `null` for a skipped job or one without valid timestamps
 */
export function jobDurationS({ job }: { readonly job: RawJob }): number | null {
    if (job.conclusion === 'skipped') return null;
    if (!job.startedAt || !job.completedAt) return null;
    const ms = Date.parse(job.completedAt) - Date.parse(job.startedAt);
    return Number.isFinite(ms) && ms >= 0 ? ms / 1000 : null;
}

/**
 * Median of a list; the mean of the two middle values for an even count.
 *
 * @param input.values - Numbers (any order)
 * @returns The median, `0` for an empty list
 */
export function median({ values }: { readonly values: readonly number[] }): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1
        ? (sorted[mid] as number)
        : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
}

/**
 * Nearest-rank percentile: the `ceil(p/100 * n)`-th smallest value.
 *
 * @param input.values - Numbers (any order)
 * @param input.percentile - 0 to 100
 * @returns An observed value, `0` for an empty list
 */
export function percentile({
    values,
    percentile: p
}: {
    readonly values: readonly number[];
    readonly percentile: number;
}): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
    return sorted[Math.min(rank, sorted.length) - 1] as number;
}

/**
 * Whether a job ended at its ceiling.
 *
 * @param input.durationS - Job duration in seconds
 * @param input.timeoutMinutes - The job's `timeout-minutes`
 */
export function isCut({
    durationS,
    timeoutMinutes
}: {
    readonly durationS: number;
    readonly timeoutMinutes: number;
}): boolean {
    return durationS >= timeoutMinutes * 60 - CUT_MARGIN_S;
}

/**
 * Reads each job's display name and `timeout-minutes` from workflow text.
 *
 * It is a line scan of the shape this repo uses (job ids at 2 spaces, `name:`
 * and `timeout-minutes:` at 4), not a YAML parser. A `${{ ... }}` in a name
 * (matrix label) becomes a wildcard. A job without `name:` is keyed by its id.
 *
 * @param input.workflowText - Contents of the workflow file
 * @returns One entry per job that declares `timeout-minutes`
 */
export function parseJobTimeouts({
    workflowText
}: {
    readonly workflowText: string;
}): readonly JobTimeout[] {
    const out: JobTimeout[] = [];
    let inJobs = false;
    let id = '';
    let name: string | null = null;
    let timeout: number | null = null;
    const flush = (): void => {
        if (id && timeout !== null) {
            const label = name ?? id;
            const source = label
                .split(/\$\{\{[^}]*\}\}/)
                .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
                .join('.+');
            out.push({ pattern: new RegExp(`^${source}$`), timeoutMinutes: timeout });
        }
        id = '';
        name = null;
        timeout = null;
    };
    for (const line of workflowText.split('\n')) {
        if (/^jobs:\s*$/.test(line)) {
            inJobs = true;
            continue;
        }
        if (!inJobs) continue;
        if (/^\S/.test(line) && !line.startsWith('#')) {
            flush();
            inJobs = false;
            continue;
        }
        const jobId = /^ {2}([\w-]+):\s*$/.exec(line);
        if (jobId) {
            flush();
            id = jobId[1] as string;
            continue;
        }
        const nameMatch = /^ {4}name:\s*(.+?)\s*$/.exec(line);
        if (nameMatch) {
            name = (nameMatch[1] as string).replace(/^(['"])(.*)\1$/, '$2');
            continue;
        }
        const timeoutMatch = /^ {4}timeout-minutes:\s*(\d+)\s*$/.exec(line);
        if (timeoutMatch) timeout = Number(timeoutMatch[1]);
    }
    flush();
    return out;
}

/**
 * Finds the ceiling of the job with this display name.
 *
 * @param input.name - Job name as the API reports it
 * @param input.timeouts - From {@link parseJobTimeouts}
 */
export function timeoutFor({
    name,
    timeouts
}: {
    readonly name: string;
    readonly timeouts: readonly JobTimeout[];
}): number | null {
    return timeouts.find((t) => t.pattern.test(name))?.timeoutMinutes ?? null;
}

/**
 * Wall time and runner-minutes of one run.
 *
 * @param input.run - The run with its jobs
 * @returns Both numbers, `0` when no job has valid timestamps
 */
export function runStats({ run }: { readonly run: RunJobs }): RunStats {
    let first = Number.POSITIVE_INFINITY;
    let last = Number.NEGATIVE_INFINITY;
    let runnerS = 0;
    for (const job of run.jobs) {
        const d = jobDurationS({ job });
        if (d === null) continue;
        runnerS += d;
        first = Math.min(first, Date.parse(job.startedAt as string));
        last = Math.max(last, Date.parse(job.completedAt as string));
    }
    const wallS = Number.isFinite(first) && Number.isFinite(last) ? (last - first) / 1000 : 0;
    return { runId: run.databaseId, wallS, runnerMinutes: runnerS / 60 };
}

/**
 * Aggregates jobs of several runs by job name.
 *
 * @param input.runs - Runs with their jobs
 * @param input.timeouts - Job ceilings for cut detection
 * @param input.jobFilter - Only jobs whose name matches are kept
 * @returns One entry per job name, slowest median first
 */
export function aggregateJobs({
    runs,
    timeouts,
    jobFilter
}: {
    readonly runs: readonly RunJobs[];
    readonly timeouts: readonly JobTimeout[];
    readonly jobFilter?: RegExp;
}): readonly JobStats[] {
    const byName = new Map<string, number[]>();
    const cuts = new Map<string, number>();
    for (const run of runs) {
        for (const job of run.jobs) {
            if (jobFilter && !jobFilter.test(job.name)) continue;
            const d = jobDurationS({ job });
            if (d === null) continue;
            byName.set(job.name, [...(byName.get(job.name) ?? []), d]);
            const ceiling = timeoutFor({ name: job.name, timeouts });
            if (ceiling !== null && isCut({ durationS: d, timeoutMinutes: ceiling })) {
                cuts.set(job.name, (cuts.get(job.name) ?? 0) + 1);
            }
        }
    }
    return [...byName.entries()]
        .map(([name, values]) => ({
            name,
            n: values.length,
            medianS: median({ values }),
            p90S: percentile({ values, percentile: 90 }),
            maxS: Math.max(...values),
            cuts: cuts.get(name) ?? 0
        }))
        .sort((a, b) => b.medianS - a.medianS || a.name.localeCompare(b.name));
}

const fmtMin = (s: number): string => (s / 60).toFixed(1);

/**
 * Renders the report as markdown.
 *
 * @param input.jobs - From {@link aggregateJobs}
 * @param input.runs - From {@link runStats}, one per run
 */
export function toMarkdown({
    jobs,
    runs
}: {
    readonly jobs: readonly JobStats[];
    readonly runs: readonly RunStats[];
}): string {
    const lines = [
        `### Jobs over ${runs.length} run(s) (minutes)`,
        '',
        '| Job | n | median | p90 | max | cuts |',
        '|---|---:|---:|---:|---:|---:|',
        ...jobs.map(
            (j) =>
                `| ${j.name} | ${j.n} | ${fmtMin(j.medianS)} | ${fmtMin(j.p90S)} | ${fmtMin(j.maxS)} | ${j.cuts} |`
        ),
        '',
        '### Runs (minutes)',
        '',
        '| Run | wall | runner-minutes |',
        '|---|---:|---:|',
        ...runs.map((r) => `| ${r.runId} | ${fmtMin(r.wallS)} | ${r.runnerMinutes.toFixed(1)} |`),
        '',
        `Wall median ${fmtMin(median({ values: runs.map((r) => r.wallS) }))} min, runner-minutes median ${median({ values: runs.map((r) => r.runnerMinutes) }).toFixed(1)}.`
    ];
    return `${lines.join('\n')}\n`;
}

function readFlag({
    args,
    name,
    fallback
}: {
    readonly args: readonly string[];
    readonly name: string;
    readonly fallback?: string;
}): string | undefined {
    const at = args.indexOf(name);
    return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
}

function gh<T>({
    args,
    schema
}: {
    readonly args: readonly string[];
    readonly schema: z.ZodType<T>;
}): T {
    // GITHUB_TOKEN is cleared on purpose: this repo's gh auth is the keyring login.
    const text = execFileSync('gh', [...args], {
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, GITHUB_TOKEN: '' }
    });
    const parsed = schema.safeParse(JSON.parse(text));
    if (!parsed.success) {
        throw new Error(
            `ci-timings: unexpected gh output for \`gh ${args.join(' ')}\`: ${parsed.error.message}`
        );
    }
    return parsed.data;
}

/**
 * CLI entry: queries `gh`, prints the report.
 *
 * @param input.args - Arguments after the script name
 * @returns The process exit code
 */
export function run({ args }: { readonly args: readonly string[] }): number {
    const workflow = readFlag({ args, name: '--workflow', fallback: 'ci.yml' }) as string;
    const count = Number(readFlag({ args, name: '--runs', fallback: '10' })) || 10;
    const status = readFlag({ args, name: '--status', fallback: 'success' }) as string;
    const format = readFlag({ args, name: '--format', fallback: 'md' });
    const branch = readFlag({ args, name: '--branch' });
    const event = readFlag({ args, name: '--event' });
    const jobsRegex = readFlag({ args, name: '--jobs' });

    const listArgs = ['run', 'list', '--workflow', workflow, '--limit', String(count)];
    if (branch) listArgs.push('--branch', branch);
    if (event) listArgs.push('--event', event);
    if (status !== 'any') listArgs.push('--status', status);
    listArgs.push('--json', 'databaseId,conclusion,event,headBranch,createdAt');
    const listed = gh({ args: listArgs, schema: RunListSchema });
    if (listed.length === 0) {
        console.error('ci-timings: no runs match the filters.');
        return 1;
    }

    const runs: RunJobs[] = listed.map((r) => {
        const view = gh({
            args: ['run', 'view', String(r.databaseId), '--json', 'jobs,createdAt'],
            schema: RunViewSchema
        });
        return { databaseId: r.databaseId, createdAt: r.createdAt, jobs: view.jobs };
    });

    const workflowPath = resolve('.github/workflows', workflow);
    const timeouts = existsSync(workflowPath)
        ? parseJobTimeouts({ workflowText: readFileSync(workflowPath, 'utf8') })
        : [];
    const jobs = aggregateJobs({
        runs,
        timeouts,
        ...(jobsRegex ? { jobFilter: new RegExp(jobsRegex) } : {})
    });
    const perRun = runs.map((r) => runStats({ run: r }));

    if (format === 'json') console.log(JSON.stringify({ jobs, runs: perRun }, null, 2));
    else console.log(toMarkdown({ jobs, runs: perRun }));
    return 0;
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    process.exit(run({ args: process.argv.slice(2) }));
}
