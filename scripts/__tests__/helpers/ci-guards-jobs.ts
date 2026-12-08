/**
 * @fileoverview Reads the two CI Guards jobs out of `.github/workflows/ci.yml`.
 *
 * HOS-2802 (T-1.7) split the old `guards` job into `guards-1` and `guards-2`, which
 * run in parallel. The wiring tests used to find "the Guards job" by its id; they now
 * ask this helper for the text of BOTH halves, in file order. `guards-2` is the tail of
 * the old job, so the concatenation keeps the original step order.
 *
 * The two jobs run in parallel, so an assertion about the ORDER of two steps is only
 * meaningful when both are in the same job. The concatenation keeps the original order for
 * the older tests, but an order check across the cut proves nothing about execution.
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
    /** Whole `run:` script, one line or a block scalar (`|`, `>`) dedented; `''` when none. */
    readonly run: string;
    /** Non-empty, non-comment lines of {@link CiJobStep.run}: the commands it executes. */
    readonly commands: readonly string[];
    /** `working-directory:` of the step, or `''`. */
    readonly workingDirectory: string;
    /** The whole step text, YAML comments excluded. */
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
 * Reads the `run:` of one step: a single line, or a block scalar (`|`, `>` with optional
 * chomping) whose lines are those indented deeper than the key.
 */
function readRun({ group }: { readonly group: readonly string[] }): string {
    const at = group.findIndex((line) => /^ {8}run:/.test(line));
    if (at < 0) return '';
    const head = /^ {8}run:\s*(.*?)\s*$/.exec(group[at] as string)?.[1] ?? '';
    if (!/^[|>][-+]?\d*$/.test(head)) return head;
    const body: string[] = [];
    for (const line of group.slice(at + 1)) {
        if (line.trim() !== '' && !/^ {10}/.test(line)) break;
        body.push(line.replace(/^ {10}/, ''));
    }
    return body.join('\n').trim();
}

/**
 * Splits a job body into its steps. A step starts at a six-space `- ` line.
 *
 * @param input.lines - Body lines of one job, from {@link jobBodyLines}.
 * @returns The steps in order, YAML comment lines dropped.
 */
export function stepsOfJob({ lines }: { readonly lines: readonly string[] }): readonly CiJobStep[] {
    const stepsAt = lines.findIndex((line) => /^ {4}steps:\s*$/.test(line));
    if (stepsAt < 0) return [];
    const groups: string[][] = [];
    for (const line of lines.slice(stepsAt + 1)) {
        if (/^ {6}- /.test(line)) groups.push([line]);
        else if (groups.length > 0 && !/^ {0,9}#/.test(line)) groups.at(-1)?.push(line);
    }
    return groups.map((group) => {
        const text = group.join('\n');
        const name = /^ {6}- name:\s*(.+?)\s*$/m.exec(text)?.[1] ?? '';
        const run = readRun({ group });
        const commands = run
            .split('\n')
            .map((line) => line.trim())
            .filter((line) => line.length > 0 && !line.startsWith('#'));
        const workingDirectory = /^ {8}working-directory:\s*(\S+)\s*$/m.exec(text)?.[1] ?? '';
        return { name, run, commands, workingDirectory, text };
    });
}
