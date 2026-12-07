/**
 * Unit tests for the pure parts of `pnpm test:changed` (HOS-2801 T-0.5):
 * argument parsing, workspace glob parsing, file-to-package mapping and the plan.
 */
import { describe, expect, it } from 'vitest';
import {
    buildPlan,
    DEFAULT_WORKERS,
    mapFilesToPackages,
    parseCliArgs,
    parseWorkspaceGlobs,
    type WorkspacePackage
} from '../test-changed';

const ROOT = '/repo';

const PACKAGES: readonly WorkspacePackage[] = [
    { name: '@repo/payments', dir: 'packages/payments', hasUnitTests: true },
    {
        name: '@repo/verticals',
        dir: 'packages/verticals',
        hasUnitTests: true,
        integrationConfig: 'vitest.integration.config.ts'
    },
    { name: '@repo/icons', dir: 'packages/icons', hasUnitTests: false },
    { name: 'hospeda-api', dir: 'apps/api', hasUnitTests: true },
    {
        name: 'scripts',
        dir: 'scripts',
        hasUnitTests: true,
        vitestConfig: 'scripts/vitest.config.ts'
    }
];

describe('parseWorkspaceGlobs', () => {
    it('should return the packages list and drop negated globs', () => {
        // Arrange
        const text = [
            'packages:',
            '  - "apps/*"',
            "  - 'packages/*'",
            '  - marketing/videos # trailing comment',
            '  - "!**/test/**"',
            '',
            'overrides:',
            '  - "not-a-package"'
        ].join('\n');

        // Act
        const globs = parseWorkspaceGlobs({ text });

        // Assert
        expect(globs).toEqual(['apps/*', 'packages/*', 'marketing/videos']);
    });

    it('should return an empty list when there is no packages key', () => {
        expect(parseWorkspaceGlobs({ text: 'overrides:\n  a: b\n' })).toEqual([]);
    });
});

describe('parseCliArgs', () => {
    it('should default to 2 workers, no integration, not dry', () => {
        expect(parseCliArgs({ args: [] })).toEqual({
            options: { base: undefined, workers: DEFAULT_WORKERS, integration: false, dry: false }
        });
        expect(DEFAULT_WORKERS).toBe(2);
    });

    it('should read every flag', () => {
        const parsed = parseCliArgs({
            args: ['--base', 'abc123', '--workers', '1', '--integration', '--dry']
        });
        expect(parsed).toEqual({
            options: { base: 'abc123', workers: 1, integration: true, dry: true }
        });
    });

    it('should cap --workers at the helper cap of 3', () => {
        const parsed = parseCliArgs({ args: ['--workers', '12'] });
        expect(parsed).toEqual({
            options: { base: undefined, workers: 3, integration: false, dry: false }
        });
    });

    it.each([
        [['--workers', '0']],
        [['--workers', 'abc']],
        [['--base']],
        [['--workers', '--dry']],
        [['--nope']]
    ])('should report an error for %j', (args) => {
        expect(parseCliArgs({ args })).toHaveProperty('error');
    });
});

describe('mapFilesToPackages', () => {
    it('should group files under the package that owns them', () => {
        // Arrange
        const files = [
            'packages/payments/src/a.ts',
            'packages/payments/test/a.test.ts',
            'apps/api/src/b.ts'
        ];

        // Act
        const { byPackage, unowned } = mapFilesToPackages({ files, packages: PACKAGES });

        // Assert
        expect(byPackage.get('packages/payments')).toEqual([
            'packages/payments/src/a.ts',
            'packages/payments/test/a.test.ts'
        ]);
        expect(byPackage.get('apps/api')).toEqual(['apps/api/src/b.ts']);
        expect(unowned).toEqual([]);
    });

    it('should pick the longest prefix when packages nest', () => {
        const packages = [{ dir: 'packages/a' }, { dir: 'packages/a/inner' }];
        const { byPackage } = mapFilesToPackages({
            files: ['packages/a/inner/x.ts', 'packages/a/y.ts'],
            packages
        });
        expect(byPackage.get('packages/a/inner')).toEqual(['packages/a/inner/x.ts']);
        expect(byPackage.get('packages/a')).toEqual(['packages/a/y.ts']);
    });

    it('should not match a directory that only shares a name prefix', () => {
        const { byPackage, unowned } = mapFilesToPackages({
            files: ['packages/payments-extra/x.ts'],
            packages: PACKAGES
        });
        expect(byPackage.size).toBe(0);
        expect(unowned).toEqual(['packages/payments-extra/x.ts']);
    });

    it('should map scripts/ files to the scripts pseudo package and list the rest as unowned', () => {
        const { byPackage, unowned } = mapFilesToPackages({
            files: ['scripts/foo.ts', 'docs/guides/x.md', 'package.json'],
            packages: PACKAGES
        });
        expect(byPackage.get('scripts')).toEqual(['scripts/foo.ts']);
        expect(unowned).toEqual(['docs/guides/x.md', 'package.json']);
    });
});

