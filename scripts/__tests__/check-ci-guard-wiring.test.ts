/**
 * @fileoverview Tests for the CI wiring guard (HOS-2804, T-3.7, AC-F3-7): a positive tree,
 * one failing tree per invariant, the mutation that removes a `check:*` step from `ci.yml`
 * while leaving it in `check:guards`, the same mutations on the real workflow, and the
 * guard's own wiring.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { type CiWiringAllowlists, resolveCommand, run } from '../check-ci-guard-wiring.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const NO_ALLOWLISTS: CiWiringAllowlists = {
    localOnlyGuards: new Map(),
    ciOnlyGuards: new Map(),
    optionalJobs: new Map()
};

const GUARD_COUNT = 90;
const guardName = (index: number): string => `check:g${index}`;

interface TreeOptions {
    /** Guard steps left out of the Guards job (still in the chain). */
    readonly omitSteps?: readonly number[];
    /** Extra `pnpm check:*` steps in the Guards job that are not in the chain. */
    readonly extraSteps?: readonly string[];
    /** Jobs `ci-pass` needs; defaults to all of them. */
    readonly passNeeds?: readonly string[];
    /** Jobs the aggregate script reads; defaults to all of them. */
    readonly passReads?: readonly string[];
    /** Matrix suites of the integration job. */
    readonly legs?: readonly string[];
    /** `--filter` arguments of the catch-all step. */
    readonly catchAllFilters?: string;
    /** Packages (name -> has test:integration). */
    readonly packages?: Readonly<Record<string, boolean>>;
}

const DEFAULT_PACKAGES: Readonly<Record<string, boolean>> = {
    '@repo/a': true,
    '@repo/b': true,
    '@repo/c': true,
    '@repo/svc': true,
    'the-api': true,
    '@repo/no-integration': false
};

/** Builds a throwaway repo whose `ci.yml` is valid and satisfies every invariant by default. */
function makeTree({
    omitSteps = [],
    extraSteps = [],
    passNeeds = ['guards', 'test-integration'],
    passReads = ['guards', 'test-integration'],
    legs = ['packages', 'svc 1/2', 'svc 2/2', 'api 1/2', 'api 2/2'],
    catchAllFilters = '--filter=!the-api --filter=!@repo/svc',
    packages = DEFAULT_PACKAGES
}: TreeOptions = {}): string {
    const root = mkdtempSync(path.join(tmpdir(), 'ci-guard-wiring-'));
    tempDirs.push(root);
    const scripts: Record<string, string> = {
        'check:guards': Array.from({ length: GUARD_COUNT }, (_, i) => `pnpm ${guardName(i)}`).join(
            ' && '
        )
    };
    for (let i = 0; i < GUARD_COUNT; i += 1) scripts[guardName(i)] = `tsx scripts/g${i}.ts`;
    for (const extra of extraSteps) scripts[extra] = `tsx scripts/${extra}.ts`;
    mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
    writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts }));
    const guardSteps = Array.from({ length: GUARD_COUNT }, (_, i) => i)
        .filter((i) => !omitSteps.includes(i))
        .map((i) => `      - run: pnpm ${guardName(i)}`)
        .concat(extraSteps.map((name) => `      - run: pnpm ${name}`))
        .join('\n');
    const reads = passReads.map((id) => `needs.${id}.result`).join(' ');
    const needsList = passNeeds.map((id) => `      - ${id}`).join('\n');
    const legList = legs.map((suite) => `          - suite: ${suite}`).join('\n');
    const ci = `name: CI
jobs:
  guards:
    steps:
${guardSteps}
  test-integration:
    strategy:
      matrix:
        include:
${legList}
    steps:
      - name: packages
        if: matrix.suite == 'packages'
        run: pnpm turbo run test:integration ${catchAllFilters} 2>&1 | tee log
      - name: svc
        if: startsWith(matrix.suite, 'svc')
        run: pnpm turbo run test:integration --filter=@repo/svc
      - name: api
        if: startsWith(matrix.suite, 'api')
        run: pnpm turbo run test:integration --filter=the-api
  ci-pass:
    if: always()
    needs:
${needsList}
    steps:
      - name: Aggregate result
        run: |
          echo ${reads}
`;
    writeFileSync(path.join(root, '.github/workflows/ci.yml'), ci);
    for (const [name, hasIntegration] of Object.entries(packages)) {
        const dir = path.join(root, 'packages', name.replace(/[@/]/g, '_'));
        mkdirSync(dir, { recursive: true });
        writeFileSync(
            path.join(dir, 'package.json'),
            JSON.stringify({
                name,
                scripts: hasIntegration ? { 'test:integration': 'vitest run' } : {}
            })
        );
    }
    return root;
}

