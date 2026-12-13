/**
 * @file check-ci-guard-wiring.ts
 * @description GUARD (HOS-2804 / HOS-2799 T-3.7, OQ-9): one test of how `ci.yml` is wired,
 * in place of the 21 `scripts/__tests__/*-exit-ci-wiring.test.ts` files that each pinned
 * the same three facts for one HOS-1352 phase. `ci.yml` is parsed with the `yaml`
 * package, never by indentation.
 *
 * ## Invariants
 *
 * (1) Guards. Every guard in the root `check:guards` chain is a step of a Guards job
 *     (`guards`, `guards-1`, `guards-2`, ...) and, the other way round, every command of a
 *     Guards job that is a root `check:*` script is in the chain. The convention is one
 *     step per guard (being in `check:guards` does not make a guard run in CI). A step
 *     counts for a guard when its command is `pnpm check:<x>` OR the very command that
 *     script runs (`bash scripts/check-circular-deps.sh` for `check:circular`): older
 *     steps call the script directly. Entries of {@link LOCAL_ONLY_GUARDS} (chain, no CI
 *     step) and {@link CI_ONLY_GUARDS} (CI step, not in the chain) are exempt, each with a
 *     reason; an entry that no longer applies fails, so the allowlist cannot rot.
 * (2) `CI Pass`. Its `needs` lists every job of the workflow except those in
 *     {@link OPTIONAL_JOBS}, and its `Aggregate result` script reads
 *     `needs.<job>.result` for each of them (a job that is only listed would be waited
 *     for but never judged).
 * (3) Integration. Every workspace package (`apps/*` and `packages/*`) that has a
 *     `test:integration` script is run by a `turbo run test:integration` step of the
 *     `test-integration` job: named by `--filter=<name>`, or caught by a step that only
 *     negates filters (`--filter=!x`). A step guarded by `matrix.suite` must have a matrix
 *     leg that can satisfy its `if`.
 *
 * ## What it cannot see
 *
 * - Whether a step runs on every event: an `if:` on a guard step is not evaluated (the
 *   umbrella-branch guard runs only for PRs to staging or main and still counts).
 * - Whether a guard really fails the job: `continue-on-error` and a trailing `|| true` are
 *   not looked for.
 * - A command assembled at run time, a script that calls another script, and a `run:` that
 *   is wrapped (`bash -c "..."`, `env X=1 pnpm check:y`): only whole commands, split on
 *   newlines and `&&`, are compared.
 * - Reusable workflows and composite actions: a guard moved into one is not seen as a step.
 * - Invariant 3 reads the `if:` text for `matrix.suite == 'x'` and `startsWith(matrix.suite,
 *   'x')`; any other condition on a step is not interpreted. Sharding is not checked.
 * - Workflows other than `ci.yml`.
 *
 * Fewer than {@link MIN_GUARDS} guards in the chain, or fewer than
 * {@link MIN_INTEGRATION_PACKAGES} packages with `test:integration`, is an untrustworthy
 * scan and fails closed.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';

/** Guards the chain holds today, rounded down; a smaller read means the chain was misparsed. */
const MIN_GUARDS = 90;

/** Packages with `test:integration` today (db, seed, verticals, service-core, api). */
const MIN_INTEGRATION_PACKAGES = 5;

/** The workflow, relative to the repo root. */
const CI_FILE = '.github/workflows/ci.yml';

/** The job that gates merging, and the job that runs the integration suites. */
const CI_PASS_JOB = 'ci-pass';
const INTEGRATION_JOB = 'test-integration';

/** Guards jobs: `guards` or `guards-<n>`. */
const GUARDS_JOB = /^guards(?:-\d+)?$/;

/**
 * Guards in the `check:guards` chain that are deliberately not a CI step, each with the
 * reason. Empty today: every guard in the chain has a Guards step. Never add one to get a
 * red guard green; add the step.
 */
export const LOCAL_ONLY_GUARDS: ReadonlyMap<string, string> = new Map();

/**
 * `check:*` scripts a Guards job runs that are deliberately not in `check:guards`, each
 * with the reason. Empty today.
 */
export const CI_ONLY_GUARDS: ReadonlyMap<string, string> = new Map();

/**
 * Jobs `CI Pass` need not wait for, each with the reason. Empty today: `coverage-check` is
 * skipped on PRs to staging, but it is waited for and `skipped` is accepted for it.
 */
export const OPTIONAL_JOBS: ReadonlyMap<string, string> = new Map();

/** One invariant failure. */
export interface CiWiringViolation {
    readonly invariant: 1 | 2 | 3;
    readonly detail: string;
}

/** The allowlists, injectable for tests. */
export interface CiWiringAllowlists {
    readonly localOnlyGuards: ReadonlyMap<string, string>;
    readonly ciOnlyGuards: ReadonlyMap<string, string>;
    readonly optionalJobs: ReadonlyMap<string, string>;
}

