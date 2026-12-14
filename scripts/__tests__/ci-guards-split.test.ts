/**
 * @fileoverview Wiring test for the two parallel CI Guards jobs (HOS-2802, T-1.7, AC-F1-7).
 *
 * The old `guards` job ran about 120 steps in series. It is now `guards-1` and `guards-2`,
 * and the split can rot silently in three ways, each of which this file fails on:
 *
 * 1. a guard listed in `pnpm check:guards` that neither job runs (a step lost in the move,
 *    or a new guard added to the chain only);
 * 2. a command that runs twice, in both jobs or twice in one (a step copied instead of moved,
 *    which pays twice for nothing and hides that the balance is off);
 * 3. `ci-pass` not requiring both jobs (a red half would then merge). Its `Aggregate result`
 *    script is EXECUTED here with fake job results, not matched as text.
 *
 * The checks run on text; `scripts/check-ci-guard-wiring.ts` (HOS-2804) parses the workflow
 * with `yaml` and covers the same ground structurally. Block scalars (`run: |`) are read, so a guard written that way still counts. Each rule is also proved against the real workflow with one mutation, so a
 * rule that stopped looking would turn red here instead of passing for the wrong reason.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    type CiJobStep,
    GUARDS_JOB_IDS,
    guardsJobsBlock,
    jobBodyLines,
    jobBodyText,
    stepsOfJob
} from './helpers/ci-guards-jobs';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const ciYml = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');
const rootPkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
    readonly scripts: Readonly<Record<string, string>>;
};

/**
 * Commands both jobs run on purpose: the preparation each one needs to be a job of its own.
 * Checkout and setup are `uses:` steps with no `run:`, so only the baseline step is here.
 */
const SHARED_PREPARATION = ['bash scripts/resolve-ci-baseline.sh'] as const;

/** Maps a `run:` command to what it executes: `pnpm <script>` becomes the script body. */
function resolveCommand({
    command,
    scripts
}: {
    readonly command: string;
    readonly scripts: Readonly<Record<string, string>>;
}): string {
    const name = /^pnpm (?:run )?(\S+)$/.exec(command.trim())?.[1];
    return name !== undefined && scripts[name] !== undefined ? scripts[name] : command.trim();
}

/** Commands chained by `pnpm check:guards`, as the script body each one executes. */
function checkGuardsCommands({
    scripts
}: {
    readonly scripts: Readonly<Record<string, string>>;
}): readonly { readonly command: string; readonly body: string }[] {
    return (scripts['check:guards'] ?? '')
        .split('&&')
        .map((part) => part.trim())
        .filter((command) => command.length > 0)
        .map((command) => ({ command, body: resolveCommand({ command, scripts }) }));
}

/** Parses the `needs:` list of one job. */
function needsOf({ source, job }: { readonly source: string; readonly job: string }): string[] {
    const lines = jobBodyLines({ source, job });
    const at = lines.findIndex((line) => /^ {4}needs:\s*$/.test(line));
    if (at < 0) return [];
    const out: string[] = [];
    for (const line of lines.slice(at + 1)) {
        const item = /^ {6}- (\S+)\s*$/.exec(line);
        if (!item) break;
        out.push(item[1] as string);
    }
    return out;
}

/** Every `needs.<job>.result` the aggregation script reads. */
const RESULT_REF = /\$\{\{\s*needs\.([\w-]+)\.result\s*\}\}/g;

/** Runs the real `Aggregate result` script of ci-pass with the given job results. */
function runAggregate({
    script,
    results
}: {
    readonly script: string;
    readonly results: Readonly<Record<string, string>>;
}): number {
    const body = script.replace(RESULT_REF, (_all, job: string) => results[job] ?? 'success');
    return spawnSync('bash', ['-c', body], { encoding: 'utf8' }).status ?? -1;
}

/**
 * Executes the `Aggregate result` script of ci-pass with fake results. It must exit 0 when
 * every job succeeded, and non-zero when either Guards job is failure, cancelled or skipped.
 * Running it, instead of matching its text, also catches a job wrongly allowed to skip or a
 * success branch that no longer matches.
 */