/** Copies what the guard reads from the real repo, with `ci.yml` replaced by `ci`. */
function makeRealTree({ ci }: { readonly ci: string }): string {
    const root = mkdtempSync(path.join(tmpdir(), 'ci-guard-wiring-real-'));
    tempDirs.push(root);
    mkdirSync(path.join(root, '.github/workflows'), { recursive: true });
    writeFileSync(path.join(root, '.github/workflows/ci.yml'), ci);
    writeFileSync(
        path.join(root, 'package.json'),
        readFileSync(path.join(repoRoot, 'package.json'))
    );
    for (const parent of ['apps', 'packages']) {
        for (const entry of readdirSync(path.join(repoRoot, parent), { withFileTypes: true })) {
            const manifest = path.join(repoRoot, parent, entry.name, 'package.json');
            if (!entry.isDirectory()) continue;
            try {
                const text = readFileSync(manifest);
                mkdirSync(path.join(root, parent, entry.name), { recursive: true });
                writeFileSync(path.join(root, parent, entry.name, 'package.json'), text);
            } catch {
                // a directory without a manifest is not a package
            }
        }
    }
    return root;
}

const realCi = readFileSync(path.join(repoRoot, '.github/workflows/ci.yml'), 'utf8');

describe('resolveCommand', () => {
    it('maps pnpm <script> to its body and leaves other commands alone', () => {
        const scripts = { 'check:x': 'bash scripts/x.sh', 'check:y': 'pnpm check:x' };
        expect(resolveCommand({ command: 'pnpm check:y', scripts })).toBe('bash scripts/x.sh');
        expect(resolveCommand({ command: 'pnpm run check:x', scripts })).toBe('bash scripts/x.sh');
        expect(resolveCommand({ command: 'bash scripts/x.sh', scripts })).toBe('bash scripts/x.sh');
    });
});

describe('positive case', () => {
    it('passes a tree that satisfies the three invariants', () => {
        const result = run({ root: makeTree(), allowlists: NO_ALLOWLISTS });
        expect(result.output).toContain('OK:');
        expect(result.exitCode).toBe(0);
    });

    it('accepts a step that runs the script body instead of pnpm check:<x>', () => {
        const root = makeTree({ omitSteps: [3] });
        const ciPath = path.join(root, '.github/workflows/ci.yml');
        writeFileSync(
            ciPath,
            readFileSync(ciPath, 'utf8').replace(
                '  test-integration:',
                '      - run: tsx scripts/g3.ts\n  test-integration:'
            )
        );
        expect(run({ root, allowlists: NO_ALLOWLISTS }).exitCode).toBe(0);
    });
});

