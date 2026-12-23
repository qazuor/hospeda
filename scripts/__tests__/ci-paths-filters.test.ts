/**
 * @fileoverview Evaluates `scripts/ci/paths-filters.yml` exactly as the `changes` job of
 * `ci.yml` does (HOS-2799 T-9.1, AC-F9-4).
 *
 * `helpers/paths-filters.ts` reimplements dorny's `some-with-excludes` matching with the
 * same picomatch. This file checks:
 *
 * 1. a table of representative paths against the full set of filters each one turns on;
 * 2. mutation: removing ANY single pattern of ANY filter flips at least one row of that
 *    table, so a deleted glob cannot pass unnoticed;
 * 3. drift against turbo.json: every external file a test task declares as an input
 *    (`$TURBO_ROOT$/...`) is code, never docs, so a docs-only PR cannot skip a suite that
 *    reads it; and every docs exclusion still corresponds to such an input;
 * 4. the integration gate against the external inputs of the integration tasks, with the
 *    gaps the owner accepted listed one by one (a new gap fails until it is decided);
 * 5. every root `scripts/` file an integration test imports or reads (found by scanning
 *    the integration test files, then the scripts they reach, transitively) turns the
 *    integration gate on.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Filters, loadPathsFilters, matches, picomatch } from './helpers/paths-filters';

const repoRoot = path.resolve(import.meta.dirname, '../..');

const filters: Filters = loadPathsFilters();

/** Names of the filters a file turns on, plus the derived `code` (not docs). */
function filtersOf({ set, file }: { readonly set: Filters; readonly file: string }): string[] {
    const on = Object.keys(set).filter((name) => matches({ patterns: set[name] ?? [], file }));
    if (!on.includes('docs')) on.push('code');
    return on.filter((name) => name !== 'any').sort();
}

/** The integration gate for one file: api || packages || db_migrations || workflows. */
function triggersIntegration(file: string): boolean {
    return ['api', 'packages', 'db_migrations', 'workflows'].some((name) =>
        matches({ patterns: filters[name] ?? [], file })
    );
}

const SHARED = ['admin', 'api', 'code', 'packages', 'scripts_tests', 'shared', 'web'];

