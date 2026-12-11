/**
 * @fileoverview Wiring test for `.github/workflows/flake-hunt.yml` and its composite
 * `.github/actions/flake-hunt-attempt` (HOS-2803, T-2.9, AC-F2-1).
 *
 * The checks read the YAML as text through small structural helpers (the `on:` keys,
 * one job's body, one step's block, a top-level mapping), never a loose `toContain`
 * on the whole file. A real YAML parser is not available to `scripts/`: `yaml` is a
 * dependency of `packages/help` only (see `ci-guards-split.test.ts`), and adding one
 * is a dependency decision this test does not take.
 *
 * Pinned:
 *
 * - triggers: `push` to `flake-hunt/**` and `workflow_dispatch`, nothing else;
 *   concurrency per pushed branch with cancel-in-progress; `permissions: contents: read`;
 * - no expression is interpolated into a shell (`run:`); `inputs.*` is read only in the
 *   validate step's `env:`;
 * - both attempt jobs: `fail-fast: false`, the matrix from validate, the composite;
 * - the aggregate job's full `needs:` list and its `always()` condition;
 * - the artifact contracts between every upload and its download, and
 *   `overwrite: true` on every upload;
 * - fidelity with CI: the attempt runs the task through turbo, fresh (`--only --force`),
 *   records turbo's run summary; and every workflow-level env value is one CI also
 *   sets (same placeholder) and turbo passes (`globalEnv`);
 * - the Postgres/Redis services and the tuning step are ci.yml's, byte for byte.
 *
 * Each rule is proved with one mutation of the real file.
 */
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ATTEMPT_SUMMARY_FILE } from '../ci/aggregate-flake-reports.js';
import { jobBodyLines, jobBodyText } from './helpers/ci-guards-jobs.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const read = (file: string): string => readFileSync(path.join(repoRoot, file), 'utf8');
const workflow = read('.github/workflows/flake-hunt.yml');
const composite = read('.github/actions/flake-hunt-attempt/action.yml');
const ciYml = read('.github/workflows/ci.yml');
const turbo = JSON.parse(read('turbo.json')) as { globalEnv: readonly string[] };

/** Builds the GitHub expression text for `body` (no placeholder inside a plain string). */
const ghExpr = (body: string): string => `$\{{ ${body} }}`;

/** The only expression allowed inside a `run:` script (a trusted runner value). */
const ALLOWED_RUN_EXPRESSIONS = new Set([ghExpr('job.services.postgres.id')]);

/** Indentation width of a line. */
const indentOf = (line: string): number => line.length - line.trimStart().length;

/** The lines nested under the line at `index` (blank lines included, trailing ones cut). */
function childLines(lines: readonly string[], index: number): readonly string[] {
    const own = indentOf(lines[index] ?? '');
    const out: string[] = [];
    for (const line of lines.slice(index + 1)) {
        if (line.trim() !== '' && indentOf(line) <= own) break;
        out.push(line);
    }
    while (out.length > 0 && (out.at(-1) ?? '').trim() === '') out.pop();
    return out;
}

/** A top-level (column 0) mapping as `key: value` pairs of its direct children. */
function topLevelMapping(source: string, key: string): Readonly<Record<string, string>> {
    const lines = source.split('\n');
    const at = lines.indexOf(`${key}:`);
    if (at < 0) return {};
    const out: Record<string, string> = {};
    for (const line of childLines(lines, at)) {
        const match = /^ {2}([A-Za-z0-9_-]+):\s*(.*)$/.exec(line);
        if (match) out[match[1] as string] = (match[2] ?? '').trim();
    }
    return out;
}

/** Every `run:` script in a YAML text, inline or block scalar. */
function runScripts(source: string): readonly string[] {
    const lines = source.split('\n');
    const scripts: string[] = [];
    lines.forEach((line, index) => {
        const match = /^(\s*)(?:- )?run:\s*(.*)$/.exec(line);
        if (!match) return;
        const rest = match[2] ?? '';
        if (!/^[|>][-+]?\s*$/.test(rest)) {
            scripts.push(rest);
            return;
        }
        const indent = (match[1] ?? '').length;
        const body: string[] = [];
        for (const next of lines.slice(index + 1)) {
            if (next.trim() !== '' && indentOf(next) <= indent) break;
            body.push(next);
        }
        scripts.push(body.join('\n'));
    });
    return scripts;
}

