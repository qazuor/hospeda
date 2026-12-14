/**
 * @fileoverview Tests for the turbo test-inputs guard: each predicate fails on its
 * mutation, clean shapes pass, the real tree is green, and the guard is wired into
 * `check:guards` and its own CI Guards step.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    checkBuildInputs,
    checkDeclared,
    checkIntegrationNonce,
    checkReaders,
    checkTaskDefinitions,
    DATA_FILE,
    findExternalReaders,
    GENERATED_EXCLUDES,
    NONCE_ENV,
    readsOutsidePackage,
    run,
    SHARD_ASSIGNMENT_INPUTS
} from '../check-turbo-test-inputs.js';
import { INTERNAL_MARKER, taskOfReader } from '../lib/turbo-test-readers.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const ROOT_GLOB = '$TURBO_ROOT$/scripts/**';

describe('readsOutsidePackage (predicate a, detection)', () => {
    const file = 'packages/db/test/integration/x.test.ts';

    it('flags a read through a relative literal that leaves the package', () => {
        const source = `readFileSync(resolve(import.meta.dirname, '../../../../scripts/a.json'), 'utf8')`;
        expect(readsOutsidePackage({ file, source })).toBe(true);
    });

    it('flags a repo-root derivation next to an fs call', () => {
        const source = `const ROOT = resolve(here, '../../../..'); readdirSync(join(ROOT, 'apps'))`;
        expect(readsOutsidePackage({ file, source })).toBe(true);
    });

    it('does not flag a relative literal that stays inside the package', () => {
        const source = `readFileSync(resolve(import.meta.dirname, '../../src/migrations/0001.sql'))`;
        expect(readsOutsidePackage({ file, source })).toBe(false);
    });

    it('does not flag a file with an outside literal but no read API (a plain import)', () => {
        const source = `import { x } from '../../../ai-core/src/x.ts';`;
        expect(readsOutsidePackage({ file, source })).toBe(false);
    });

    it('does not flag a file that reads but only inside the package', () => {
        const source = `readFileSync('./local.json'); existsSync(path.join(dir, 'x'))`;
        expect(readsOutsidePackage({ file, source })).toBe(false);
    });

    it('does not match a longer identifier as a read API', () => {
        const source = `const readFileSyncLike = 1; use('../../../../scripts/a.json')`;
        expect(readsOutsidePackage({ file, source })).toBe(false);
    });

    it('resolves the literal against the file directory, not the package root', () => {
        const nested = 'apps/web/test/deep/er/x.test.ts';
        const stays = `readFileSync('../../../src/a.ts')`;
        const leaves = `readFileSync('../../../../../../scripts/a.ts')`;
        expect(readsOutsidePackage({ file: nested, source: stays })).toBe(false);
        expect(readsOutsidePackage({ file: nested, source: leaves })).toBe(true);
    });

    it('ignores a file that is not under apps/* or packages/*', () => {
        expect(
            readsOutsidePackage({
                file: 'scripts/__tests__/x.test.ts',
                source: `readFileSync('../../a')`
            })
        ).toBe(false);
    });
});

describe('checkReaders (predicate a)', () => {
    it('accepts a scan equal to the frozen list', () => {
        expect(
            checkReaders({ found: ['packages/a/test/x.ts'], frozen: ['packages/a/test/x.ts'] })
        ).toEqual([]);
    });

    it('fails a NEW external reader (mutation: a test starts reading outside its package)', () => {
        const result = checkReaders({
            found: ['packages/a/test/x.ts', 'packages/a/test/new.ts'],
            frozen: ['packages/a/test/x.ts']
        });
        expect(result.map((v) => v.predicate)).toEqual(['a']);
        expect(result[0]?.detail).toContain('packages/a/test/new.ts');
    });

    it('fails a stale entry (a listed file stopped reading or was deleted)', () => {
        const result = checkReaders({
            found: [],
            frozen: ['packages/a/test/gone.ts']
        });
        expect(result).toHaveLength(1);
        expect(result[0]?.detail).toContain('no longer reads');
    });
});

describe('findExternalReaders', () => {
    it('reads each listed file and returns the readers sorted', () => {
        const root = mkdtempSync(path.join(tmpdir(), 'turbo-inputs-'));
        tempDirs.push(root);
        mkdirSync(path.join(root, 'packages/a/test'), { recursive: true });
        writeFileSync(
            path.join(root, 'packages/a/test/z.test.ts'),
            `readFileSync(join(here, '../../../b/x'))`
        );
        writeFileSync(
            path.join(root, 'packages/a/test/a.test.ts'),
            `readFileSync(join(here, '../../../b/x'))`
        );
        writeFileSync(path.join(root, 'packages/a/test/quiet.test.ts'), `expect(1).toBe(1)`);
        expect(
            findExternalReaders({
                root,
                files: [
                    'packages/a/test/z.test.ts',
                    'packages/a/test/quiet.test.ts',
                    'packages/a/test/a.test.ts'
                ]
            })
        ).toEqual(['packages/a/test/a.test.ts', 'packages/a/test/z.test.ts']);
    });
});

describe('checkDeclared (predicates b and c)', () => {
    const turbo = {
        tasks: {
            test: { inputs: ['$TURBO_DEFAULT$'] },
            'test:coverage': { inputs: ['$TURBO_DEFAULT$'] },
            'a#test': { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] },
            'a#test:coverage': { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] }
        }
    };
    const data = {
        readers: ['packages/a/test/x.ts'],
        declared: { a: { test: [ROOT_GLOB], 'test:coverage': [ROOT_GLOB] } }
    };
    const packageNameOf = ({ dir }: { readonly dir: string }) =>
        dir === 'packages/a' ? 'a' : undefined;

    it('accepts a declared package whose globs are in turbo.json', () => {
        expect(checkDeclared({ data, turbo, packageNameOf })).toEqual([]);
    });

    it('fails a package with a reader and no declaration (mutation: entry removed)', () => {
        const result = checkDeclared({
            data: { ...data, declared: {} },
            turbo,
            packageNameOf
        });
        expect(result.map((v) => v.predicate)).toEqual(['b', 'b']);
        expect(result[0]?.detail).toContain('a#test');
    });

    it('binds a unit reader to test AND test:coverage, not just to the package', () => {
        const result = checkDeclared({
            data: { ...data, declared: { a: { test: [ROOT_GLOB] } } },
            turbo,
            packageNameOf
        });
        expect(result.map((v) => v.predicate)).toEqual(['b']);
        expect(result[0]?.detail).toContain('a#test:coverage');
    });

    it('binds an integration reader to test:integration, so a test declaration is not enough', () => {
        const result = checkDeclared({
            data: {
                readers: ['packages/db/test/integration/y.test.ts'],
                declared: { db: { test: [ROOT_GLOB], 'test:coverage': [ROOT_GLOB] } }
            },
            turbo,
            packageNameOf: ({ dir }) => (dir === 'packages/db' ? 'db' : undefined)
        });
        expect(result.filter((v) => v.predicate === 'b').map((v) => v.detail)).toEqual([
            expect.stringContaining('db#test:integration')
        ]);
    });

    it('accepts an empty declaration only with a written reason', () => {
        const base = { readers: ['packages/service-core/test/integration/services/z.test.ts'] };
        const names = ({ dir }: { readonly dir: string }) =>
            dir === 'packages/service-core' ? 'sc' : undefined;
        const without = checkDeclared({
            data: { ...base, declared: {} },
            turbo,
            packageNameOf: names
        });
        expect(without.map((v) => v.predicate)).toEqual(['b']);
        expect(without[0]?.detail).toContain('sc#test:integration');
        expect(
            checkDeclared({
                data: {
                    ...base,
                    declared: {},
                    emptyReasons: { 'sc#test:integration': 'closure only' }
                },
                turbo,
                packageNameOf: names
            })
        ).toEqual([]);
        expect(
            checkDeclared({
                data: { ...base, declared: {}, emptyReasons: { 'sc#test:integration': '  ' } },
                turbo,
                packageNameOf: names
            }).map((v) => v.predicate)
        ).toEqual(['b']);
    });

    it('fails a declared glob that turbo.json does not carry (mutation: glob removed)', () => {
        const mutated = { tasks: { ...turbo.tasks, 'a#test': { inputs: ['$TURBO_DEFAULT$'] } } };
        const result = checkDeclared({ data, turbo: mutated, packageNameOf });
        expect(result.map((v) => v.predicate)).toEqual(['c']);
        expect(result[0]?.detail).toContain(ROOT_GLOB);
    });

    it('does not let the generic task satisfy a package that has its own entry', () => {
        const generic = {
            tasks: {
                test: { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] },
                'test:coverage': { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] },
                'a#test': { inputs: ['$TURBO_DEFAULT$'] },
                'a#test:coverage': { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] }
            }
        };
        expect(
            checkDeclared({ data, turbo: generic, packageNameOf }).map((v) => v.predicate)
        ).toEqual(['c']);
    });

    it('uses the generic task when the package has no entry of its own', () => {
        const generic = {
            tasks: {
                test: { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] },
                'test:coverage': { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] }
            }
        };
        expect(checkDeclared({ data, turbo: generic, packageNameOf })).toEqual([]);
    });

    it('fails a declaration for a task turbo.json does not define', () => {
        const result = checkDeclared({
            data: {
                ...data,
                declared: {
                    ...data.declared,
                    a: { ...data.declared.a, 'test:integration': [ROOT_GLOB] }
                }
            },
            turbo,
            packageNameOf
        });
        expect(result.map((v) => v.predicate)).toEqual(['c']);
        expect(result[0]?.detail).toContain('no such task');
    });
});

describe('checkTaskDefinitions (predicates d, e and i)', () => {
    const withExcludes = [
        '$TURBO_DEFAULT$',
        ROOT_GLOB,
        ...SHARD_ASSIGNMENT_INPUTS,
        ...GENERATED_EXCLUDES
    ];
    const sharedOnly = [
        '$TURBO_DEFAULT$',
        '$TURBO_ROOT$/vitest.shared.config.ts',
        ...SHARD_ASSIGNMENT_INPUTS
    ];

    it('accepts definitions that keep the default inputs and the excludes', () => {
        expect(
            checkTaskDefinitions({
                turbo: {
                    tasks: {
                        test: { inputs: sharedOnly },
                        'a#test:integration': { inputs: withExcludes }
                    }
                }
            })
        ).toEqual([]);
    });

    it.each([
        'test',
        'test:integration',
        'test:integration:coverage',
        'a#test',
        'a#test:integration'
    ])('fails %s when $TURBO_DEFAULT$ is dropped (mutation)', (key) => {
        const result = checkTaskDefinitions({
            turbo: {
                tasks: {
                    [key]: { inputs: ['src/**', ...SHARD_ASSIGNMENT_INPUTS] }
                }
            }
        });
        expect(result.map((v) => v.predicate)).toEqual(['d']);
    });

    it('fails a definition with no inputs at all', () => {
        expect(
            checkTaskDefinitions({ turbo: { tasks: { test: {} } } }).map((v) => v.predicate)
        ).toEqual(['d', 'i', 'i']);
    });

    it('fails a root-glob definition missing a generated-path exclude (mutation)', () => {
        const [dropped, ...kept] = GENERATED_EXCLUDES;
        const result = checkTaskDefinitions({
            turbo: {
                tasks: {
                    'a#test': {
                        inputs: ['$TURBO_DEFAULT$', ROOT_GLOB, ...SHARD_ASSIGNMENT_INPUTS, ...kept]
                    }
                }
            }
        });
        expect(result.map((v) => v.predicate)).toEqual(['e']);
        expect(result[0]?.detail).toContain(dropped);
    });

    it('does not ask for excludes when the only root inputs are the shared test inputs', () => {
        expect(
            checkTaskDefinitions({ turbo: { tasks: { test: { inputs: sharedOnly } } } })
        ).toEqual([]);
    });

    it.each([
        'test',
        'test:coverage',
        'test:integration',
        'test:integration:coverage',
        'a#test',
        'a#test:coverage',
        'a#test:integration'
    ])('fails %s when a shard-assignment input is dropped (mutation)', (key) => {
        for (const dropped of SHARD_ASSIGNMENT_INPUTS) {
            const result = checkTaskDefinitions({
                turbo: {
                    tasks: { [key]: { inputs: sharedOnly.filter((i) => i !== dropped) } }
                }
            });
            expect(result.map((v) => v.predicate)).toEqual(['i']);
            expect(result[0]?.detail).toContain(dropped);
        }
    });

    it('asks integration tasks for shard-assignment inputs too (HOS-2799 T-9.2)', () => {
        // Arrange: an integration definition that forgot both inputs
        const turbo = { tasks: { 'a#test:integration': { inputs: ['$TURBO_DEFAULT$'] } } };

        // Act
        const result = checkTaskDefinitions({ turbo });

        // Assert
        expect(result.map((v) => v.predicate)).toEqual(['i', 'i']);
    });

    it('does not check tasks that are not test tasks', () => {
        expect(
            checkTaskDefinitions({ turbo: { tasks: { build: { inputs: ['src/**'] } } } })
        ).toEqual([]);
    });
});

describe('run', () => {
    it('is green on the real repository', () => {
        const result = run();
        expect(result.output).toContain('OK');
        expect(result.exitCode).toBe(0);
    });

    it('fails closed when it scans fewer test files than the floor', () => {
        const result = run({ minScanned: 1_000_000 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('expected at least');
    });

    it('fails on a temp repository with an undeclared reader', () => {
        const root = mkdtempSync(path.join(tmpdir(), 'turbo-inputs-run-'));
        tempDirs.push(root);
        mkdirSync(path.join(root, 'packages/a/test'), { recursive: true });
        mkdirSync(path.join(root, 'scripts/guards'), { recursive: true });
        writeFileSync(
            path.join(root, 'packages/a/package.json'),
            JSON.stringify({ name: 'a', scripts: {} })
        );
        writeFileSync(
            path.join(root, 'packages/a/test/x.test.ts'),
            `readFileSync(join(here, '../../../scripts/x.json'))`
        );
        writeFileSync(
            path.join(root, 'turbo.json'),
            JSON.stringify({
                tasks: { test: { inputs: ['$TURBO_DEFAULT$', ...SHARD_ASSIGNMENT_INPUTS] } }
            })
        );
        writeFileSync(path.join(root, DATA_FILE), JSON.stringify({ readers: [], declared: {} }));
        execFileSync('git', ['init', '-q'], { cwd: root });
        execFileSync('git', ['add', '.'], { cwd: root });
        const result = run({ root, minScanned: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('FAIL (a)');
        expect(result.output).toContain('packages/a/test/x.test.ts');
    });

    it('is green on a temp repository once the reader is declared', () => {
        const root = mkdtempSync(path.join(tmpdir(), 'turbo-inputs-run-'));
        tempDirs.push(root);
        mkdirSync(path.join(root, 'packages/a/test'), { recursive: true });
        mkdirSync(path.join(root, 'scripts/guards'), { recursive: true });
        writeFileSync(
            path.join(root, 'packages/a/package.json'),
            JSON.stringify({ name: 'a', scripts: {} })
        );
        writeFileSync(
            path.join(root, 'packages/a/test/x.test.ts'),
            `readFileSync(join(here, '../../../scripts/x.json'))`
        );
        writeFileSync(
            path.join(root, 'turbo.json'),
            JSON.stringify({
                tasks: {
                    test: { inputs: ['$TURBO_DEFAULT$', ...SHARD_ASSIGNMENT_INPUTS] },
                    'a#test': {
                        inputs: [
                            '$TURBO_DEFAULT$',
                            ROOT_GLOB,
                            ...SHARD_ASSIGNMENT_INPUTS,
                            ...GENERATED_EXCLUDES
                        ]
                    },
                    'a#test:coverage': {
                        inputs: [
                            '$TURBO_DEFAULT$',
                            ROOT_GLOB,
                            ...SHARD_ASSIGNMENT_INPUTS,
                            ...GENERATED_EXCLUDES
                        ]
                    }
                }
            })
        );
        writeFileSync(
            path.join(root, DATA_FILE),
            JSON.stringify({
                readers: ['packages/a/test/x.test.ts'],
                declared: { a: { test: [ROOT_GLOB], 'test:coverage': [ROOT_GLOB] } }
            })
        );
        execFileSync('git', ['init', '-q'], { cwd: root });
        execFileSync('git', ['add', '.'], { cwd: root });
        const result = run({ root, minScanned: 1 });
        expect(result.output).toContain('OK');
        expect(result.exitCode).toBe(0);
    });
});

describe('the real audit data', () => {
    const data = JSON.parse(readFileSync(path.join(repoRoot, DATA_FILE), 'utf8')) as {
        readers: string[];
        declared: Record<string, Record<string, string[]>>;
    };

    it('keeps the readers list sorted and unique', () => {
        expect([...data.readers].sort()).toEqual(data.readers);
        expect(new Set(data.readers).size).toBe(data.readers.length);
    });

    it('declares only $TURBO_ROOT$ globs', () => {
        for (const tasks of Object.values(data.declared)) {
            for (const globs of Object.values(tasks)) {
                for (const glob of globs) expect(glob.startsWith('$TURBO_ROOT$/')).toBe(true);
            }
        }
    });

    it('declares the integration externals found by the T-1.3 audit', () => {
        const integration = (name: string) => data.declared[name]?.['test:integration'] ?? [];
        expect(integration('hospeda-api')).toContain('$TURBO_ROOT$/apps/**/*.ts');
        expect(integration('@repo/db')).toEqual(
            expect.arrayContaining(['$TURBO_ROOT$/scripts/**', '$TURBO_ROOT$/**/package.json'])
        );
        expect(integration('@repo/seed')).toContain('$TURBO_ROOT$/scripts/**');
        expect(integration('@repo/verticals')).toContain('$TURBO_ROOT$/scripts/**');
    });
});