/** Each path with EVERY filter it must turn on (`any` is implied and checked apart). */
const CASES: readonly (readonly [string, readonly string[]])[] = [
    ['apps/web/src/x.astro', ['code', 'web']],
    ['apps/web/README.md', ['code', 'web']],
    ['apps/api/src/routes/x.ts', ['api', 'code']],
    ['apps/api/docs/error-contract.md', ['api', 'code']],
    ['apps/admin/src/routes/x.tsx', ['admin', 'code']],
    ['apps/mobile/app/index.tsx', ['code', 'mobile']],
    ['apps/e2e/tests/x.spec.ts', ['code', 'e2e']],
    ['apps/e2e/fixtures/rich-description-grant.ts', ['code', 'e2e', 'packages']],
    ['apps/web/package.json', ['code', 'scripts_tests', 'web']],
    ['apps/web/vitest.config.ts', ['code', 'scripts_tests', 'web']],
    ['apps/api/src/data/whats-new/whats-new.ts', ['api', 'code', 'scripts_tests']],
    [
        'packages/db/src/migrations/0200_x.sql',
        ['code', 'db_migrations', 'packages', 'scripts_tests', 'web']
    ],
    ['packages/db/src/schemas/x.dbschema.ts', ['code', 'packages', 'scripts_tests', 'web']],
    ['packages/help/content/es/host/x.md', ['code', 'packages', 'scripts_tests', 'web']],
    ['packages/db/CLAUDE.md', ['code', 'packages', 'scripts_tests', 'web']],
    ['scripts/check-x.ts', ['code', 'scripts', 'scripts_tests']],
    ['scripts/vitest.config.ts', ['code', 'scripts', 'scripts_tests']],
    ['scripts/server-tools/bun.lock', ['code', 'scripts', 'scripts_tests']],
    ['scripts/production-catalog/catalog.ts', ['code', 'packages', 'scripts', 'scripts_tests']],
    ['scripts/generate-catalog-sql.ts', ['code', 'packages', 'scripts', 'scripts_tests']],
    ['scripts/guards/purged-closed-list.json', ['code', 'packages', 'scripts', 'scripts_tests']],
    ['scripts/guards/other-list.json', ['code', 'scripts', 'scripts_tests']],
    ['scripts/ci/paths-filters.yml', ['code', 'scripts', 'scripts_tests', 'workflows']],
    ['.github/workflows/ci.yml', ['code', 'scripts_tests', 'workflows']],
    ['.github/actions/setup/action.yml', ['code', 'scripts_tests', 'workflows']],
    ['.claude/test-categories.json', ['code', 'scripts_tests']],
    ['.dockerignore', ['code', 'scripts_tests']],
    ['tools/qz/fixtures/generic-project/.qz/project.json', ['code', 'scripts_tests']],
    ['package.json', SHARED],
    ['pnpm-lock.yaml', SHARED],
    ['pnpm-workspace.yaml', SHARED],
    ['turbo.json', SHARED],
    ['tsconfig.json', SHARED],
    ['tsconfig.base.json', SHARED],
    ['biome.json', SHARED],
    ['vitest.shared.config.ts', SHARED],
    ['vitest.duration-sequencer.ts', SHARED],
    ['test-durations/api-integration.json', SHARED],
    ['.npmrc', SHARED],
    ['.nvmrc', SHARED],
    ['.node-version', SHARED],
    ['docker/postgres/init.sql', ['code']],
    ['.specs/x.md', ['docs']],
    ['.specs/HOS-1-x/tasks/state.json', ['docs']],
    ['docs/guides/x.md', ['docs']],
    ['docs/img/diagram.png', ['docs']],
    ['README.md', ['docs']],
    ['CHANGELOG.md', ['docs']],
    ['CLAUDE.md', ['code', 'scripts_tests']],
    ['docs/analytics/session-replay-privacy.md', ['code', 'scripts_tests']],
    ['docs/billing/smoke-checklist.md', ['docs', 'scripts_tests']],
    ['docs/deployment/first-time-setup.md', ['code']],
    ['docs/deployment/other.md', ['docs']],
    ['.specs/HOS-2780-integraciones-salientes/docs/examples/x.json', ['code']],
    ['.specs/HOS-2780-integraciones-salientes/spec.md', ['docs']]
];

/** `outside_apps` (HOS-2883) is on for every row outside the five apps, so it is derived. */
function expectedFor(file: string, expected: readonly string[]): string[] {
    const outside = !/^apps\/(api|web|admin|mobile|e2e)\//.test(file);
    return [...expected, ...(outside ? ['outside_apps'] : [])].sort();
}

describe('paths-filters.yml', () => {
    it('declares the outputs the changes job reads', () => {
        for (const name of [
            'any',
            'api',
            'web',
            'admin',
            'packages',
            'db_migrations',
            'scripts',
            'workflows',
            'scripts_tests',
            'mobile',
            'e2e',
            'outside_apps',
            'docs'
        ]) {
            expect(filters[name]?.length ?? 0, name).toBeGreaterThan(0);
        }
    });

    it('covers at least 10 representative paths', () => {
        expect(CASES.length).toBeGreaterThanOrEqual(10);
    });

    it.each(CASES)('%s turns on exactly %j', (file, expected) => {
        expect(matches({ patterns: filters.any ?? [], file })).toBe(true);
        expect(filtersOf({ set: filters, file })).toEqual(expectedFor(file, expected));
    });

    it('a docs-only change set is exactly one where every file is docs', () => {
        const docsOnly = (files: readonly string[]) =>
            files.every((file) => filtersOf({ set: filters, file }).includes('docs'));
        expect(docsOnly(['.specs/x.md', 'docs/guides/x.md', 'README.md'])).toBe(true);
        expect(docsOnly(['.specs/x.md', 'packages/help/content/es/x.md'])).toBe(false);
        expect(docsOnly(['.specs/x.md', 'pnpm-lock.yaml'])).toBe(false);
    });

    describe('mutation: every single pattern is load-bearing', () => {
        const mutants = Object.entries(filters).flatMap(([name, patterns]) =>
            patterns.map((pattern, index) => [name, pattern, index] as const)
        );

        it.each(mutants)('removing %s[%#] %j flips a table row', (name, _pattern, index) => {
            const mutated: Filters = {
                ...filters,
                [name]: (filters[name] ?? []).filter((_p, i) => i !== index)
            };
            // Raw filter names, `any` included: `code` is derived from `docs`, so the
            // raw set already carries every difference.
            const raw = (set: Filters, file: string) =>
                Object.keys(set)
                    .filter((key) => matches({ patterns: set[key] ?? [], file }))
                    .join();
            const flipped = CASES.some(([file]) => raw(mutated, file) !== raw(filters, file));
            expect(flipped).toBe(true);
        });
    });
});