/** Minimal shape of what is read from `ci.yml`. */
interface WorkflowStep {
    readonly name?: string;
    readonly if?: string;
    readonly run?: string;
}
interface WorkflowJob {
    readonly needs?: string | readonly string[];
    readonly steps?: readonly WorkflowStep[];
    readonly strategy?: {
        readonly matrix?: { readonly include?: readonly { readonly suite?: string }[] };
    };
}
interface Workflow {
    readonly jobs?: Readonly<Record<string, WorkflowJob>>;
}

/** A workspace package, as far as invariant 3 cares. */
export interface WorkspacePackage {
    readonly dir: string;
    readonly name: string;
    readonly hasIntegration: boolean;
}

/**
 * Maps `pnpm <script>` to the body of that script, repeatedly, so `pnpm check:x` and the
 * command it runs compare equal. Anything else is returned trimmed.
 *
 * @param input - The command and the root `scripts` table.
 * @returns The terminal command.
 */
export function resolveCommand({
    command,
    scripts
}: {
    readonly command: string;
    readonly scripts: Readonly<Record<string, string>>;
}): string {
    let current = command.trim();
    for (let depth = 0; depth < 5; depth += 1) {
        const name = /^pnpm (?:run )?([\w:.-]+)$/.exec(current)?.[1];
        const body = name === undefined ? undefined : scripts[name];
        if (body === undefined) break;
        current = body.trim();
    }
    return current;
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

/** The job ids of the workflow that are Guards jobs. */
function guardsJobIds({ workflow }: { readonly workflow: Workflow }): readonly string[] {
    return Object.keys(workflow.jobs ?? {}).filter((id) => GUARDS_JOB.test(id));
}

/**
 * Invariant 1: `check:guards` and the Guards jobs list the same guards.
 *
 * @param input - The workflow, the root `scripts` table and the guard allowlists.
 * @returns The violations found.
 */
export function checkGuardsWiring({
    workflow,
    scripts,
    allowlists
}: {
    readonly workflow: Workflow;
    readonly scripts: Readonly<Record<string, string>>;
    readonly allowlists: Pick<CiWiringAllowlists, 'localOnlyGuards' | 'ciOnlyGuards'>;
}): readonly CiWiringViolation[] {
    const violations: CiWiringViolation[] = [];
    const add = (detail: string): void => {
        violations.push({ invariant: 1, detail });
    };
    const jobs = guardsJobIds({ workflow });
    if (jobs.length === 0) {
        return [{ invariant: 1, detail: 'ci.yml has no Guards job (`guards` or `guards-<n>`)' }];
    }
    const chain = (scripts['check:guards'] ?? '')
        .split('&&')
        .map((part) => part.trim())
        .filter((part) => part.length > 0);
    if (chain.length < MIN_GUARDS) {
        return [
            {
                invariant: 1,
                detail: `only ${chain.length} command(s) in check:guards; expected at least ${MIN_GUARDS}`
            }
        ];
    }
    const chainNames = new Map<string, string>();
    for (const command of chain) {
        const name = /^pnpm (?:run )?(check:[\w:-]+)$/.exec(command)?.[1] ?? command;
        chainNames.set(name, resolveCommand({ command, scripts }));
    }
    const ciCommands = new Set<string>();
    for (const id of jobs) {
        for (const step of workflow.jobs?.[id]?.steps ?? []) {
            if (step.run === undefined) continue;
            for (const command of commandsOfRun({ run: step.run })) {
                ciCommands.add(resolveCommand({ command, scripts }));
            }
        }
    }
    const bodyToName = new Map<string, string>();
    for (const key of Object.keys(scripts)) {
        if (/^check:/.test(key) && key !== 'check:guards') {
            bodyToName.set(resolveCommand({ command: `pnpm ${key}`, scripts }), key);
        }
    }
    const { localOnlyGuards, ciOnlyGuards } = allowlists;
    for (const [name, body] of chainNames) {
        const inCi = ciCommands.has(body);
        if (!inCi && !localOnlyGuards.has(name)) {
            add(
                `${name} is in check:guards but no Guards job runs it: add a step to ci.yml (or list it in LOCAL_ONLY_GUARDS with a reason)`
            );
        }
        if (inCi && localOnlyGuards.has(name)) {
            add(`${name} is on LOCAL_ONLY_GUARDS but a Guards job runs it: remove the entry`);
        }
    }
    const chainBodies = new Set(chainNames.values());
    const inCiNames = new Set<string>();
    for (const command of ciCommands) {
        const name = bodyToName.get(command);
        if (name === undefined) continue;
        inCiNames.add(name);
        if (!chainBodies.has(command) && !ciOnlyGuards.has(name)) {
            add(
                `${name} runs in a Guards job but is not in check:guards: add it to the chain (or list it in CI_ONLY_GUARDS with a reason)`
            );
        }
        if (chainBodies.has(command) && ciOnlyGuards.has(name)) {
            add(`${name} is on CI_ONLY_GUARDS but is in check:guards: remove the entry`);
        }
    }
    for (const name of ciOnlyGuards.keys()) {
        if (!inCiNames.has(name)) {
            add(`${name} is on CI_ONLY_GUARDS but no Guards job runs it: remove the entry`);
        }
    }
    for (const name of localOnlyGuards.keys()) {
        if (!chainNames.has(name)) {
            add(`${name} is on LOCAL_ONLY_GUARDS but is not in check:guards: remove the entry`);
        }
    }
    return violations;
}

/** Reads a job's `needs` as a list (GitHub accepts a string or a list). */
function needsOf({ job }: { readonly job: WorkflowJob | undefined }): readonly string[] {
    const needs = job?.needs;
    if (needs === undefined) return [];
    return typeof needs === 'string' ? [needs] : needs;
}

/**
 * Invariant 2: `CI Pass` needs, and judges, every non-optional job.
 *
 * @param input - The workflow and the optional-jobs allowlist.
 * @returns The violations found.
 */
export function checkCiPassWiring({
    workflow,
    optionalJobs
}: {
    readonly workflow: Workflow;
    readonly optionalJobs: ReadonlyMap<string, string>;
}): readonly CiWiringViolation[] {
    const jobs = workflow.jobs ?? {};
    const pass = jobs[CI_PASS_JOB];
    if (pass === undefined) {
        return [{ invariant: 2, detail: `ci.yml has no \`${CI_PASS_JOB}\` job` }];
    }
    const violations: CiWiringViolation[] = [];
    const needs = new Set(needsOf({ job: pass }));
    const script = (pass.steps ?? []).map((step) => step.run ?? '').join('\n');
    for (const id of Object.keys(jobs)) {
        if (id === CI_PASS_JOB) continue;
        const optional = optionalJobs.has(id);
        if (!optional && !needs.has(id)) {
            violations.push({
                invariant: 2,
                detail: `CI Pass does not need \`${id}\`: add it to \`needs\` (or list it in OPTIONAL_JOBS with a reason)`
            });
        }
        if (!optional && needs.has(id) && !script.includes(`needs.${id}.result`)) {
            violations.push({
                invariant: 2,
                detail: `CI Pass needs \`${id}\` but its Aggregate script never reads needs.${id}.result`
            });
        }
        if (optional && needs.has(id)) {
            violations.push({
                invariant: 2,
                detail: `\`${id}\` is on OPTIONAL_JOBS but CI Pass needs it: remove the entry`
            });
        }
    }
    for (const id of optionalJobs.keys()) {
        if (jobs[id] === undefined) {
            violations.push({
                invariant: 2,
                detail: `\`${id}\` is on OPTIONAL_JOBS but ci.yml has no such job: remove the entry`
            });
        }
    }
    return violations;
}

/** `--filter=<x>` and `--filter <x>` values of a command. */
function filtersOf({ command }: { readonly command: string }): readonly string[] {
    return [...command.matchAll(/--filter[= ]\s*(\S+)/g)].map((m) => m[1] as string);
}

/** Suite literals an `if:` compares `matrix.suite` with, as equality or prefix. */
function suiteConditions({ condition }: { readonly condition: string }): readonly {
    readonly kind: 'eq' | 'prefix';
    readonly value: string;
}[] {
    return [
        ...[...condition.matchAll(/matrix\.suite\s*==\s*'([^']+)'/g)].map((m) => ({
            kind: 'eq' as const,
            value: m[1] as string
        })),
        ...[...condition.matchAll(/startsWith\(\s*matrix\.suite\s*,\s*'([^']+)'\s*\)/g)].map(
            (m) => ({ kind: 'prefix' as const, value: m[1] as string })
        )
    ];
}