describe('invariant 1: guards', () => {
    it('fails a guard left in check:guards but removed from ci.yml (AC-F3-7 mutation)', () => {
        const result = run({ root: makeTree({ omitSteps: [7] }), allowlists: NO_ALLOWLISTS });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (1) check:g7 is in check:guards');
    });

    it('fails a check:* step of a Guards job that is not in check:guards', () => {
        const result = run({
            root: makeTree({ extraSteps: ['check:extra'] }),
            allowlists: NO_ALLOWLISTS
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (1) check:extra runs in a Guards job');
    });

    it('lets an allowlisted local-only guard go without a step', () => {
        const result = run({
            root: makeTree({ omitSteps: [7] }),
            allowlists: { ...NO_ALLOWLISTS, localOnlyGuards: new Map([['check:g7', 'why']]) }
        });
        expect(result.exitCode).toBe(0);
    });

    it('lets an allowlisted CI-only guard stay out of the chain', () => {
        const result = run({
            root: makeTree({ extraSteps: ['check:extra'] }),
            allowlists: { ...NO_ALLOWLISTS, ciOnlyGuards: new Map([['check:extra', 'why']]) }
        });
        expect(result.exitCode).toBe(0);
    });

    it('fails a stale allowlist entry on either side', () => {
        const local = run({
            root: makeTree(),
            allowlists: { ...NO_ALLOWLISTS, localOnlyGuards: new Map([['check:g7', 'why']]) }
        });
        expect(local.output).toContain('check:g7 is on LOCAL_ONLY_GUARDS but a Guards job runs it');
        const ciOnly = run({
            root: makeTree(),
            allowlists: { ...NO_ALLOWLISTS, ciOnlyGuards: new Map([['check:gone', 'why']]) }
        });
        expect(ciOnly.output).toContain('check:gone is on CI_ONLY_GUARDS');
    });

    it('fails closed when the chain is too short to be the real one', () => {
        const root = makeTree();
        writeFileSync(
            path.join(root, 'package.json'),
            JSON.stringify({ scripts: { 'check:guards': 'pnpm check:g0' } })
        );
        expect(run({ root, allowlists: NO_ALLOWLISTS }).exitCode).toBe(1);
    });
});

describe('invariant 2: CI Pass', () => {
    it('fails a job that CI Pass does not need', () => {
        const result = run({
            root: makeTree({ passNeeds: ['guards'], passReads: ['guards'] }),
            allowlists: NO_ALLOWLISTS
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (2) CI Pass does not need `test-integration`');
    });

    it('fails a job that is needed but never read by the aggregate script', () => {
        const result = run({
            root: makeTree({ passReads: ['guards'] }),
            allowlists: NO_ALLOWLISTS
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('never reads needs.test-integration.result');
    });

    it('accepts an explicitly optional job and rejects a stale optional entry', () => {
        const optional = run({
            root: makeTree({ passNeeds: ['guards'], passReads: ['guards'] }),
            allowlists: { ...NO_ALLOWLISTS, optionalJobs: new Map([['test-integration', 'why']]) }
        });
        expect(optional.exitCode).toBe(0);
        const stale = run({
            root: makeTree(),
            allowlists: { ...NO_ALLOWLISTS, optionalJobs: new Map([['test-integration', 'why']]) }
        });
        expect(stale.output).toContain('is on OPTIONAL_JOBS but CI Pass needs it');
    });
});

describe('invariant 3: integration legs', () => {
    it('fails a package with test:integration that no step reaches', () => {
        const result = run({
            root: makeTree({
                catchAllFilters: '--filter=!the-api --filter=!@repo/svc --filter=!@repo/c'
            }),
            allowlists: NO_ALLOWLISTS
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (3) @repo/c');
    });

    it('fails a new package with test:integration the catch-all does not reach', () => {
        const result = run({
            root: makeTree({ catchAllFilters: '--filter=@repo/a --filter=@repo/b' }),
            allowlists: NO_ALLOWLISTS
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (3) @repo/c');
    });

    it('fails a step whose matrix leg was deleted', () => {
        const result = run({
            root: makeTree({ legs: ['packages', 'svc 1/2', 'svc 2/2'] }),
            allowlists: NO_ALLOWLISTS
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain("matrix suite 'api' but no test-integration leg matches");
    });

    it('does not ask for a step for a package without test:integration', () => {
        const result = run({ root: makeTree(), allowlists: NO_ALLOWLISTS });
        expect(result.output).not.toContain('no-integration');
    });
});

describe('the real tree', () => {
    it('is green', () => {
        const result = run({ root: repoRoot });
        expect(result.output).toContain('OK:');
        expect(result.exitCode).toBe(0);
    });

    it('fails when a check:* step is removed from ci.yml and left in check:guards (AC-F3-7)', () => {
        const step =
            /\n {6}- name: Check every vitest config caps its workers \(HOS-2801\)\n {8}run: pnpm check:vitest-worker-cap/;
        expect(realCi).toMatch(step);
        const result = run({ root: makeRealTree({ ci: realCi.replace(step, '') }) });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('check:vitest-worker-cap is in check:guards');
    });

    it('fails when CI Pass stops needing a job', () => {
        const mutated = realCi.replace(/(\n {6}- csp-headers)(\n {4}steps:)/, '$2');
        expect(mutated).not.toBe(realCi);
        const result = run({ root: makeRealTree({ ci: mutated }) });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('CI Pass does not need `csp-headers`');
    });

    it('fails when the service-core integration step is removed', () => {
        const mutated = realCi.replace(
            /--filter=@repo\/service-core 2>&1 \| tee/g,
            '--filter=@repo/nothing 2>&1 | tee'
        );
        expect(mutated).not.toBe(realCi);
        const result = run({ root: makeRealTree({ ci: mutated }) });
        expect(result.exitCode).toBe(1);
    });
});

describe('wiring', () => {
    it('is listed in the root check:guards chain and has its own script', () => {
        const pkg = JSON.parse(readFileSync(path.join(repoRoot, 'package.json'), 'utf8')) as {
            scripts: Record<string, string>;
        };
        expect(pkg.scripts['check:ci-guard-wiring']).toBe('tsx scripts/check-ci-guard-wiring.ts');
        expect(pkg.scripts['check:guards']).toContain('pnpm check:ci-guard-wiring');
    });

    it('runs as its own step in a CI Guards job', () => {
        expect(realCi).toMatch(/run: pnpm check:ci-guard-wiring\s*$/m);
    });
});