/** turbo.json test-task inputs outside the package, as repo-relative globs. */
function turboRootInputs({ only }: { readonly only?: (task: string) => boolean } = {}) {
    const turbo = JSON.parse(readFileSync(path.join(repoRoot, 'turbo.json'), 'utf8')) as {
        readonly tasks: Readonly<Record<string, { readonly inputs?: readonly string[] }>>;
    };
    const out = new Set<string>();
    for (const [task, def] of Object.entries(turbo.tasks)) {
        if (!task.includes('test') || (only !== undefined && !only(task))) continue;
        for (const input of def.inputs ?? []) {
            if (input.startsWith('$TURBO_ROOT$/')) out.add(input.slice('$TURBO_ROOT$/'.length));
        }
    }
    return [...out].sort();
}

/** A concrete file a glob matches, for evaluating it as a changed path. */
function sampleOf(glob: string): string {
    return glob
        .replaceAll('**', '\u0000')
        .replaceAll('*', 'sample')
        .replaceAll('\u0000', 'sample/dir');
}

describe('drift against turbo.json test inputs', () => {
    const inputs = turboRootInputs();

    it('reads a plausible number of external inputs', () => {
        expect(inputs.length).toBeGreaterThan(20);
    });

    it('no external file a test task reads is classified as docs', () => {
        const asDocs = inputs.filter((glob) =>
            filtersOf({ set: filters, file: sampleOf(glob) }).includes('docs')
        );
        expect(asDocs).toEqual([]);
    });

    it('every docs exclusion still guards a declared test input', () => {
        const exclusions = (filters.docs ?? []).filter((p) => p.startsWith('!'));
        for (const exclusion of exclusions) {
            const target = exclusion.slice(1);
            const guarded = inputs.some((glob) =>
                picomatch(target, { dot: true }, true)(sampleOf(glob))
            );
            expect(guarded, `${exclusion} matches no $TURBO_ROOT$ test input`).toBe(true);
        }
    });
});

/**
 * Integration-task inputs the gate (api || packages || db_migrations || workflows) does
 * not see, accepted with the gate itself (owner, HOS-2799 OQ-3). A full run on the next
 * push to staging catches a regression through any of them (R-F9-1).
 */
const ACCEPTED_INTEGRATION_GAPS: ReadonlyMap<string, string> = new Map([
    ['CLAUDE.md', 'db integration reads the root CLAUDE.md'],
    ['**/package.json', 'db integration reads every package.json (root one is covered)'],
    ['apps/**/*.ts', 'api integration declares every app .ts; only apps/api is gated'],
    ['apps/**/*.tsx', 'api integration declares every app .tsx; only apps/api is gated'],
    ['apps/web/src/config/**', 'seed integration reads web config (AC-F9-1 skips web-only)'],
    ['apps/web/src/lib/**', 'seed integration reads web lib (AC-F9-1 skips web-only)'],
    [
        'scripts/**',
        'declared whole; the files an integration suite really imports or reads are in ' +
            '`packages` and pinned by the scan below, the rest run in the Guards jobs'
    ]
]);