describe('wiring', () => {
    const readText = (relative: string): string =>
        readFileSync(path.join(repoRoot, relative), 'utf8');

    it('is listed in the root check:guards chain and has its own script', () => {
        const pkg = JSON.parse(readText('package.json')) as { scripts: Record<string, string> };
        expect(pkg.scripts['check:turbo-test-inputs']).toBe(
            'tsx scripts/check-turbo-test-inputs.ts'
        );
        expect(pkg.scripts['check:guards']).toContain('pnpm check:turbo-test-inputs');
    });

    it('runs as its own step in the CI Guards job', () => {
        const ci = readText('.github/workflows/ci.yml');
        expect(ci).toMatch(/^\s+run: pnpm check:turbo-test-inputs$/m);
    });

    it('caches the integration tasks (T-1.3)', () => {
        const turbo = JSON.parse(readText('turbo.json')) as {
            tasks: Record<string, { cache?: boolean }>;
        };
        for (const task of ['test:integration', 'test:integration:coverage']) {
            expect(turbo.tasks[task]?.cache, task).toBe(true);
        }
    });

    it('sets the nonce on main and dispatch runs, empty otherwise, and no TURBO_FORCE', () => {
        const ci = readText('.github/workflows/ci.yml');
        const condition =
            "(github.ref == 'refs/heads/main' || github.event_name == 'workflow_dispatch')";
        const value = `${condition} && format('{0}-{1}', github.run_id, github.run_attempt) || ''`;
        expect(ci).toContain(`${NONCE_ENV}: \${{ ${value} }}`);
        expect(ci).not.toMatch(/^\s*TURBO_FORCE:/m);
        expect(ci).not.toMatch(/turbo run [^\n]*--force/);
    });

    it('keeps the nonce out of every turbo task but the integration ones in the real turbo.json', () => {
        const turbo = JSON.parse(readText('turbo.json')) as Parameters<
            typeof checkIntegrationNonce
        >[0]['turbo'];
        expect(checkIntegrationNonce({ turbo })).toEqual([]);
        const withNonce = Object.entries(turbo.tasks ?? {})
            .filter(([, definition]) => definition.env?.includes(NONCE_ENV))
            .map(([key]) => key);
        expect(withNonce).toEqual(
            expect.arrayContaining([
                'test:integration',
                'test:integration:coverage',
                'hospeda-api#test:integration',
                '@repo/db#test:integration',
                '@repo/seed#test:integration',
                '@repo/verticals#test:integration'
            ])
        );
        expect(withNonce.every((key) => key.includes('test:integration'))).toBe(true);
    });

    it('gives test:coverage the externals of test, task for task', () => {
        const turbo = JSON.parse(readText('turbo.json')) as {
            tasks: Record<string, { inputs?: string[]; outputs?: string[] }>;
        };
        const unit = Object.keys(turbo.tasks).filter((key) => key.endsWith('#test'));
        expect(unit.length).toBeGreaterThan(10);
        for (const key of unit) {
            const coverage = turbo.tasks[key.replace(/#test$/, '#test:coverage')];
            expect(coverage?.inputs, key).toEqual(turbo.tasks[key]?.inputs);
            expect(coverage?.outputs, key).toEqual(['coverage/**']);
        }
    });
});

describe('checkIntegrationNonce (predicates f and g)', () => {
    const task = { env: [NONCE_ENV] };
    const good = {
        tasks: {
            build: { env: ['SKIP_PACKAGE_DTS'] },
            test: { env: ['VITEST_SHARD'] },
            'test:integration': task,
            'test:integration:coverage': task,
            'a#test:integration': task
        }
    };

    it('accepts the nonce on every integration task and nowhere else', () => {
        expect(checkIntegrationNonce({ turbo: good })).toEqual([]);
    });

    it.each([
        'test:integration',
        'test:integration:coverage',
        'a#test:integration'
    ])('fails when %s loses the nonce (mutation)', (key) => {
        const result = checkIntegrationNonce({
            turbo: { tasks: { ...good.tasks, [key]: { env: ['VITEST_SHARD'] } } }
        });
        expect(result.map((v) => v.predicate)).toEqual(['f']);
        expect(result[0]?.detail).toContain(key);
    });

    it('fails when the nonce reaches globalEnv (it would rehash every #build)', () => {
        const result = checkIntegrationNonce({ turbo: { ...good, globalEnv: ['CI', NONCE_ENV] } });
        expect(result.map((v) => v.predicate)).toEqual(['g']);
    });

    it('fails when the nonce reaches globalPassThroughEnv', () => {
        const result = checkIntegrationNonce({
            turbo: { ...good, globalPassThroughEnv: [NONCE_ENV] }
        });
        expect(result.map((v) => v.predicate)).toEqual(['g']);
    });

    it.each([
        'build',
        'test',
        'test:coverage',
        'a#test',
        'admin#build'
    ])('fails when the nonce is added to %s', (key) => {
        const result = checkIntegrationNonce({
            turbo: { tasks: { ...good.tasks, [key]: { env: [NONCE_ENV] } } }
        });
        expect(result.map((v) => v.predicate)).toEqual(['g']);
        expect(result[0]?.detail).toContain(key);
    });

    it('fails when the nonce is only passed through a non-integration task', () => {
        const result = checkIntegrationNonce({
            turbo: { tasks: { ...good.tasks, build: { passThroughEnv: [NONCE_ENV] } } }
        });
        expect(result.map((v) => v.predicate)).toEqual(['g']);
    });
});

describe('test:coverage definitions (predicates c, d, e)', () => {
    it('requires $TURBO_DEFAULT$ on test:coverage and its per-package entries', () => {
        for (const key of ['test:coverage', 'a#test:coverage']) {
            const result = checkTaskDefinitions({
                turbo: { tasks: { [key]: { inputs: ['src/**', ...SHARD_ASSIGNMENT_INPUTS] } } }
            });
            expect(
                result.map((v) => v.predicate),
                key
            ).toEqual(['d']);
        }
    });

    it('fails a declared glob dropped from a test:coverage entry (mutation)', () => {
        const data = {
            readers: ['packages/a/test/x.ts'],
            declared: { a: { test: [ROOT_GLOB], 'test:coverage': [ROOT_GLOB] } }
        };
        const turbo = {
            tasks: {
                'a#test': { inputs: ['$TURBO_DEFAULT$', ROOT_GLOB] },
                'a#test:coverage': { inputs: ['$TURBO_DEFAULT$'] }
            }
        };
        const result = checkDeclared({
            data,
            turbo,
            packageNameOf: ({ dir }) => (dir === 'packages/a' ? 'a' : undefined)
        });
        expect(result.map((v) => v.predicate)).toEqual(['c']);
        expect(result[0]?.detail).toContain('a#test:coverage');
    });
});

describe('derived roots (predicate a, S1)', () => {
    const file = 'apps/api/test/static-guards/x.guard.test.ts';
    const flagged = (source: string, as = file) => readsOutsidePackage({ file: as, source });

    it('flags join(PKG_ROOT, "../../.github/x"): an unknown base that climbs out (AC-F1-6 form)', () => {
        const source = `const ci = readFileSync(join(PKG_ROOT, '../../.github/workflows/ci.yml'), 'utf8');`;
        expect(flagged(source)).toBe(true);
    });

    it('flags the real shape that was missed: join(API_ROOT, "../../.github/...")', () => {
        const source = `readFileSync(join(API_ROOT, '../../.github/workflows/ci.yml'), 'utf8')`;
        expect(flagged(source)).toBe(true);
    });

    it('measures a multi-segment climb by its total hops', () => {
        const inside = `readFileSync(resolve(import.meta.dirname, '..', '..', 'src/a.ts'))`;
        const outside = `readFileSync(resolve(import.meta.dirname, '..', '..', '..', '..', 'x'))`;
        expect(flagged(inside)).toBe(false);
        expect(flagged(outside)).toBe(true);
    });

    it('flags process.cwd() and repo-root names next to a read', () => {
        expect(flagged(`readFileSync(join(process.cwd(), 'src/a.ts'))`)).toBe(true);
        expect(flagged(`const root = REPO_ROOT; readFileSync(join(root, 'a'))`)).toBe(true);
        expect(flagged(`const r = repoRoot; existsSync(r)`)).toBe(true);
    });

    it('does not flag a join that never climbs', () => {
        expect(flagged(`readFileSync(join(SRC_DIR, 'routes', 'a.ts'))`)).toBe(false);
    });

    it('does not flag derived roots without a read API', () => {
        expect(flagged(`const x = join(PKG_ROOT, '../../a'); use(process.cwd())`)).toBe(false);
    });

    it('lets the package-internal marker silence the heuristics', () => {
        const head = `// ${INTERNAL_MARKER}\n`;
        expect(flagged(`${head}readFileSync(join(process.cwd(), 'src/a.ts'))`)).toBe(false);
        expect(flagged(`${head}readFileSync(join(PKG_ROOT, '../../a'))`)).toBe(false);
    });

    it('does not let the marker silence a literal that really leaves the package', () => {
        const source = `// ${INTERNAL_MARKER}\nreadFileSync(resolve(import.meta.dirname, '../../../../scripts/a.json'))`;
        expect(flagged(source)).toBe(true);
    });

    it('marks every integration-config path as test:integration and the rest as test', () => {
        const task = (file: string) => taskOfReader({ file });
        expect(task('apps/api/test/integration/a/b.test.ts')).toBe('test:integration');
        expect(task('apps/api/test/static-guards/a.test.ts')).toBe('test');
        expect(task('packages/db/test/integration/a.test.ts')).toBe('test:integration');
        expect(task('packages/db/test/models/a.test.ts')).toBe('test');
        expect(task('packages/seed/test/data-migrations/0001-x.integration.test.ts')).toBe(
            'test:integration'
        );
        expect(task('packages/seed/test/data-migrations/0001-x.test.ts')).toBe('test');
        expect(task('packages/service-core/test/integration/services/a.test.ts')).toBe(
            'test:integration'
        );
        expect(task('packages/service-core/test/integration/a.test.ts')).toBe('test');
        expect(task('packages/feedback/test/integration/a.test.ts')).toBe('test');
    });
});

describe('checkBuildInputs (predicate h)', () => {
    it('accepts build definitions that keep $TURBO_DEFAULT$ or set no inputs', () => {
        expect(
            checkBuildInputs({
                turbo: {
                    tasks: {
                        build: { inputs: ['$TURBO_DEFAULT$', '.env*'] },
                        'admin#build': { inputs: ['$TURBO_DEFAULT$'] },
                        'x#build': {}
                    }
                }
            })
        ).toEqual([]);
    });

    it('fails a narrowed build override (mutation: the i18n narrowing comes back)', () => {
        const result = checkBuildInputs({
            turbo: {
                tasks: {
                    '@repo/i18n#build': {
                        inputs: ['src/locales/**/*.json', 'scripts/generate-types.ts']
                    }
                }
            }
        });
        expect(result.map((v) => v.predicate)).toEqual(['h']);
        expect(result[0]?.detail).toContain('@repo/i18n#build');
    });

    it('accepts a narrowed build listed with a reason, and rejects a blank reason', () => {
        const turbo = { tasks: { 'x#build': { inputs: ['src/a.json'] } } };
        expect(
            checkBuildInputs({ turbo, exceptions: { 'x#build': 'generated, own src only' } })
        ).toEqual([]);
        expect(
            checkBuildInputs({ turbo, exceptions: { 'x#build': ' ' } }).map((v) => v.predicate)
        ).toEqual(['h']);
    });
});

describe('the real turbo.json (review findings)', () => {
    const turbo = JSON.parse(readFileSync(path.join(repoRoot, 'turbo.json'), 'utf8')) as {
        tasks: Record<string, { inputs?: string[] }>;
    };

    it('hashes the i18n source: @repo/i18n#build keeps the default inputs and drops only its output', () => {
        expect(turbo.tasks['@repo/i18n#build']?.inputs).toEqual([
            '$TURBO_DEFAULT$',
            '!src/types.ts'
        ]);
    });

    it('covers the CI workflow the api static guard reads, for test and test:coverage', () => {
        for (const task of ['hospeda-api#test', 'hospeda-api#test:coverage']) {
            expect(turbo.tasks[task]?.inputs, task).toContain(
                '$TURBO_ROOT$/.github/workflows/ci.yml'
            );
        }
    });

    // `scripts/` is left out on purpose: its tracked `.vitest-report` fixtures belong to the
    // root scripts tests, which no turbo task reads.
    it('excludes only paths that git does not track (apps and packages)', () => {
        const tracked = execFileSync('git', ['ls-files', '-z', '--', 'apps', 'packages'], {
            cwd: repoRoot,
            encoding: 'utf8',
            maxBuffer: 256 * 1024 * 1024
        })
            .split('\0')
            .filter(Boolean);
        for (const exclude of GENERATED_EXCLUDES) {
            const segment = /\*\*\/(\.?[a-z-]+)\/\*\*$/.exec(exclude)?.[1];
            if (segment === undefined) continue;
            const hit = tracked.find((file) => file.split('/').includes(segment));
            expect(hit, `${exclude} would drop the tracked file ${hit}`).toBeUndefined();
        }
        expect(tracked.filter((file) => file.endsWith('.tsbuildinfo'))).toEqual([]);
    });

    it('hashes only git-visible files for one wide task (dry run)', () => {
        const output = execFileSync(
            'pnpm',
            [
                '--silent',
                'exec',
                'turbo',
                'run',
                'test:integration',
                '--dry=json',
                '--filter=@repo/verticals'
            ],
            {
                cwd: repoRoot,
                encoding: 'utf8',
                maxBuffer: 256 * 1024 * 1024,
                env: { ...process.env, CI: 'true' }
            }
        );
        const task = (
            JSON.parse(output) as {
                tasks: { taskId: string; directory: string; inputs: Record<string, string> }[];
            }
        ).tasks.find((candidate) => candidate.taskId === '@repo/verticals#test:integration');
        const visible = new Set(
            execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
                cwd: repoRoot,
                encoding: 'utf8',
                maxBuffer: 256 * 1024 * 1024
            }).split('\0')
        );
        const extra = Object.keys(task?.inputs ?? {})
            .map((input) => path.normalize(path.join(task?.directory ?? '', input)))
            .filter((file) => !visible.has(file));
        expect(Object.keys(task?.inputs ?? {}).length).toBeGreaterThan(100);
        expect(extra).toEqual([]);
    }, 120_000);
});