function aggregateViolations({ ci }: { readonly ci: string }): readonly string[] {
    const step = stepsOfJob({ lines: jobBodyLines({ source: ci, job: 'ci-pass' }) }).find(
        (candidate) => candidate.name === 'Aggregate result'
    );
    if (step === undefined || step.run === '') {
        return ['ci-pass has no `Aggregate result` run script'];
    }
    const jobs = new Set([...step.run.matchAll(RESULT_REF)].map((m) => m[1] as string));
    const allGreen = Object.fromEntries([...jobs].map((job) => [job, 'success']));
    const out: string[] = [];
    if (runAggregate({ script: step.run, results: allGreen }) !== 0) {
        out.push('ci-pass aggregation fails even when every job succeeded');
    }
    for (const job of GUARDS_JOB_IDS) {
        for (const result of ['failure', 'cancelled', 'skipped']) {
            if (runAggregate({ script: step.run, results: { ...allGreen, [job]: result } }) === 0) {
                out.push(`ci-pass aggregation passes with ${job} = ${result}`);
            }
        }
    }
    return out;
}

/**
 * Every way the split can be wrong, as readable messages. Empty means the split is sound.
 *
 * @param input.ci - Text of the workflow.
 * @param input.scripts - `scripts` of the root `package.json`.
 */
function guardsSplitViolations({
    ci,
    scripts
}: {
    readonly ci: string;
    readonly scripts: Readonly<Record<string, string>>;
}): readonly string[] {
    const violations: string[] = [];
    const stepsByJob = new Map<string, readonly CiJobStep[]>();
    for (const job of GUARDS_JOB_IDS) {
        const lines = jobBodyLines({ source: ci, job });
        if (lines.length === 0) violations.push(`job ${job} is missing from ci.yml`);
        stepsByJob.set(job, stepsOfJob({ lines }));
        const name = /^ {4}name:\s*(.+?)\s*$/m.exec(lines.join('\n'))?.[1] ?? '';
        if (!name.startsWith('Guards')) {
            violations.push(`job ${job} is named "${name}"; the name must start with "Guards"`);
        }
    }

    // What each job executes: every command of every `run:`, a block scalar included,
    // keyed by working directory (the same `bun test` in two folders is two steps).
    const INVOCATION = /^(?:pnpm|bash|tsx|npx|bun|node)\b/;
    const executed = (job: string): Map<string, number> => {
        const counts = new Map<string, number>();
        for (const step of stepsByJob.get(job) ?? []) {
            for (const command of step.commands) {
                if (!INVOCATION.test(command)) continue;
                const key = `${step.workingDirectory}::${resolveCommand({ command, scripts })}`;
                counts.set(key, (counts.get(key) ?? 0) + 1);
            }
        }
        return counts;
    };
    const [first, second] = GUARDS_JOB_IDS.map(executed) as [
        Map<string, number>,
        Map<string, number>
    ];
    const has = (counts: Map<string, number>, body: string): boolean => counts.has(`::${body}`);

    // 1. Every guard of the chain runs in one of the jobs.
    for (const { command, body } of checkGuardsCommands({ scripts })) {
        if (!has(first, body) && !has(second, body)) {
            violations.push(`check:guards chains "${command}" but neither Guards job runs it`);
        }
    }

    // 2. No command runs twice: not in both jobs, not twice in one, except the preparation.
    const shared = (key: string): boolean =>
        SHARED_PREPARATION.some((command) => `::${command}` === key);
    for (const [index, counts] of [first, second].entries()) {
        for (const [key, count] of counts) {
            if (count > 1 && !shared(key)) {
                violations.push(
                    `"${key.slice(2)}" runs ${count} times in ${GUARDS_JOB_IDS[index]}`
                );
            }
        }
    }
    for (const key of first.keys()) {
        if (second.has(key) && !shared(key)) {
            violations.push(`"${key.slice(2)}" runs in both ${GUARDS_JOB_IDS.join(' and ')}`);
        }
    }

    // 3. ci-pass needs both jobs, and its aggregation fails when either one does not succeed.
    const needs = needsOf({ source: ci, job: 'ci-pass' });
    for (const job of GUARDS_JOB_IDS) {
        if (!needs.includes(job)) violations.push(`ci-pass does not list ${job} in needs`);
    }
    violations.push(...aggregateViolations({ ci }));
    if (needs.includes('guards')) violations.push('ci-pass still needs the retired `guards` job');
    return violations;
}

