/**
 * @fileoverview Proves the mapping behind `skipInCiWhenGuardHasOwnStep` (HOS-3013).
 *
 * Every "green over the real tree" case skipped in CI must name a guard that really has its
 * own Guards step in `ci.yml`, and must be a test OF that guard. A workflow copy without the
 * step, or a call naming an unknown guard, must make this file fail.
 */
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse, stringify } from 'yaml';
import {
    CI_WORKFLOW_PATH,
    GUARDS_JOB,
    guardOwnCiSteps,
    runsOnGitHubActions,
    skipInCiWhenGuardHasOwnStep
} from './helpers/guard-own-ci-step';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const SELF = path.basename(import.meta.filename);
const WORKFLOW = readFileSync(path.join(REPO_ROOT, CI_WORKFLOW_PATH), 'utf8');
const SCRIPTS = (
    JSON.parse(readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8')) as {
        readonly scripts: Readonly<Record<string, string>>;
    }
).scripts;

/**
 * Calls found when the cut was made (HOS-3013). A lower count means the source scan below
 * stopped matching the calls, not that cases were un-skipped; lower it with the cases.
 */
const MIN_USAGES = 47;

/** Any call of the helper, literal or not. */
const ANY_CALL = /\bskipInCiWhenGuardHasOwnStep\(/g;
/** A call whose guard is a string literal, the only form the scan can read. */
const LITERAL_CALL = /\bskipInCiWhenGuardHasOwnStep\(\{\s*guard:\s*'(check:[\w:.-]+)'\s*\}\)/g;

/** One call of the helper in a test file. */
interface Usage {
    readonly file: string;
    readonly guard: string;
}

/** Test sources of `scripts/__tests__`, this file excluded. */
function testSources(): ReadonlyMap<string, string> {
    const sources = new Map<string, string>();
    for (const file of readdirSync(import.meta.dirname)) {
        if (!file.endsWith('.test.ts') || file === SELF) continue;
        sources.set(file, readFileSync(path.join(import.meta.dirname, file), 'utf8'));
    }
    return sources;
}

/** Every literal call, plus the files whose calls are not all literal. */
function findUsages({ sources }: { readonly sources: ReadonlyMap<string, string> }): {
    readonly usages: readonly Usage[];
    readonly nonLiteral: readonly string[];
} {
    const usages: Usage[] = [];
    const nonLiteral: string[] = [];
    for (const [file, source] of sources) {
        const literal = [...source.matchAll(LITERAL_CALL)];
        const all = [...source.matchAll(ANY_CALL)];
        if (all.length !== literal.length) nonLiteral.push(file);
        for (const match of literal) usages.push({ file, guard: match[1] as string });
    }
    return { usages, nonLiteral };
}

/** File stem of the script a guard runs (`check-role-never-decides`), or `undefined`. */
function scriptStemOf({ guard }: { readonly guard: string }): string | undefined {
    const body = SCRIPTS[guard] ?? '';
    return /scripts\/([\w.-]+?)\.(?:ts|mts|mjs|js|sh)\b/.exec(body)?.[1];
}

/**
 * The mapping check. A call is wrong when its guard is unknown, has no own Guards step in
 * `workflowText`, or is not the guard its test file tests (the file never names the
 * guard's script).
 */
function mappingViolations({
    usages,
    sources,
    workflowText
}: {
    readonly usages: readonly Usage[];
    readonly sources: ReadonlyMap<string, string>;
    readonly workflowText?: string;
}): readonly string[] {
    const violations: string[] = [];
    for (const { file, guard } of usages) {
        let steps: readonly unknown[];
        try {
            steps = guardOwnCiSteps({ guard, workflowText });
        } catch (error) {
            violations.push(`${file}: ${(error as Error).message}`);
            continue;
        }
        if (steps.length === 0) {
            violations.push(`${file}: ${guard} has no own Guards step in ci.yml`);
        }
        const stem = scriptStemOf({ guard });
        if (stem === undefined || !(sources.get(file) ?? '').includes(stem)) {
            violations.push(`${file}: never names ${guard}'s script (${stem ?? 'none'})`);
        }
    }
    return violations;
}

/** A copy of the workflow without any Guards step that runs one of `guards`. */
function withoutGuardSteps({ guards }: { readonly guards: readonly string[] }): string {
    const workflow = parse(WORKFLOW) as {
        jobs: Record<string, { steps?: { name?: string }[] }>;
    };
    const names = new Set(
        guards.flatMap((guard) => guardOwnCiSteps({ guard }).map((step) => step.name))
    );
    for (const [id, job] of Object.entries(workflow.jobs)) {
        if (!GUARDS_JOB.test(id) || job.steps === undefined) continue;
        job.steps = job.steps.filter((step) => !names.has(step.name ?? ''));
    }
    return stringify(workflow);
}

/** A copy of the workflow where every Guards step that runs `guard` gets an `if:`. */
function withGuardStepsConditional({ guard }: { readonly guard: string }): string {
    const workflow = parse(WORKFLOW) as {
        jobs: Record<string, { steps?: { name?: string; if?: string }[] }>;
    };
    const names = new Set(guardOwnCiSteps({ guard }).map((step) => step.name));
    for (const [id, job] of Object.entries(workflow.jobs)) {
        if (!GUARDS_JOB.test(id)) continue;
        for (const step of job.steps ?? []) {
            if (names.has(step.name ?? '')) step.if = "github.event_name == 'pull_request'";
        }
    }
    return stringify(workflow);
}

const ON_ACTIONS = { GITHUB_ACTIONS: 'true' } as const;
const sources = testSources();
const { usages, nonLiteral } = findUsages({ sources });
const guards = [...new Set(usages.map((usage) => usage.guard))].sort();

describe('the real-tree cases skipped in CI (HOS-3013)', () => {
    it('finds the calls, every one with a literal guard', () => {
        expect(usages.length).toBeGreaterThanOrEqual(MIN_USAGES);
        expect(nonLiteral).toEqual([]);
    });

    it('maps every call to a guard with its own Guards step, tested by that file', () => {
        expect(mappingViolations({ usages, sources })).toEqual([]);
    });

    it('skips every one of them on GitHub Actions, and none locally', () => {
        for (const guard of guards) {
            expect(skipInCiWhenGuardHasOwnStep({ guard, env: ON_ACTIONS }), guard).toBe(true);
            expect(skipInCiWhenGuardHasOwnStep({ guard, env: {} }), guard).toBe(false);
        }
    });
});

describe('mutations make the mapping fail', () => {
    it('a workflow without their steps runs every case again, and each call is reported', () => {
        const workflowText = withoutGuardSteps({ guards });
        for (const guard of guards) {
            expect(guardOwnCiSteps({ guard, workflowText }), guard).toEqual([]);
            expect(
                skipInCiWhenGuardHasOwnStep({ guard, env: ON_ACTIONS, workflowText }),
                guard
            ).toBe(false);
        }
        expect(mappingViolations({ usages, sources, workflowText })).toEqual(
            usages.map((usage) => `${usage.file}: ${usage.guard} has no own Guards step in ci.yml`)
        );
    });

    it('deleting ONE guard step reports exactly the calls that name that guard', () => {
        const guard = 'check:reconciliation-mark-discipline';
        const workflowText = withoutGuardSteps({ guards: [guard] });
        const mine = usages.filter((usage) => usage.guard === guard);
        expect(mine.length).toBe(2);
        expect(mappingViolations({ usages, sources, workflowText })).toEqual(
            mine.map((usage) => `${usage.file}: ${guard} has no own Guards step in ci.yml`)
        );
    });

    it('a step behind its own if: does not count', () => {
        const guard = guards[0] as string;
        const workflowText = withGuardStepsConditional({ guard });
        expect(skipInCiWhenGuardHasOwnStep({ guard, env: ON_ACTIONS, workflowText })).toBe(false);
    });

    it('an unknown guard throws, also locally, and the mapping reports it', () => {
        expect(() =>
            skipInCiWhenGuardHasOwnStep({ guard: 'check:no-such-guard', env: {} })
        ).toThrow(/not a check:\* script/);
        const file = usages[0]?.file as string;
        expect(
            mappingViolations({
                usages: [{ file, guard: 'check:no-such-guard' }],
                sources
            })
        ).toEqual([
            `${file}: skipInCiWhenGuardHasOwnStep: \`check:no-such-guard\` is not a check:* script of the root package.json`
        ]);
    });

    it('a call naming another real guard than the one its file tests is reported', () => {
        const { file, guard } = usages[0] as Usage;
        const other = guards.find(
            (g) =>
                g !== guard && !(sources.get(file) ?? '').includes(scriptStemOf({ guard: g }) ?? '')
        ) as string;
        expect(mappingViolations({ usages: [{ file, guard: other }], sources })).toEqual([
            `${file}: never names ${other}'s script (${scriptStemOf({ guard: other })})`
        ]);
    });

    it('a non-literal guard is caught by the source scan', () => {
        const fake = new Map([
            ['x.test.ts', 'it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: name }))']
        ]);
        expect(findUsages({ sources: fake }).nonLiteral).toEqual(['x.test.ts']);
    });
});

describe('the CI condition', () => {
    it('is GITHUB_ACTIONS=true only; CI=true alone is a local run', () => {
        expect(runsOnGitHubActions({ env: { GITHUB_ACTIONS: 'true' } })).toBe(true);
        expect(runsOnGitHubActions({ env: { CI: 'true' } })).toBe(false);
        expect(runsOnGitHubActions({ env: { GITHUB_ACTIONS: '1' } })).toBe(false);
        expect(runsOnGitHubActions({ env: {} })).toBe(false);
    });

    it('counts a step that runs the script body directly, but only in a Guards job', () => {
        const guard = guards[0] as string;
        const add = ({ job }: { readonly job: string }): string => {
            const workflow = parse(withoutGuardSteps({ guards: [guard] })) as {
                jobs: Record<string, { steps?: { name?: string; run?: string }[] }>;
            };
            workflow.jobs[job]?.steps?.push({ name: 'direct', run: SCRIPTS[guard] as string });
            return stringify(workflow);
        };
        expect(guardOwnCiSteps({ guard, workflowText: add({ job: 'guards-2' }) })).toEqual([
            { job: 'guards-2', name: 'direct' }
        ]);
        expect(guardOwnCiSteps({ guard, workflowText: add({ job: 'changes' }) })).toEqual([]);
    });
});