/** Integration test files: under an `integration/` directory or named `*.integration.*`. */
function integrationFiles(): string[] {
    const out: string[] = [];
    for (const root of ['apps', 'packages']) {
        for (const pkg of readdirSync(path.join(repoRoot, root))) {
            const testDir = path.join(repoRoot, root, pkg, 'test');
            if (!existsSync(testDir)) continue;
            for (const entry of readdirSync(testDir, { recursive: true }) as string[]) {
                const rel = path.join(testDir, entry);
                if (!/\.(ts|tsx|mts)$/.test(entry) || rel.includes(`${path.sep}node_modules`)) {
                    continue;
                }
                if (/(^|[\\/])integration[\\/]/.test(entry) || entry.includes('.integration.')) {
                    out.push(rel);
                }
            }
        }
    }
    return out;
}

/** An existing file for a specifier, mapping the `.js` ESM spelling to `.ts`. */
function existingFile(candidate: string): string | undefined {
    for (const file of [candidate, candidate.replace(/\.js$/, '.ts'), `${candidate}.ts`]) {
        if (existsSync(file) && statSync(file).isFile()) return file;
    }
    return undefined;
}

/**
 * Root `scripts/` files reached from a source file: relative specifiers, plus string
 * literals spelled from the repo root (`resolve(ROOT, 'scripts/x.json')`).
 */
function scriptsReachedFrom(file: string): string[] {
    const text = readFileSync(file, 'utf8');
    const candidates = [
        ...[...text.matchAll(/['"](\.\.?\/[^'"\s]+)['"]/g)].map((m) =>
            path.resolve(path.dirname(file), m[1] as string)
        ),
        ...[...text.matchAll(/['"](scripts\/[^'"\s]+)['"]/g)].map((m) =>
            path.resolve(repoRoot, m[1] as string)
        )
    ];
    const scriptsDir = `${path.join(repoRoot, 'scripts')}${path.sep}`;
    return candidates
        .filter((candidate) => candidate.startsWith(scriptsDir))
        .map(existingFile)
        .filter((found): found is string => found !== undefined);
}

describe('root scripts an integration suite imports or reads', () => {
    // Direct hits from the integration tests, then everything those scripts import.
    const reached = new Set<string>();
    const queue = integrationFiles().flatMap(scriptsReachedFrom);
    while (queue.length > 0) {
        const file = queue.pop() as string;
        if (reached.has(file)) continue;
        reached.add(file);
        if (/\.(ts|mts|js|mjs)$/.test(file)) queue.push(...scriptsReachedFrom(file));
    }
    const files = [...reached].map((file) => path.relative(repoRoot, file)).sort();

    it('finds the known ones (the scan still sees imports)', () => {
        expect(files).toEqual(
            expect.arrayContaining([
                'scripts/generate-catalog-sql.ts',
                'scripts/guards/purged-closed-list.json',
                'scripts/production-catalog/catalog.ts'
            ])
        );
    });

    it('every one of them turns the integration gate on', () => {
        expect(files.filter((file) => !triggersIntegration(file))).toEqual([]);
    });
});

describe('integration gate against the integration task inputs', () => {
    const inputs = turboRootInputs({ only: (task) => task.includes('integration') });
    const gaps = inputs.filter((glob) => !triggersIntegration(sampleOf(glob)));

    it('reads the integration inputs', () => {
        expect(inputs.length).toBeGreaterThan(5);
    });

    it('every input the gate misses is an accepted gap', () => {
        expect(gaps.filter((glob) => !ACCEPTED_INTEGRATION_GAPS.has(glob))).toEqual([]);
    });

    it('every accepted gap is still a real gap (the list cannot rot)', () => {
        expect(
            [...ACCEPTED_INTEGRATION_GAPS.keys()].filter((glob) => !gaps.includes(glob))
        ).toEqual([]);
    });
});