/** Expressions inside `run:` scripts that are not on the allowlist. */
function unsafeRunExpressions(source: string): readonly string[] {
    return runScripts(source).flatMap((script) =>
        [...script.matchAll(/\$\{\{[^}]*\}\}/g)]
            .map((match) => match[0])
            .filter((expr) => !ALLOWED_RUN_EXPRESSIONS.has(expr))
    );
}

/** One `- uses:` / `- name:` list item and its `with:` keys. */
interface StepBlock {
    readonly uses: string;
    readonly name: string;
    readonly with: Readonly<Record<string, string>>;
    readonly text: string;
}

/** Every list item that is a step (has `uses:` or `run:`), with its `with:` mapping. */
function steps(source: string): readonly StepBlock[] {
    const lines = source.split('\n');
    const out: StepBlock[] = [];
    lines.forEach((line, index) => {
        if (!/^\s*- (?:name|uses|id|if|run|shell|env|with|continue-on-error):/.test(line)) return;
        const block = [line.replace('- ', '  '), ...childLines(lines, index)];
        const text = block.join('\n');
        if (!/^\s*(?:uses|run):/m.test(text)) return;
        const field = (key: string): string =>
            new RegExp(`^ *${key}:\\s*(.+)$`, 'm').exec(text)?.[1]?.trim() ?? '';
        const withAt = block.findIndex((item) => /^\s*with:\s*$/.test(item));
        const withMap: Record<string, string> = {};
        if (withAt >= 0) {
            for (const item of childLines(block, withAt)) {
                const match = /^\s*([A-Za-z0-9_-]+):\s*(.*)$/.exec(item);
                if (match && indentOf(item) === indentOf(block[withAt] ?? '') + 2) {
                    withMap[match[1] as string] = (match[2] ?? '').trim();
                }
            }
        }
        out.push({ uses: field('uses'), name: field('name'), with: withMap, text });
    });
    return out;
}

/** The `needs:` of one job, flow list or single value. */
function needsOf({ source, job }: { readonly source: string; readonly job: string }) {
    const line = jobBodyLines({ source, job }).find((item) => /^ {4}needs:/.test(item)) ?? '';
    const value = line.replace(/^ {4}needs:\s*/, '').trim();
    return value.startsWith('[')
        ? value
              .slice(1, -1)
              .split(',')
              .map((item) => item.trim())
        : [value];
}

/** The `services:` block of one job, as text. */
function servicesBlock({ source, job }: { readonly source: string; readonly job: string }): string {
    const lines = jobBodyLines({ source, job });
    const start = lines.indexOf('    services:');
    if (start < 0) return '';
    return ['    services:', ...childLines(lines, start)].join('\n');
}

/** The script of the Postgres tuning step of one job. */
function tuningScript({ source, job }: { readonly source: string; readonly job: string }): string {
    const body = jobBodyLines({ source, job });
    const at = body.findIndex((line) => line.includes('- name: Tune the integration Postgres'));
    return at < 0 ? '' : (runScripts(body.slice(at).join('\n'))[0] ?? '');
}

/** Top-level trigger names under `on:` and the branch filter of `push`. */
function triggers(source: string): {
    readonly events: readonly string[];
    readonly pushBranches: readonly string[];
} {
    const lines = source.split('\n');
    const at = lines.indexOf('on:');
    const children = childLines(lines, at);
    const events = children
        .map((line) => /^ {2}([a-z_]+):/.exec(line)?.[1])
        .filter((item): item is string => item !== undefined);
    const pushAt = children.indexOf('  push:');
    const pushBranches =
        pushAt < 0
            ? []
            : childLines(children, pushAt)
                  .map((line) => /^ {6}- '?([^']+)'?$/.exec(line)?.[1])
                  .filter((item): item is string => item !== undefined);
    return { events, pushBranches };
}

