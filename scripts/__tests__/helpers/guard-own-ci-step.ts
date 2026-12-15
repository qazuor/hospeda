/**
 * @fileoverview Skips a "green over the real tree" test in CI when the guard it runs
 * already has its own step in a Guards job (HOS-3013).
 *
 * Many guard tests end with one case that runs the guard over the whole repository and
 * expects it to pass. In CI that case repeats work the guard's own step does a few minutes
 * earlier or later, and it is among the slowest cases of `test:scripts` (G-R1-F alone took
 * 10.5 s). The owner decided (2026-12-15) to skip those cases in CI only. Locally they keep
 * running, because no Guards step runs on a developer's machine.
 *
 * ## The condition
 *
 * {@link skipInCiWhenGuardHasOwnStep} is true only when BOTH hold:
 *
 * 1. The test runs on GitHub Actions (`GITHUB_ACTIONS === 'true'`). `CI` alone is not
 *    enough: agents and developers set `CI=true` locally to keep pnpm from prompting,
 *    and those local runs must still execute the case. `vitest.shared.config.ts` reads
 *    the same variable for the same reason.
 * 2. `.github/workflows/ci.yml` has a step that runs the guard, read now, not hardcoded:
 *    - the step is in a Guards job (`guards` or `guards-<n>`);
 *    - the step has no `if:` of its own, so it runs on every event the job runs on;
 *    - one of its commands (split on lines and `&&`) is the guard. Commands compare the
 *      way `check:ci-guard-wiring` compares them, through {@link resolveCommand}, so
 *      `pnpm check:x` and the very command `check:x` runs are the same guard.
 *
 * When the step is deleted, renamed to another command, or put behind an `if:`, the
 * helper turns false and the real-tree case runs in CI again. Nothing has to be edited.
 *
 * ## What it cannot see
 *
 * - Whether the step really fails the job (`continue-on-error`, `|| true`).
 * - Whether the real-tree case asserts MORE than the guard's exit code. Some cases also
 *   check the guard's output (a count, a summary line). In CI those extra assertions are
 *   skipped with the case; they still run locally.
 * - A job-level `if:` on a Guards job: the job is assumed to run whenever `test:scripts`
 *   does (`guards-2`, which holds `test:scripts`, has `if: !cancelled()` only).
 *
 * `scripts/__tests__/guard-own-ci-step.test.ts` proves that every call names a guard with
 * a step, and that a workflow without the step makes the case run again.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { resolveCommand } from '../../check-ci-guard-wiring.js';

/** Repository root, from `scripts/__tests__/helpers`. */
const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

/** The workflow, relative to the repo root. */
export const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';

/** Job ids that are Guards jobs; the same pattern `check:ci-guard-wiring` uses. */
export const GUARDS_JOB = /^guards(?:-\d+)?$/;

/** Minimal shape read from `ci.yml`. */
interface WorkflowStep {
    readonly name?: string;
    readonly if?: unknown;
    readonly run?: string;
}
interface Workflow {
    readonly jobs?: Readonly<Record<string, { readonly steps?: readonly WorkflowStep[] }>>;
}

/** Root `package.json` scripts, read once. */
let rootScripts: Readonly<Record<string, string>> | undefined;
/** Real `ci.yml`, read and parsed once per test file (each call site runs at collection). */
let realWorkflow: Workflow | undefined;

/** Reads the root `package.json` `scripts` table (cached). */
function readRootScripts(): Readonly<Record<string, string>> {
    rootScripts ??= (
        JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
            readonly scripts: Readonly<Record<string, string>>;
        }
    ).scripts;
    return rootScripts;
}

/** Reads and parses the real `ci.yml` (cached). */
function readRealWorkflow(): Workflow {
    realWorkflow ??= parse(
        readFileSync(path.join(REPO_ROOT, CI_WORKFLOW_PATH), 'utf8')
    ) as Workflow;
    return realWorkflow;
}

/** Last workflow copy parsed, so a test asking about many guards parses its copy once. */
let lastCopy: { readonly text: string; readonly workflow: Workflow } | undefined;