/**
 * Invariant 3: every package with `test:integration` is run by the integration job.
 *
 * @param input - The workflow and the workspace packages.
 * @returns The violations found.
 */
export function checkIntegrationWiring({
    workflow,
    packages
}: {
    readonly workflow: Workflow;
    readonly packages: readonly WorkspacePackage[];
}): readonly CiWiringViolation[] {
    const job = workflow.jobs?.[INTEGRATION_JOB];
    if (job === undefined) {
        return [{ invariant: 3, detail: `ci.yml has no \`${INTEGRATION_JOB}\` job` }];
    }
    const violations: CiWiringViolation[] = [];
    const legs = (job.strategy?.matrix?.include ?? []).flatMap((leg) =>
        leg.suite === undefined ? [] : [leg.suite]
    );
    const named = new Set<string>();
    let negated: ReadonlySet<string> | undefined;
    for (const step of job.steps ?? []) {
        if (step.run === undefined) continue;
        for (const command of commandsOfRun({ run: step.run })) {
            if (!/\bturbo run test:integration(?::coverage)?(?:\s|$)/.test(command)) continue;
            const filters = filtersOf({ command });
            const positive = filters.filter((f) => !f.startsWith('!'));
            for (const name of positive) named.add(name);
            if (filters.length > 0 && positive.length === 0) {
                negated = new Set([...(negated ?? []), ...filters.map((f) => f.slice(1))]);
            }
            if (filters.length === 0) negated = new Set(negated ?? []);
            for (const condition of suiteConditions({ condition: step.if ?? '' })) {
                const reachable = legs.some((suite) =>
                    condition.kind === 'eq'
                        ? suite === condition.value
                        : suite.startsWith(condition.value)
                );
                if (!reachable) {
                    violations.push({
                        invariant: 3,
                        detail: `step \`${step.name ?? command}\` runs only for matrix suite '${condition.value}' but no test-integration leg matches`
                    });
                }
            }
        }
    }
    for (const pkg of packages) {
        if (!pkg.hasIntegration) continue;
        const caught = named.has(pkg.name) || (negated !== undefined && !negated.has(pkg.name));
        if (!caught) {
            violations.push({
                invariant: 3,
                detail: `${pkg.name} (${pkg.dir}) has a test:integration script but no \`${INTEGRATION_JOB}\` step runs it`
            });
        }
    }
    return violations;
}