/** Resolves a ci.yml env value to the placeholder it falls back to without secrets. */
function ciFallback(value: string): string | undefined {
    const unquoted = value.replace(/^'(.*)'$/, '$1');
    if (!unquoted.includes('${{')) return unquoted;
    const match = /^\$\{\{ secrets\.[A-Z_]+ \|\| '([^']+)' \}\}(.*)$/.exec(unquoted);
    return match ? `${match[1]}${match[2]}` : undefined;
}

/** Tells whether turbo's globalEnv passes `name` (exact or `PREFIX_*`). */
function inGlobalEnv(name: string): boolean {
    return turbo.globalEnv.some((entry) =>
        entry.endsWith('*') ? name.startsWith(entry.slice(0, -1)) : entry === name
    );
}

describe('flake-hunt.yml: triggers, concurrency, permissions', () => {
    it('runs on push to flake-hunt/** and on workflow_dispatch, nothing else', () => {
        expect(triggers(workflow)).toEqual({
            events: ['push', 'workflow_dispatch'],
            pushBranches: ['flake-hunt/**']
        });
        const widened = workflow.replace(
            "      - 'flake-hunt/**'",
            "      - 'flake-hunt/**'\n      - staging"
        );
        expect(triggers(widened).pushBranches).toEqual(['flake-hunt/**', 'staging']);
    });

    it('cancels the previous hunt of the same pushed branch, never a dispatched one', () => {
        expect(topLevelMapping(workflow, 'concurrency')).toEqual({
            group: `flake-hunt-${ghExpr("github.event_name == 'push' && github.ref || github.run_id")}`,
            'cancel-in-progress': 'true'
        });
    });

    it('grants contents: read and nothing else, with no job-level override', () => {
        expect(topLevelMapping(workflow, 'permissions')).toEqual({ contents: 'read' });
        expect(workflow.match(/^\s*permissions:/gm)).toHaveLength(1);
        const mutated = workflow.replace('  contents: read', '  contents: write');
        expect(topLevelMapping(mutated, 'permissions')).not.toEqual({ contents: 'read' });
    });

    it('declares the seven dispatch inputs', () => {
        const lines = workflow.split('\n');
        const at = lines.indexOf('    inputs:');
        const names = childLines(lines, at)
            .map((line) => /^ {6}([a-z_]+):\s*$/.exec(line)?.[1])
            .filter(Boolean);
        expect(names).toEqual([
            'package',
            'task',
            'files',
            'repeat',
            'retry',
            'shuffle',
            'with_postgres',
            'shard'
        ]);
    });
});

describe('flake-hunt.yml: shell safety', () => {
    it('interpolates no expression into a shell, in the workflow or the composite', () => {
        expect(unsafeRunExpressions(workflow)).toEqual([]);
        expect(unsafeRunExpressions(composite)).toEqual([]);
        const mutated = workflow.replace(
            'run: pnpm exec tsx scripts/ci/flake-hunt-inputs.ts',
            `run: echo "${ghExpr('inputs.package')}"`
        );
        expect(unsafeRunExpressions(mutated)).toEqual([ghExpr('inputs.package')]);
    });

    it('reads inputs.* only in the env of the validate step', () => {
        const uses = workflow
            .split('\n')
            .filter((line) => line.includes(ghExpr('inputs.').slice(0, -3)));
        expect(uses).toHaveLength(8);
        for (const line of uses) {
            expect(line).toMatch(/^ {10}FH_[A-Z_]+: \$\{\{ inputs\.[a-z_]+ \}\}$/);
        }
        const plan = steps(jobBodyText({ source: workflow, job: 'validate' })).find((step) =>
            step.text.includes('flake-hunt-inputs.ts')
        );
        expect(plan?.text).toContain(`FH_EVENT: ${ghExpr('github.event_name')}`);
    });
});