/** Parses a workflow copy given as text (memoized on the last text). */
function parseCopy(text: string): Workflow {
    if (lastCopy?.text !== text) lastCopy = { text, workflow: parse(text) as Workflow };
    return lastCopy.workflow;
}

/** Splits a `run:` block into whole commands (per line, then per `&&`), comments dropped. */
function commandsOfRun({ run }: { readonly run: string }): readonly string[] {
    return run
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !line.startsWith('#'))
        .flatMap((line) => line.split('&&').map((part) => part.trim()))
        .filter((part) => part.length > 0);
}

/** One Guards step that runs a guard. */
export interface GuardCiStep {
    /** Guards job id (`guards-1`, `guards-2`, ...). */
    readonly job: string;
    /** `name:` of the step, or `''`. */
    readonly name: string;
}

/**
 * Lists the Guards steps, without an `if:` of their own, that run `guard`.
 *
 * @param input.guard - Root script name, for example `check:role-never-decides`.
 * @param input.workflowText - Workflow text; defaults to the real `ci.yml`.
 * @param input.scripts - Root `scripts` table; defaults to the real `package.json`.
 * @returns The matching steps, in file order; empty when the guard has no own step.
 * @throws When `guard` is not a `check:*` script of the root `package.json`: a typo must
 *   fail loudly, never read as "no step" and silently keep the case running.
 */
export function guardOwnCiSteps({
    guard,
    workflowText,
    scripts
}: {
    readonly guard: string;
    readonly workflowText?: string;
    readonly scripts?: Readonly<Record<string, string>>;
}): readonly GuardCiStep[] {
    const table = scripts ?? readRootScripts();
    if (!/^check:[\w:.-]+$/.test(guard) || table[guard] === undefined) {
        throw new Error(
            `skipInCiWhenGuardHasOwnStep: \`${guard}\` is not a check:* script of the root package.json`
        );
    }
    const target = resolveCommand({ command: `pnpm ${guard}`, scripts: table });
    const workflow = workflowText === undefined ? readRealWorkflow() : parseCopy(workflowText);
    const found: GuardCiStep[] = [];
    for (const [job, body] of Object.entries(workflow.jobs ?? {})) {
        if (!GUARDS_JOB.test(job)) continue;
        for (const step of body.steps ?? []) {
            if (step.run === undefined || step.if !== undefined) continue;
            const runsGuard = commandsOfRun({ run: step.run }).some(
                (command) => resolveCommand({ command, scripts: table }) === target
            );
            if (runsGuard) found.push({ job, name: step.name ?? '' });
        }
    }
    return found;
}

/**
 * Whether the test runs on GitHub Actions. `CI` is deliberately not read (see the file
 * header).
 *
 * @param input.env - Environment; defaults to `process.env`.
 */
export function runsOnGitHubActions({
    env = process.env
}: {
    readonly env?: Readonly<Record<string, string | undefined>>;
} = {}): boolean {
    return env.GITHUB_ACTIONS === 'true';
}

/**
 * Condition for `it.skipIf(...)` / `describe.skipIf(...)` on a "green over the real tree"
 * case: true when the test runs on GitHub Actions AND `guard` has its own Guards step.
 *
 * Always pass `guard` as a string literal: `guard-own-ci-step.test.ts` finds the calls by
 * reading the test sources.
 *
 * @param input.guard - Root script name of the guard the case runs.
 * @param input.env - Environment; defaults to `process.env`.
 * @param input.workflowText - Workflow text; defaults to the real `ci.yml`.
 * @param input.scripts - Root `scripts` table; defaults to the real `package.json`.
 * @returns `true` to skip the case.
 * @throws When `guard` is not a `check:*` script of the root `package.json`, also locally.
 */
export function skipInCiWhenGuardHasOwnStep({
    guard,
    env,
    workflowText,
    scripts
}: {
    readonly guard: string;
    readonly env?: Readonly<Record<string, string | undefined>>;
    readonly workflowText?: string;
    readonly scripts?: Readonly<Record<string, string>>;
}): boolean {
    const hasStep = guardOwnCiSteps({ guard, workflowText, scripts }).length > 0;
    return runsOnGitHubActions({ env }) && hasStep;
}
