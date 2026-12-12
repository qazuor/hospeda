/**
 * @fileoverview Runs one `run:` script of `.github/workflows/ci.yml` for real, with bash,
 * so a test proves what the workflow does instead of matching its text (HOS-2799 T-9.1).
 *
 * The workflow is parsed with `yaml`. A script may hold `${{ needs.<job>.result }}`
 * expressions, which are substituted from `results`; any other `${{ ... }}` left in the
 * script is an error, because the test could not know its value. Values the workflow
 * passes through a step's `env:` are given in `env` instead.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { parse } from 'yaml';

/** Repository root, from `scripts/__tests__/helpers`. */
const repoRoot = path.resolve(import.meta.dirname, '../../..');

/** Minimal shape read from the workflow. */
interface WorkflowStep {
    readonly name?: string;
    readonly id?: string;
    readonly run?: string;
    readonly env?: Readonly<Record<string, string>>;
}
interface Workflow {
    readonly jobs: Readonly<
        Record<
            string,
            {
                readonly if?: string;
                readonly needs?: string | readonly string[];
                readonly steps?: readonly WorkflowStep[];
            }
        >
    >;
}

/**
 * Parses `.github/workflows/ci.yml`, or the given text.
 *
 * @param input.text - Workflow text; defaults to the real file.
 * @returns The parsed workflow.
 */
export function loadCiWorkflow({ text }: { readonly text?: string } = {}): Workflow {
    const source = text ?? readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
    return parse(source) as Workflow;
}

/**
 * Finds one step of one job by its `id` or its `name`.
 *
 * @param input - The workflow, the job id and the step id or name.
 * @returns The step.
 * @throws When the job or the step does not exist, or the step has no `run:`.
 */
export function findStep({
    workflow,
    job,
    step
}: {
    readonly workflow: Workflow;
    readonly job: string;
    readonly step: string;
}): WorkflowStep & { readonly run: string } {
    const found = workflow.jobs[job]?.steps?.find((s) => s.id === step || s.name === step);
    if (found?.run === undefined) {
        throw new Error(`ci.yml: job \`${job}\` has no step \`${step}\` with a run script`);
    }
    return found as WorkflowStep & { readonly run: string };
}

/** What one execution produced. */
export interface StepRun {
    readonly status: number;
    readonly stdout: string;
    /** `name=value` lines the script appended to `$GITHUB_OUTPUT`. */
    readonly outputs: Readonly<Record<string, string>>;
}

/**
 * Executes a step script with bash.
 *
 * @param input.script - The `run:` text.
 * @param input.results - Value of each `${{ needs.<job>.result }}`; a missing job is
 *   `success`.
 * @param input.env - Environment of the step (replaces the workflow `env:` values).
 * @returns Exit status, stdout and the parsed `$GITHUB_OUTPUT`.
 */
export function runStepScript({
    script,
    results = {},
    env = {}
}: {
    readonly script: string;
    readonly results?: Readonly<Record<string, string>>;
    readonly env?: Readonly<Record<string, string>>;
}): StepRun {
    const body = script.replace(
        /\$\{\{\s*needs\.([\w-]+)\.result\s*\}\}/g,
        (_all, job: string) => results[job] ?? 'success'
    );
    if (body.includes('${{')) {
        throw new Error(
            'step script still holds a GitHub expression (`$` + `{{`) the test cannot resolve'
        );
    }
    const dir = mkdtempSync(path.join(tmpdir(), 'ci-step-'));
    const outputFile = path.join(dir, 'output');
    writeFileSync(outputFile, '');
    try {
        // The flags GitHub uses for `shell: bash` (`bash --noprofile --norc -eo pipefail {0}`).
        const run = spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', body], {
            encoding: 'utf8',
            env: { PATH: process.env.PATH ?? '', GITHUB_OUTPUT: outputFile, ...env }
        });
        const outputs = Object.fromEntries(
            readFileSync(outputFile, 'utf8')
                .split('\n')
                .filter((line) => line.includes('='))
                .map((line) => [
                    line.slice(0, line.indexOf('=')),
                    line.slice(line.indexOf('=') + 1)
                ])
        );
        return { status: run.status ?? -1, stdout: run.stdout, outputs };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}