describe('flake-hunt.yml: jobs', () => {
    it.each(['attempt', 'attempt-postgres'])('%s runs the matrix with fail-fast: false', (job) => {
        const body = jobBodyText({ source: workflow, job });
        expect(body.match(/fail-fast:.*/g)).toEqual(['fail-fast: false']);
        expect(body).toContain(`matrix: ${ghExpr('fromJSON(needs.validate.outputs.matrix)')}`);
        const call = steps(body).find(
            (step) => step.uses === './.github/actions/flake-hunt-attempt'
        );
        expect(Object.keys(call?.with ?? {}).sort()).toEqual(
            [
                'attempt',
                'files',
                'package',
                'package-dir',
                'retry',
                'shard',
                'shuffle',
                'task'
            ].sort()
        );
        expect(needsOf({ source: workflow, job })).toEqual(['validate', 'build']);
    });

    it('starts the services only when with_postgres is set', () => {
        expect(jobBodyText({ source: workflow, job: 'attempt' })).toContain(
            "if: needs.validate.outputs.with_postgres != 'true'"
        );
        expect(servicesBlock({ source: workflow, job: 'attempt' })).toBe('');
        expect(jobBodyText({ source: workflow, job: 'attempt-postgres' })).toContain(
            "if: needs.validate.outputs.with_postgres == 'true'"
        );
    });

    it('aggregates after every job, even when attempts fail', () => {
        expect(needsOf({ source: workflow, job: 'aggregate' })).toEqual([
            'validate',
            'build',
            'attempt',
            'attempt-postgres'
        ]);
        const body = jobBodyText({ source: workflow, job: 'aggregate' });
        expect(body).toContain("    if: always() && needs.validate.result == 'success'");
        const dropped = workflow.replace(
            'needs: [validate, build, attempt, attempt-postgres]',
            'needs: [validate, build, attempt]'
        );
        expect(needsOf({ source: dropped, job: 'aggregate' })).not.toContain('attempt-postgres');
    });
});

describe('flake-hunt.yml: artifacts', () => {
    const all = [...steps(workflow), ...steps(composite)];
    const uploads = all.filter((step) => step.uses.startsWith('actions/upload-artifact@'));
    const downloads = all.filter((step) => step.uses.startsWith('actions/download-artifact@'));

    it('sets overwrite: true on every upload (re-running failed jobs uploads again)', () => {
        expect(uploads.map((step) => step.with.name)).toEqual([
            'flake-hunt-build',
            'flake-report',
            `flake-attempt-${ghExpr('inputs.attempt')}`
        ]);
        for (const step of uploads) expect(step.with.overwrite, step.with.name).toBe('true');
    });

    it('downloads the build under the exact name it was uploaded with', () => {
        expect(downloads.find((step) => step.with.name !== undefined)?.with.name).toBe(
            'flake-hunt-build'
        );
    });

    it('collects every attempt summary: upload name, download pattern and file name agree', () => {
        const collect = downloads.find((step) => step.with.pattern !== undefined);
        expect(collect?.with).toMatchObject({
            pattern: 'flake-attempt-*',
            'merge-multiple': 'true'
        });
        const pattern = new RegExp(`^${(collect?.with.pattern ?? '').replace('*', '.+')}$`);
        expect(pattern.test('flake-attempt-7')).toBe(true);
        expect(pattern.test('flake-hunt-build')).toBe(false);
        expect(pattern.test('flake-report')).toBe(false);
        // The composite writes attempt-$FH_ATTEMPT.json; aggregate reads ATTEMPT_SUMMARY_FILE.
        expect(composite).toContain('--out "$RUNNER_TEMP/flake-hunt/out/attempt-$FH_ATTEMPT.json"');
        expect(ATTEMPT_SUMMARY_FILE.test('attempt-7.json')).toBe(true);
        const upload = uploads.find((step) => step.with.name?.startsWith('flake-attempt-'));
        expect(upload?.with.path).toBe(`${ghExpr('runner.temp')}/flake-hunt/out/`);
        expect(collect?.with.path).toBe(`${ghExpr('runner.temp')}/flake-hunt/attempts`);
        expect(workflow).toContain('--dir "$RUNNER_TEMP/flake-hunt/attempts"');
    });
});

