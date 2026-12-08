/**
 * @fileoverview Reads the two CI Guards jobs out of `.github/workflows/ci.yml`.
 *
 * HOS-2802 (T-1.7) split the old `guards` job into `guards-1` and `guards-2`, which
 * run in parallel. The wiring tests used to find "the Guards job" by its id; they now
 * ask this helper for the text of BOTH halves, in file order. `guards-2` is the tail of
 * the old job, so the concatenation keeps the original step order.
 *
 * Text only, on purpose: the repo root has no YAML parser, and the existing wiring
 * tests assert on substrings of the workflow for the same reason.
 */

/** Ids of the two parallel Guards jobs, in file order. */
export const GUARDS_JOB_IDS = ['guards-1', 'guards-2'] as const;

/** One step of a job, as written in the workflow. */
export interface CiJobStep {
    /** `name:` of the step, or `''` when it has none (a bare `uses:` step). */
    readonly name: string;
    /** Single-line `run:` command, or `''` when the step has none or a block scalar. */
    readonly run: string;
    /** The whole step text, comments excluded. */
    readonly text: string;
}

/**
 * Returns the lines of one job's body (everything under `  <job>:` up to the next job
 * header or the next top-level key), or `[]` when the job does not exist.
 *
 * @param input.source - Full text of the workflow.
 * @param input.job - Job id.
 * @returns The body lines, header excluded.
 */
export function jobBodyLines({
    source,
    job
}: {
    readonly source: string;
    readonly job: string;
}): readonly string[] {
    const lines = source.split('\n');
    const jobsAt = lines.findIndex((line) => /^jobs:\s*$/.test(line));
    const start = lines.findIndex((line, index) => index > jobsAt && line === `  ${job}:`);
    if (jobsAt < 0 || start < 0) return [];
    const body: string[] = [];
    for (const line of lines.slice(start + 1)) {
        if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(line) || /^\S/.test(line)) break;
        body.push(line);
    }
    return body;
}

/**
 * Text of one job's body.
 *
 * @param input.source - Full text of the workflow.
 * @param input.job - Job id.
 */
export function jobBodyText({
    source,
    job
}: {
    readonly source: string;
    readonly job: string;
}): string {
    return jobBodyLines({ source, job }).join('\n');
}

/**
 * Text of both Guards jobs, in file order (`guards-1` then `guards-2`).
 *
 * @param source - Full text of the workflow.
 * @returns The two bodies joined by a newline; `''` for a job that is missing.
 */
export function guardsJobsBlock(source: string): string {
    return GUARDS_JOB_IDS.map((job) => jobBodyText({ source, job })).join('\n');
}

/**
 * Splits a job body into its steps. A step starts at a six-space `- ` line.
 *
 * @param input.lines - Body lines of one job, from {@link jobBodyLines}.
 * @returns The steps in order, comment lines dropped.
 */
export function stepsOfJob({ lines }: { readonly lines: readonly string[] }): readonly CiJobStep[] {
    const stepsAt = lines.findIndex((line) => /^ {4}steps:\s*$/.test(line));
    if (stepsAt < 0) return [];
    const groups: string[][] = [];
    for (const line of lines.slice(stepsAt + 1)) {
        if (/^ {6}- /.test(line)) groups.push([line]);
        else if (groups.length > 0 && !/^\s*#/.test(line)) groups.at(-1)?.push(line);
    }
    return groups.map((group) => {
        const text = group.join('\n');
        const name = /^ {6}- name:\s*(.+?)\s*$/m.exec(text)?.[1] ?? '';
        const run = /^ {8}run:\s*(\S.*?)\s*$/m.exec(text)?.[1] ?? '';
        return { name, run, text };
    });
}