/** Applies one literal replacement and fails loudly when the mutation did not apply. */
function mutate({
    source,
    from,
    to
}: {
    readonly source: string;
    readonly from: string;
    readonly to: string;
}): string {
    expect(source, `mutation anchor not found: ${from}`).toContain(from);
    return source.replace(from, to);
}

describe('CI Guards split (HOS-2802, T-1.7)', () => {
    it('is sound on the real workflow', () => {
        expect(guardsSplitViolations({ ci: ciYml, scripts: rootPkg.scripts })).toEqual([]);
    });

    it('splits the work: both jobs carry guard steps, and the old single job is gone', () => {
        for (const job of GUARDS_JOB_IDS) {
            const runs = stepsOfJob({ lines: jobBodyLines({ source: ciYml, job }) }).filter(
                (step) => step.run.length > 0
            );
            expect(runs.length, job).toBeGreaterThan(20);
        }
        expect(jobBodyLines({ source: ciYml, job: 'guards' })).toEqual([]);
    });

    it('keeps the diff baseline and the setup in both jobs (each is a job of its own)', () => {
        for (const job of GUARDS_JOB_IDS) {
            const text = jobBodyText({ source: ciYml, job });
            expect(text, job).toContain('run: bash scripts/resolve-ci-baseline.sh');
            expect(text, job).toContain('uses: ./.github/actions/setup');
            expect(text, job).toContain('fetch-depth: 0');
        }
    });

    it('exposes both halves to the older single-job wiring tests, in the original order', () => {
        const block = guardsJobsBlock(ciYml);
        const order = [
            'Reject commercial values in billing code (GUARD:G7)',
            'Check successor first charge after its window (GUARD:G-R1-B)',
            'Check no path reactivates or refunds a retained succession payment (GUARD:G-R1-D)',
            'Check seed dual-write rule (HOS-25 T-024)',
            'Test scripts/ tooling and guards'
        ];
        const at = order.map((name) => block.indexOf(name));
        expect(at.every((index) => index >= 0)).toBe(true);
        expect(at).toEqual([...at].sort((a, b) => a - b));
    });

    describe('mutations (each rule fails on its own break)', () => {
        it('fails when a guard of check:guards is in neither job', () => {
            const ci = mutate({
                source: ciYml,
                from: '        run: pnpm check:succession-retention\n',
                to: '        run: echo succession-retention moved nowhere\n'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                'check:guards chains "pnpm check:succession-retention" but neither Guards job runs it'
            ]);
        });

        it('fails when a guard listed in the chain is not in CI at all', () => {
            const scripts = {
                ...rootPkg.scripts,
                'check:guards': `${rootPkg.scripts['check:guards']} && pnpm check:brand-new-guard`,
                'check:brand-new-guard': 'tsx scripts/check-brand-new-guard.ts'
            };
            expect(guardsSplitViolations({ ci: ciYml, scripts })).toEqual([
                'check:guards chains "pnpm check:brand-new-guard" but neither Guards job runs it'
            ]);
        });

        it('fails when a guard step runs in both jobs', () => {
            // `check:commercial-values` runs in guards-1; copy it in front of the
            // second job's setup so it runs there too.
            const ci = mutate({
                source: ciYml,
                from: '        run: bash scripts/resolve-ci-baseline.sh\n      - uses: ./.github/actions/setup\n      # GUARD:G19 (HOS-1459',
                to: '        run: bash scripts/resolve-ci-baseline.sh\n      - uses: ./.github/actions/setup\n      - name: copied guard\n        run: pnpm check:commercial-values\n      # GUARD:G19 (HOS-1459'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                `"${rootPkg.scripts['check:commercial-values']}" runs in both guards-1 and guards-2`
            ]);
        });

        it('fails when ci-pass stops needing the second job', () => {
            const ci = mutate({
                source: ciYml,
                from: '      - guards-1\n      - guards-2\n',
                to: '      - guards-1\n'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                'ci-pass does not list guards-2 in needs'
            ]);
        });

        const retention = rootPkg.scripts['check:succession-retention'] as string;

        it('reads a guard written as a block scalar', () => {
            const ci = mutate({
                source: ciYml,
                from: '        run: pnpm check:succession-retention\n',
                to: '        run: |\n          pnpm check:succession-retention\n'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([]);
        });

        it('fails when a block-scalar step no longer runs the guard', () => {
            const ci = mutate({
                source: ciYml,
                from: '        run: pnpm check:succession-retention\n',
                to: '        run: |\n          echo moved nowhere\n'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                'check:guards chains "pnpm check:succession-retention" but neither Guards job runs it'
            ]);
        });

        it('fails when a block-scalar step repeats a guard of the other job', () => {
            const ci = mutate({
                source: ciYml,
                from: '        run: pnpm check:succession-retention\n',
                to: '        run: |\n          pnpm check:succession-retention\n          pnpm check:commercial-values\n'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                `"${rootPkg.scripts['check:commercial-values']}" runs in both guards-1 and guards-2`
            ]);
        });

        it('fails when a guard runs twice inside one job', () => {
            const ci = mutate({
                source: ciYml,
                from: '        run: pnpm check:succession-retention\n',
                to: '        run: |\n          pnpm check:succession-retention\n          pnpm check:succession-retention\n'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                `"${retention}" runs 2 times in guards-2`
            ]);
        });

        it('lets the same command run in two folders (the bun suites)', () => {
            expect(guardsSplitViolations({ ci: ciYml, scripts: rootPkg.scripts })).toEqual([]);
            expect(ciYml.match(/^ {8}run: bun test$/gm)).toHaveLength(2);
        });

        describe('the ci-pass aggregation is executed, not matched', () => {
            // HOS-2799 T-9.1 rewrote the aggregation as one `judge <job> <result>` line per
            // job (skip-aware for the jobs the `changes` job gates); the mutations below
            // break that form the way the old ones broke the `||` chain.
            const guards2Line = `          judge guards-2 "\${{ needs.guards-2.result }}"\n`;

            it('fails when the guards-2 result is no longer read', () => {
                const ci = mutate({ source: ciYml, from: guards2Line, to: '' });
                expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                    'ci-pass aggregation passes with guards-2 = failure',
                    'ci-pass aggregation passes with guards-2 = cancelled',
                    'ci-pass aggregation passes with guards-2 = skipped'
                ]);
            });

            it('fails when guards-2 is judged as allowed to skip', () => {
                const ci = mutate({
                    source: ciYml,
                    from: guards2Line,
                    to: guards2Line.replace('"\n', '" true\n')
                });
                expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                    'ci-pass aggregation passes with guards-2 = skipped'
                ]);
            });

            it('fails when the success branch no longer recognises success', () => {
                const ci = mutate({
                    source: ciYml,
                    from: '            if [ "$2" = "success" ]; then\n',
                    to: '            if [ "$2" = "succeeded" ]; then\n'
                });
                expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toContain(
                    'ci-pass aggregation fails even when every job succeeded'
                );
            });

            it('fails when the failure branch exits 0', () => {
                const ci = mutate({
                    source: ciYml,
                    from: '            echo "❌ One or more checks failed"\n            exit 1\n',
                    to: '            echo "❌ One or more checks failed"\n            exit 0\n'
                });
                const violations = guardsSplitViolations({ ci, scripts: rootPkg.scripts });
                expect(violations).toContain('ci-pass aggregation passes with guards-1 = failure');
                expect(violations).toContain('ci-pass aggregation passes with guards-2 = skipped');
            });
        });

        it('fails when a job loses its Guards name prefix', () => {
            const ci = mutate({
                source: ciYml,
                from: 'name: Guards (2/2)',
                to: 'name: Static (2/2)'
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                'job guards-2 is named "Static (2/2)"; the name must start with "Guards"'
            ]);
        });
    });
});