describe('fidelity with CI', () => {
    it('runs the task through turbo, fresh, and records the run summary', () => {
        const run = runScripts(composite).find((script) => script.includes('turbo run'));
        expect(run).toContain(
            'VITEST_ARGS="$args" pnpm turbo run "$FH_TASK" --filter="$FH_PACKAGE" --only --force --summarize'
        );
        expect(run).not.toContain('pnpm --filter');
        expect(run).toContain('rm -rf .turbo/runs');
        const summarize = runScripts(composite).find((script) =>
            script.includes('aggregate-flake-reports.ts summarize')
        );
        expect(summarize).toContain('--turbo-summary-dir "$GITHUB_WORKSPACE/.turbo/runs"');
        expect(summarize).toContain('--task-id "$FH_PACKAGE#$FH_TASK"');
    });

    it('sets only workflow env that CI also sets (same placeholder) and turbo passes', () => {
        const ours = topLevelMapping(workflow, 'env');
        const ci = topLevelMapping(ciYml, 'env');
        expect(Object.keys(ours).length).toBeGreaterThan(10);
        for (const [name, value] of Object.entries(ours)) {
            expect(inGlobalEnv(name), `${name} is not in turbo globalEnv`).toBe(true);
            expect(ci[name], `${name} is not in ci.yml env`).toBeDefined();
            expect(ciFallback(ci[name] ?? ''), name).toBe(value.replace(/^'(.*)'$/, '$1'));
        }
    });

    it('would catch a workflow env value CI does not set', () => {
        const leaked = workflow.replace(
            'env:\n  HOSPEDA_API_URL',
            'env:\n  LEAKY_VAR: x\n  HOSPEDA_API_URL'
        );
        expect(Object.keys(topLevelMapping(leaked, 'env'))).toContain('LEAKY_VAR');
        expect(inGlobalEnv('LEAKY_VAR')).toBe(false);
    });

    it('carries the services of ci.yml test-integration byte for byte', () => {
        const ours = servicesBlock({ source: workflow, job: 'attempt-postgres' });
        expect(ours).toContain('image: postgres:15-alpine');
        expect(ours).toBe(servicesBlock({ source: ciYml, job: 'test-integration' }));
        const drifted = workflow.replace('--health-retries 5', '--health-retries 6');
        expect(servicesBlock({ source: drifted, job: 'attempt-postgres' })).not.toBe(
            servicesBlock({ source: ciYml, job: 'test-integration' })
        );
    });

    it('gives each attempt the per-leg timeout of ci.yml (test-unit and test-integration)', () => {
        const timeout = ({ source, job }: { readonly source: string; readonly job: string }) =>
            jobBodyLines({ source, job })
                .map((line) => /^ {4}timeout-minutes: (\d+)$/.exec(line)?.[1])
                .filter((value) => value !== undefined);
        // test-unit allows 50 min at the job level for its coverage path only; the
        // everyday (no-coverage) cap an attempt mirrors is the step-level one.
        const unitLines = jobBodyLines({ source: ciYml, job: 'test-unit' });
        const stepAt = unitLines.findIndex((line) =>
            /^ {6}- name: Run tests without coverage/.test(line)
        );
        const nextStep = unitLines.findIndex(
            (line, index) => index > stepAt && /^ {6}- name:/.test(line)
        );
        const unitStepCap = unitLines
            .slice(stepAt, nextStep === -1 ? undefined : nextStep)
            .map((line) => /^ {8}timeout-minutes: (\d+)$/.exec(line)?.[1])
            .filter((value) => value !== undefined);
        expect(stepAt).toBeGreaterThan(-1);
        const ci = [...unitStepCap, ...timeout({ source: ciYml, job: 'test-integration' })];
        expect(ci).toHaveLength(2);
        expect(new Set(ci).size).toBe(1);
        expect(timeout({ source: workflow, job: 'attempt' })).toEqual([ci[0]]);
        expect(timeout({ source: workflow, job: 'attempt-postgres' })).toEqual([ci[0]]);
    });

    it('carries the Postgres tuning step of ci.yml test-integration byte for byte', () => {
        const ours = tuningScript({ source: workflow, job: 'attempt-postgres' });
        expect(ours).toContain('max_locks_per_transaction = 1024');
        expect(ours).toBe(tuningScript({ source: ciYml, job: 'test-integration' }));
    });
});

/**
 * Runs the composite's real `run` script in a throwaway directory, with a stub `pnpm`
 * on PATH that records what turbo would have received: whether VITEST_SHARD is set
 * (and to what), VITEST_ARGS, and the arguments.
 */