describe('buildPlan', () => {
    const plan = ({
        files,
        integration = false,
        workers = 2
    }: {
        files: string[];
        integration?: boolean;
        workers?: number;
    }) =>
        buildPlan({
            mapped: mapFilesToPackages({ files, packages: PACKAGES }),
            packages: PACKAGES,
            base: 'deadbeef',
            workers,
            integration,
            root: ROOT
        });

    it('should plan one unit command per package with the worker count and absolute files', () => {
        const result = plan({ files: ['packages/payments/src/a.ts'], workers: 3 });

        expect(result.base).toBe('deadbeef');
        expect(result.packages).toHaveLength(1);
        expect(result.packages[0]).toEqual({
            name: '@repo/payments',
            dir: 'packages/payments',
            files: ['packages/payments/src/a.ts'],
            commands: [
                {
                    kind: 'unit',
                    argv: [
                        'pnpm',
                        '--filter',
                        '@repo/payments',
                        'exec',
                        'vitest',
                        'related',
                        '--run',
                        '--maxWorkers=3',
                        '--passWithNoTests',
                        '/repo/packages/payments/src/a.ts'
                    ]
                }
            ]
        });
    });

    it('should order packages by directory so runs are deterministic', () => {
        const result = plan({
            files: ['packages/payments/src/a.ts', 'apps/api/src/b.ts', 'scripts/c.ts']
        });
        expect(result.packages.map((p) => p.dir)).toEqual([
            'apps/api',
            'packages/payments',
            'scripts'
        ]);
    });

    it('should run scripts/ through scripts/vitest.config.ts without a --filter', () => {
        const result = plan({ files: ['scripts/test-changed.ts'] });
        const argv = result.packages[0]?.commands[0]?.argv ?? [];
        expect(argv.slice(0, 2)).toEqual(['pnpm', 'exec']);
        expect(argv).not.toContain('--filter');
        expect(argv).toContain('--config');
        expect(argv).toContain('scripts/vitest.config.ts');
    });

    it('should leave integration out by default', () => {
        const result = plan({ files: ['packages/verticals/src/a.ts'] });
        expect(result.packages[0]?.commands.map((c) => c.kind)).toEqual(['unit']);
    });

    it('should add a serial integration command with the package config when --integration is set', () => {
        const result = plan({ files: ['packages/verticals/src/a.ts'], integration: true });
        const kinds = result.packages[0]?.commands.map((c) => c.kind);
        const integration = result.packages[0]?.commands[1]?.argv ?? [];
        expect(kinds).toEqual(['unit', 'integration']);
        expect(integration).toContain('vitest.integration.config.ts');
    });

    it('should not add integration for a package without an integration config', () => {
        const result = plan({ files: ['packages/payments/src/a.ts'], integration: true });
        expect(result.packages[0]?.commands.map((c) => c.kind)).toEqual(['unit']);
    });

    it('should report unowned files and skip packages with no vitest setup', () => {
        const result = plan({
            files: ['README.md', 'packages/icons/src/a.tsx', 'packages/payments/src/a.ts']
        });
        expect(result.unowned).toEqual(['README.md']);
        expect(result.skipped).toEqual(['@repo/icons']);
        expect(result.packages.map((p) => p.name)).toEqual(['@repo/payments']);
    });

    it('should produce an empty plan for no changed files', () => {
        const result = plan({ files: [] });
        expect(result.packages).toEqual([]);
        expect(result.unowned).toEqual([]);
    });
});
