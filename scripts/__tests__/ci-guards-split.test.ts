/**
 * @fileoverview Wiring test for the two parallel CI Guards jobs (HOS-2802, T-1.7, AC-F1-7).
 *
 * The old `guards` job ran about 120 steps in series. It is now `guards-1` and `guards-2`,
 * and the split can rot silently in three ways, each of which this file fails on:
 *
 * 1. a guard listed in `pnpm check:guards` that neither job runs (a step lost in the move,
 *    or a new guard added to the chain only);
 * 2. a guard step that runs in both jobs (a step copied instead of moved, which pays twice
 *    for nothing and hides that the balance is off);
 * 3. `ci-pass` not requiring both jobs (a red half would then merge).
 *
 * The checks run on text, like the other `*-exit-ci-wiring` tests, because the repo root has
 * no YAML parser. Each rule is also proved against the real workflow with one mutation, so a
 * rule that stopped looking would turn red here instead of passing for the wrong reason.
 */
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

    const runsIn = (job: string): Set<string> =>
        new Set(
            (stepsByJob.get(job) ?? [])
                .filter((step) => step.run.length > 0)
                .map((step) => resolveCommand({ command: step.run, scripts }))
        );
    const [first, second] = GUARDS_JOB_IDS.map(runsIn) as [Set<string>, Set<string>];

    // 1. Every guard of the chain runs in one of the jobs.
    for (const { command, body } of checkGuardsCommands({ scripts })) {
        if (!first.has(body) && !second.has(body)) {
            violations.push(`check:guards chains "${command}" but neither Guards job runs it`);
        }
    }

    // 2. No step runs in both jobs, except the declared preparation.
    for (const body of first) {
        if (second.has(body) && !SHARED_PREPARATION.some((shared) => shared === body)) {
            violations.push(`"${body}" runs in both ${GUARDS_JOB_IDS.join(' and ')}`);
        }
    }

    // 3. ci-pass needs both jobs and reads each one's result.
    const needs = needsOf({ source: ci, job: 'ci-pass' });
    const passText = jobBodyText({ source: ci, job: 'ci-pass' });
    for (const job of GUARDS_JOB_IDS) {
        if (!needs.includes(job)) violations.push(`ci-pass does not list ${job} in needs`);
        if (!new RegExp(`needs\\.${job}\\.result\\s*\\}\\}"\\s*!=\\s*"success"`).test(passText)) {
            violations.push(`ci-pass does not require needs.${job}.result to be success`);
        }
    }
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
            'Check schema drift (SPEC-178)',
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
                from: '        run: bash scripts/resolve-ci-baseline.sh\n      - uses: ./.github/actions/setup\n      # GUARD:G-R1-D',
                to: '        run: bash scripts/resolve-ci-baseline.sh\n      - uses: ./.github/actions/setup\n      - name: copied guard\n        run: pnpm check:commercial-values\n      # GUARD:G-R1-D'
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

        it('fails when ci-pass lists a job but never reads its result', () => {
            const ci = mutate({
                source: ciYml,
                from: `            || [ "\${{ needs.guards-2.result }}" != "success" ] \\\n`,
                to: ''
            });
            expect(guardsSplitViolations({ ci, scripts: rootPkg.scripts })).toEqual([
                'ci-pass does not require needs.guards-2.result to be success'
            ]);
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