function runAttemptScript({ shard }: { readonly shard: string }) {
    const script = runScripts(composite).find((item) => item.includes('turbo run')) ?? '';
    const dir = mkdtempSync(path.join(tmpdir(), 'flake-attempt-'));
    try {
        mkdirSync(path.join(dir, 'bin'));
        const record = path.join(dir, 'record.txt');
        writeFileSync(
            path.join(dir, 'bin', 'pnpm'),
            `#!/usr/bin/env bash\nprintf 'shard=%s\\nargs=%s\\ncmd=%s\\n' "\${VITEST_SHARD-<unset>}" "$VITEST_ARGS" "$*" > '${record}'\n`
        );
        chmodSync(path.join(dir, 'bin', 'pnpm'), 0o755);
        writeFileSync(path.join(dir, 'out.txt'), '');
        const { env } = process;
        const result = spawnSync('bash', ['-c', script], {
            cwd: dir,
            encoding: 'utf8',
            env: {
                PATH: `${path.join(dir, 'bin')}:${env.PATH ?? ''}`,
                GITHUB_OUTPUT: path.join(dir, 'out.txt'),
                GITHUB_RUN_ID: '1',
                FH_ATTEMPT: '1',
                FH_PACKAGE: 'hospeda-web',
                FH_PACKAGE_DIR: 'apps/web',
                FH_TASK: 'test',
                FH_FILES: '',
                FH_RETRY: '0',
                FH_SHUFFLE: 'false',
                FH_SHARD: shard
            }
        });
        expect(result.status, result.stderr).toBe(0);
        const lines = readFileSync(record, 'utf8').split('\n');
        const field = (key: string) =>
            lines.find((line) => line.startsWith(`${key}=`))?.slice(key.length + 1);
        return { shard: field('shard'), args: field('args') ?? '', cmd: field('cmd') ?? '' };
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

describe('flake-hunt-attempt composite: VITEST_SHARD, as ci.yml passes it', () => {
    it('exports VITEST_SHARD=N/M when a shard is given, never a --shard flag', () => {
        const seen = runAttemptScript({ shard: '2/5' });
        expect(seen.shard).toBe('2/5');
        expect(seen.args).not.toContain('--shard');
        expect(seen.cmd).toBe('turbo run test --filter=hospeda-web --only --force --summarize');
    });

    it('leaves VITEST_SHARD unset, not empty, without a shard (like an unsharded CI leg)', () => {
        expect(runAttemptScript({ shard: '' }).shard).toBe('<unset>');
    });

    it('declares the shard input and hands it to the run step only through env', () => {
        expect(composite).toMatch(
            /^ {2}shard:\n {4}description: .+\n {4}required: false\n {4}default: ''$/m
        );
        expect(composite).toContain(`FH_SHARD: ${ghExpr('inputs.shard')}`);
    });

    it('matches ci.yml: every CI test leg shards through VITEST_SHARD, never VITEST_ARGS', () => {
        const shardLines = ciYml.split('\n').filter((line) => /^\s+VITEST_SHARD:/.test(line));
        expect(shardLines.length).toBeGreaterThanOrEqual(4);
        for (const line of ciYml.split('\n').filter((item) => /^\s+VITEST_ARGS:/.test(item))) {
            expect(line).not.toContain('--shard');
        }
    });
});

describe('flake-hunt-attempt composite', () => {
    it('passes --retry, both reporters, the json output file and shuffle through VITEST_ARGS', () => {
        const run = runScripts(composite).find((script) => script.includes('turbo run')) ?? '';
        expect(run).toContain(
            'args="--reporter=default --reporter=json --outputFile.json=.vitest-report/flake-hunt-report.json --retry=$FH_RETRY"'
        );
        expect(run).toContain('args="$args --sequence.shuffle --sequence.seed=$seed"');
        expect(run).toContain('args="$args $FH_FILES"');
    });

    it('summarizes and uploads even when the task fails', () => {
        const after = steps(composite).filter(
            (step) =>
                step.text.includes('aggregate-flake-reports.ts summarize') ||
                step.uses.startsWith('actions/upload-artifact@')
        );
        expect(after).toHaveLength(2);
        for (const step of after) expect(step.text).toMatch(/^\s*if: always\(\)$/m);
    });
});