/**
 * Fixture suites that overlay real apps/** files. `test:scripts` is skipped on a PR that
 * misses `scripts_tests` (an apps-only PR), so Guards (1/2) runs each in a step of its own
 * with no `if:`: HOS-2808 T-7.2 (api static guards), T-7.4 (package scanners) and T-7.3
 * (apps/web source contracts).
 */
const UNCONDITIONAL_FIXTURE_SUITES = [
    {
        guard: 'check-api-static-guards',
        files: [
            'scripts/__tests__/check-api-static-guards.test.ts',
            'scripts/__tests__/check-api-static-guards.helpers.test.ts'
        ]
    },
    {
        guard: 'check-package-scanners',
        files: [
            'scripts/__tests__/check-package-scanners.test.ts',
            'scripts/__tests__/check-package-scanners.mutations.test.ts',
            'scripts/__tests__/check-package-scanners.helpers.test.ts'
        ]
    },
    {
        guard: 'check-web-source-contracts',
        files: [
            'scripts/__tests__/check-web-cache-contract.test.ts',
            'scripts/__tests__/check-web-retired-surfaces.test.ts',
            'scripts/__tests__/check-web-css.test.ts',
            'scripts/__tests__/check-web-listing-composition.test.ts',
            'scripts/__tests__/check-web-i18n-usage.test.ts'
        ]
    }
] as const;