/** Reads `apps/*` and `packages/*` manifests under a root. */
function listPackages({ root }: { readonly root: string }): readonly WorkspacePackage[] {
    const out: WorkspacePackage[] = [];
    for (const parent of ['apps', 'packages']) {
        const base = join(root, parent);
        if (!existsSync(base)) continue;
        for (const entry of readdirSync(base, { withFileTypes: true })) {
            const manifest = join(base, entry.name, 'package.json');
            if (!entry.isDirectory() || !existsSync(manifest)) continue;
            const pkg = JSON.parse(readFileSync(manifest, 'utf8')) as {
                readonly name?: string;
                readonly scripts?: Readonly<Record<string, string>>;
            };
            out.push({
                dir: `${parent}/${entry.name}`,
                name: pkg.name ?? `${parent}/${entry.name}`,
                hasIntegration: pkg.scripts?.['test:integration'] !== undefined
            });
        }
    }
    return out.sort((a, b) => a.dir.localeCompare(b.dir));
}

/**
 * Runs the guard over a tree.
 *
 * @param input - Optional repo root and allowlists (injectable for tests).
 * @returns The exit code and the report text.
 */
export function run({
    root,
    allowlists
}: {
    readonly root?: string;
    readonly allowlists?: CiWiringAllowlists;
} = {}): { readonly exitCode: 0 | 1; readonly output: string } {
    const repoRoot = root ?? resolve(import.meta.dirname, '..');
    const lists: CiWiringAllowlists = allowlists ?? {
        localOnlyGuards: LOCAL_ONLY_GUARDS,
        ciOnlyGuards: CI_ONLY_GUARDS,
        optionalJobs: OPTIONAL_JOBS
    };
    const lines = [
        '=== GUARD: ci.yml wires every guard, CI Pass and every integration package ==='
    ];
    const workflow = parse(readFileSync(join(repoRoot, CI_FILE), 'utf8')) as Workflow;
    const rootPkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8')) as {
        readonly scripts?: Readonly<Record<string, string>>;
    };
    const scripts = rootPkg.scripts ?? {};
    const packages = listPackages({ root: repoRoot });
    const integrationCount = packages.filter((pkg) => pkg.hasIntegration).length;
    if (integrationCount < MIN_INTEGRATION_PACKAGES) {
        lines.push(
            `ERROR: only ${integrationCount} package(s) with test:integration found; expected at least ${MIN_INTEGRATION_PACKAGES}.`
        );
        return { exitCode: 1, output: lines.join('\n') };
    }
    const violations = [
        ...checkGuardsWiring({ workflow, scripts, allowlists: lists }),
        ...checkCiPassWiring({ workflow, optionalJobs: lists.optionalJobs }),
        ...checkIntegrationWiring({ workflow, packages })
    ];
    if (violations.length > 0) {
        for (const item of violations) lines.push(`FAIL (${item.invariant}) ${item.detail}`);
        return { exitCode: 1, output: lines.join('\n') };
    }
    const guardJobs = guardsJobIds({ workflow }).length;
    lines.push(
        `OK: ${guardJobs} Guards job(s) match check:guards; CI Pass needs ${Object.keys(workflow.jobs ?? {}).length - 1 - lists.optionalJobs.size} job(s); ${integrationCount} integration package(s) covered.`
    );
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