/** Empty means guards-1 runs every file of `files` in one step with no `if:`. */
function fixtureStepViolations({
    ci,
    guard,
    files
}: {
    readonly ci: string;
    readonly guard: string;
    readonly files: readonly string[];
}): readonly string[] {
    const steps = stepsOfJob({ lines: jobBodyLines({ source: ci, job: 'guards-1' }) });
    const runsAll = steps.filter((step) =>
        step.commands.some(
            (command) =>
                /^pnpm exec vitest run\b/.test(command) &&
                files.every((file) => command.includes(file))
        )
    );
    if (runsAll.length === 0) return [`guards-1 has no step running every ${guard} fixture file`];
    return runsAll.some((step) => !/^\s*if:/m.test(step.text))
        ? []
        : [`the guards-1 step running the ${guard} fixtures has an \`if:\``];
}

describe.each(UNCONDITIONAL_FIXTURE_SUITES)('$guard fixtures run on every PR (HOS-2808)', ({
    guard,
    files
}) => {
    const STEP_RUN = `        run: pnpm exec vitest run --config scripts/vitest.config.ts ${files.join(' ')}\n`;
    const check = (ci: string): readonly string[] => fixtureStepViolations({ ci, guard, files });

    it('is sound on the real workflow', () => {
        expect(check(ciYml)).toEqual([]);
    });

    it('fails when the step is gone', () => {
        const ci = mutate({ source: ciYml, from: STEP_RUN, to: '        run: echo gone\n' });
        expect(check(ci)).toEqual([`guards-1 has no step running every ${guard} fixture file`]);
    });

    it('fails when the step drops one of its files', () => {
        const to = `        run: pnpm exec vitest run --config scripts/vitest.config.ts ${files.slice(0, -1).join(' ')}\n`;
        expect(check(mutate({ source: ciYml, from: STEP_RUN, to }))).toHaveLength(1);
    });

    it('fails when the step is gated on run_scripts_tests', () => {
        const to = `        if: needs.changes.outputs.run_scripts_tests != 'false'\n${STEP_RUN}`;
        expect(check(mutate({ source: ciYml, from: STEP_RUN, to }))).toEqual([
            `the guards-1 step running the ${guard} fixtures has an \`if:\``
        ]);
    });
});
